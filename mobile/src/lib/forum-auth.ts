import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { createClient } from '@supabase/supabase-js';
import { serviceConfig, supabase } from './supabase';

const pendingKey = 'yaoge.forum.pending';
export const returnUrl = 'novel-mvp://forum-return';
type Pending = { id: string; verifier: string; expires: number; code?: string };
let inFlight: Promise<{ bindingRequired?: boolean; username?: string }> | null = null;
async function request(path: string, body: unknown, bearer?: string) {
  const config = serviceConfig;
  if (!config || new URL(config.apiUrl).protocol !== 'https:') throw new Error('notConfigured');
  const response = await fetch(config.apiUrl.replace(/\/$/, '') + '/api/auth/mobile-forum/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body), credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(response.status === 429 ? 'authRateLimit' : data.error === 'ACCOUNT_MISMATCH' ? 'forumMismatch' : data.error === 'AUTH_EXPIRED' || data.error === 'BINDING_FAILED' ? 'forumExpired' : 'networkError');
  return data;
}
async function pending(): Promise<Pending> {
  const raw = await SecureStore.getItemAsync(pendingKey);
  if (!raw) throw new Error('forumExpired');
  const value = JSON.parse(raw) as Pending;
  if (value.expires < Date.now()) { await cancelForum(); throw new Error('forumExpired'); }
  return value;
}
export async function cancelForum() { await SecureStore.deleteItemAsync(pendingKey); }
export async function beginForum() {
  // Never accept a verifier or transaction chosen by an incoming link.
  const verifier = Array.from(Crypto.getRandomBytes(32), byte => byte.toString(16).padStart(2, '0')).join('');
  const challenge = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier);
  const value = await request('start', { challenge });
  const url = new URL(value.url);
  if (url.origin !== new URL(serviceConfig!.apiUrl).origin || url.pathname !== '/api/auth/discourse-sso' || url.searchParams.get('mobile') !== value.id) throw new Error('forumExpired');
  await SecureStore.setItemAsync(pendingKey, JSON.stringify({ id: value.id, verifier, expires: Date.now() + 600000 }));
  const result = await WebBrowser.openAuthSessionAsync(value.url, returnUrl);
  if (result.type !== 'success') { await cancelForum(); throw new Error('forumCancelled'); }
  const returned = new URL(result.url);
  if (returned.protocol !== 'novel-mvp:' || returned.hostname !== 'forum-return' || (returned.pathname && returned.pathname !== '/') || returned.searchParams.has('error') || !returned.searchParams.get('code')) throw new Error('forumExpired');
  return result.url;
}
export async function completeForum(url: string) {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'novel-mvp:' || parsed.hostname !== 'forum-return' || (parsed.pathname && parsed.pathname !== '/') || parsed.username || parsed.password || parsed.hash) throw new Error('forumExpired');
    const value = await pending();
    const code = parsed.searchParams.get('code');
    if (parsed.searchParams.get('state') !== value.id || !code || !/^[a-f0-9]{64}$/.test(code)) throw new Error('forumExpired');
    value.code = code;
    await SecureStore.setItemAsync(pendingKey, JSON.stringify(value));
    const result = await request('exchange', value);
    if (result.bindingRequired) return result;
    if (!result.session?.access_token || !result.session?.refresh_token) throw new Error('forumExpired');
    const installed = await supabase.auth.setSession(result.session);
    if (installed.error) throw new Error('authFailed');
    await cancelForum();
    return {};
  })();
  try { return await inFlight; } finally { inFlight = null; }
}
export async function bindForum(email: string, password: string) {
  const value = await pending();
  if (!value.code || !serviceConfig) throw new Error('forumExpired');
  // Authenticate separately so the app does not navigate away before confirmation succeeds.
  const isolated = createClient(serviceConfig.supabaseUrl, serviceConfig.supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const login = await isolated.auth.signInWithPassword({ email: email.trim(), password });
  if (login.error) throw login.error;
  if (!login.data.session) throw new Error('authFailed');
  await request('exchange', { ...value, action: 'bind' }, login.data.session.access_token);
  const installed = await supabase.auth.setSession({ access_token: login.data.session.access_token, refresh_token: login.data.session.refresh_token });
  if (installed.error) throw new Error('authFailed');
  await cancelForum();
}
