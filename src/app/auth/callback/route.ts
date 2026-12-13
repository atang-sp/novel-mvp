import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { safeInternalPath } from '@/lib/request-security'

const otpTypes = new Set(['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email'])

export async function GET(request: Request) {
  const url = new URL(request.url)
  const code = url.searchParams.get('code')
  const tokenHash = url.searchParams.get('token_hash')
  const type = url.searchParams.get('type')
  const next = safeInternalPath(url.searchParams.get('next'))

  if (code || (tokenHash && type && otpTypes.has(type))) {
    const supabase = await createClient()
    const { error } = code
      ? await supabase.auth.exchangeCodeForSession(code)
      : await supabase.auth.verifyOtp({
          type: type as 'signup' | 'invite' | 'magiclink' | 'recovery' | 'email_change' | 'email',
          token_hash: tokenHash!,
        })
    if (!error) return NextResponse.redirect(new URL(next, url.origin))
  }
  return NextResponse.redirect(new URL('/login?error=Authentication%20failed', url.origin))
}
