import { NextResponse } from 'next/server'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const response = NextResponse.redirect(new URL(`/share/${encodeURIComponent(id)}`, request.url), 303)
  response.cookies.set('age_confirmed', '1', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 180 })
  return response
}
