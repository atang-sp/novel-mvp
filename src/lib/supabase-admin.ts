import 'server-only'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let adminClient: SupabaseClient | undefined

export class ServerConfigurationError extends Error {
  constructor(public readonly missing: string[]) {
    super(`Missing required server configuration: ${missing.join(', ')}`)
    this.name = 'ServerConfigurationError'
  }
}

export function getSupabaseAdmin(): SupabaseClient {
  if (adminClient) return adminClient
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  const missing = [!url && 'NEXT_PUBLIC_SUPABASE_URL', !key && 'SUPABASE_SERVICE_ROLE_KEY'].filter(Boolean) as string[]
  if (missing.length) throw new ServerConfigurationError(missing)
  adminClient = createClient(url!, key!, { auth: { autoRefreshToken: false, persistSession: false } })
  return adminClient
}
