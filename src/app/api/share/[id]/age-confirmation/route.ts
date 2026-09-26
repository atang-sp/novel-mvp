import { NextResponse } from 'next/server'

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const response = new NextResponse(null, { status: 303, headers: { Location: `/share/${encodeURIComponent(id)}` } })
  response.cookies.set('age_confirmed', '1', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 180 })
  return response
}
