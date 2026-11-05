import { NextResponse } from 'next/server'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const form = await request.formData().catch(() => null)
  const submittedLocale = String(form?.get('locale') || 'zh')
  const locale = ['zh', 'zh-TW', 'en'].includes(submittedLocale) ? submittedLocale : 'zh'
  const response = new NextResponse(null, { status: 303, headers: { Location: `/${locale}/share/${encodeURIComponent(id)}` } })
  response.cookies.set('age_confirmed', '1', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 180 })
  return response
}
