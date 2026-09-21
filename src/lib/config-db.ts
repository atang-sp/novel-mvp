import 'server-only'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

const ALLOWED_KEYS = new Set(['ACTIVE_AI_PROVIDER'])

export async function getSystemConfig(key: string): Promise<string | null> {
  if (!ALLOWED_KEYS.has(key)) return null
  try {
    const { data, error } = await getSupabaseAdmin()
      .from('system_configs')
      .select('value')
      .eq('key', key)
      .single();

    if (!error && data?.value) {
      return data.value;
    }
  } catch (err) {
    console.error(`Error fetching system config for ${key}:`, err);
  }

  return process.env[key] || null;
}

export async function setSystemConfig(key: string, value: string): Promise<void> {
  if (!ALLOWED_KEYS.has(key)) throw new Error('Unsupported system configuration key')
  if (!['opencode', 'google'].includes(value)) throw new Error('Unsupported AI provider')
  const { error } = await getSupabaseAdmin()
    .from('system_configs')
    .upsert({ key, value, updated_at: new Date().toISOString() });

  if (error) {
    console.error('Error setting system config:', error);
    throw new Error('Failed to set system config');
  }
}
