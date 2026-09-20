import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

export async function getSystemConfig(key: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('system_configs')
    .select('value')
    .eq('key', key)
    .single();

  if (error || !data) {
    return null;
  }
  return data.value;
}

export async function setSystemConfig(key: string, value: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from('system_configs')
    .upsert({ key, value, updated_at: new Date().toISOString() });

  if (error) {
    console.error('Error setting system config:', error);
    throw new Error('Failed to set system config');
  }
}
