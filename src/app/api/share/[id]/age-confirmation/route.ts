import { NextResponse } from 'next/server'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const form = await request.formData().catch(() => null)
  const submittedLocale = String(form?.get('locale') || 'zh')
  const locale = ['zh', 'zh-TW', 'en', 'ja'].includes(submittedLocale) ? submittedLocale : 'zh'
  const chapter = Number(form?.get('chapter'))
  const chapterQuery = Number.isSafeInteger(chapter) && chapter > 0 ? `?chapter=${chapter}` : ''
  const response = new NextResponse(null, { status: 303, headers: { Location: `/${locale}/share/${encodeURIComponent(id)}${chapterQuery}` } })
  response.cookies.set('age_confirmed', '1', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 180 })
  return response
}
