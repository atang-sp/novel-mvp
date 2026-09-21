import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { NextResponse } from 'next/server'

export async function POST(req: Request) {
  const supabase = await createClient()
  await supabase.auth.signOut()

  revalidatePath('/', 'layout')

  return NextResponse.redirect(new URL('/', req.url), {
    status: 302,
  })
}
