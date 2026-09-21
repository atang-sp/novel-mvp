import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { safeInternalPath } from '@/lib/request-security'

export async function GET(request: Request) {
  const url = new URL(request.url)
  const code = url.searchParams.get('code')
  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(new URL(safeInternalPath(url.searchParams.get('next')), url.origin))
  }
  return NextResponse.redirect(new URL('/login?error=Authentication%20failed', url.origin))
}
