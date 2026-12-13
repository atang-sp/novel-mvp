import 'server-only'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

const ALLOWED_KEYS = new Set([
  'ACTIVE_AI_PROVIDER',
  'AI_MODEL_GENERATE',
  'AI_MODEL_JUDGE',
  'AI_MODEL_SUMMARIZE',
])

const CONFIG_TTL_MS = 30_000
const configCache = new Map<string, { value: string | null; expiresAt: number }>()

export async function getSystemConfig(key: string): Promise<string | null> {
  if (!ALLOWED_KEYS.has(key)) return null

  const cached = configCache.get(key)
  if (cached && Date.now() < cached.expiresAt) return cached.value

  try {
    const { data, error } = await getSupabaseAdmin()
      .from('system_configs')
      .select('value')
      .eq('key', key)
      .single();

    if (!error && data?.value) {
      configCache.set(key, { value: data.value, expiresAt: Date.now() + CONFIG_TTL_MS })
      return data.value;
    }
  } catch (err) {
    console.error(`Error fetching system config for ${key}:`, err);
  }

  const envFallback = process.env[key] || null;
  configCache.set(key, { value: envFallback, expiresAt: Date.now() + CONFIG_TTL_MS })
  return envFallback;
}

export function invalidateSystemConfigCache(key?: string) {
  if (key) configCache.delete(key)
  else configCache.clear()
}

export async function setSystemConfig(key: string, value: string): Promise<void> {
  if (!ALLOWED_KEYS.has(key)) throw new Error('Unsupported system configuration key')
  if (key === 'ACTIVE_AI_PROVIDER') {
    if (!['opencode', 'google'].includes(value)) throw new Error('Unsupported AI provider')
  } else if (!/^[A-Za-z0-9._:-]{1,64}$/.test(value)) {
    throw new Error('Unsupported AI model name')
  }
  const { error } = await getSupabaseAdmin()
    .from('system_configs')
    .upsert({ key, value, updated_at: new Date().toISOString() });

  if (error) {
    console.error('Error setting system config:', error);
    throw new Error('Failed to set system config');
  }
  invalidateSystemConfigCache(key)
}
