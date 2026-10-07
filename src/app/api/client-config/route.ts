import { isPublicSupabaseKey } from '@/lib/client-config'

// These are the same public values embedded in the Web client. No service role,
// AI key, worker secret or deployment credentials may be included here.
export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !supabaseAnonKey || !isPublicSupabaseKey(supabaseAnonKey)) return Response.json({ error: 'SERVICE_NOT_CONFIGURED' }, { status: 503 })
  return Response.json({ supabaseUrl, supabaseAnonKey, protocol: 'yaoge-ui-message-v1', termsVersion: '2026-09-21' }, { headers: { 'Cache-Control': 'no-store' } })
}
