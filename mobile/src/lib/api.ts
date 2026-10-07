import { fetch } from 'expo/fetch';
import { supabase, serviceConfigured, serviceConfig } from './supabase';

export class ApiError extends Error {
  constructor(public code: string, public status = 0, public payload: Record<string, unknown> = {}) { super(code); }
}

async function token() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session) throw new ApiError('UNAUTHORIZED', 401);
  if (session.expires_at && session.expires_at * 1000 < Date.now() + 30000) {
    const result = await supabase.auth.refreshSession();
    if (result.error || !result.data.session) throw new ApiError('UNAUTHORIZED', 401);
    return result.data.session.access_token;
  }
  return session.access_token;
}

export async function apiResponse(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}) {
  if (!serviceConfigured) throw new ApiError('NOT_CONFIGURED');
  const origin = serviceConfig!.apiUrl.replace(/\/$/, '');
  const url = new URL(origin);
  if ((!__DEV__ && url.protocol !== 'https:') || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/') throw new ApiError('NOT_CONFIGURED');
  const accessToken = await token();
  // Mutations are never retried automatically: the caller keeps request/draft IDs.
  const response = await fetch(origin + path, {
    method: options.method || (options.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Accept: path === '/api/generate' ? 'text/event-stream' : 'application/json' },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    signal: options.signal,
    credentials: 'omit',
    redirect: 'error',
  });
  if (!response.ok) {
    let payload: Record<string, unknown> = {};
    const body = await response.text();
    try { payload = JSON.parse(body); } catch { /* Do not expose raw provider/server errors. */ }
    if (response.status === 401) {
      await supabase.auth.signOut({ scope: 'local' });
      throw new ApiError('UNAUTHORIZED', 401);
    }
    throw new ApiError(typeof payload.error === 'string' ? payload.error : 'REQUEST_FAILED', response.status, payload);
  }
  return response;
}

export async function api<T>(path: string, options?: Parameters<typeof apiResponse>[1]): Promise<T> {
  return (await apiResponse(path, options)).json() as Promise<T>;
}

export function errorKey(error: unknown) {
  const code = error instanceof ApiError ? error.code : error instanceof Error ? error.message : '';
  if (code === 'NOT_CONFIGURED') return 'notConfigured';
  if (code === 'UNAUTHORIZED') return 'expired';
  if (code === 'INSUFFICIENT_CREDITS') return 'insufficient';
  if (code === 'CONTINUITY_CONTEXT_PENDING') return 'memoryPending';
  if (code === 'REQUEST_ALREADY_PROCESSED' || code === 'REQUEST_ALREADY_RUNNING') return 'alreadyProcessed';
  if (code === 'GENERATION_IN_PROGRESS') return 'inProgress';
  if (code === 'REVIEW_REQUIRED') return 'reviewRequired';
  if (code === 'CHAPTER_SEQUENCE_CONFLICT') return 'sequenceConflict';
  if (code === 'LOCAL_STORAGE_FAILED') return 'storageError';
  if (error instanceof ApiError && error.status === 429) return 'rateLimited';
  return 'networkError';
}
