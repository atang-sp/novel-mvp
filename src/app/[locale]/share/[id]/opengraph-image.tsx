import { ImageResponse } from 'next/og'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const runtime = 'edge'
export const alt = '窈歌AI · Story Share'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default async function OgImage({ params }: { params: Promise<{ id: string; locale: string }> }) {
  const { id, locale } = await params
  const tagline = locale === 'ja' ? '物語に没頭できる小説執筆工房' : locale === 'en' ? 'Immersive fiction studio' : locale === 'zh-TW' ? '沉浸式小說創作工坊' : '沉浸式小说创作工坊'
  let title = '窈歌AI'
  let summary = tagline
  try {
    const admin = getSupabaseAdmin()
    const { data: story } = await admin.from('stories').select('title, public_summary').eq('id', id).eq('is_public', true).maybeSingle()
    if (story) {
      title = story.title || title
      summary = story.public_summary || summary
    }
  } catch { /* use defaults */ }

  const trimmedSummary = summary.length > 120 ? summary.slice(0, 117) + '…' : summary

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          background: 'linear-gradient(135deg, #faf9f6 0%, #fef3c7 50%, #fde68a 100%)',
          fontFamily: 'sans-serif',
          padding: '60px 80px',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'white',
            borderRadius: '24px',
            padding: '48px 64px',
            width: '100%',
            height: '100%',
            boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
          }}
        >
          <div
            style={{
              fontSize: 20,
              color: '#92400e',
              letterSpacing: '0.15em',
              marginBottom: 24,
              display: 'flex',
            }}
          >
            窈歌AI · {tagline}
          </div>
          <div
            style={{
              fontSize: 48,
              fontWeight: 700,
              color: '#1c1917',
              textAlign: 'center',
              lineHeight: 1.3,
              marginBottom: 20,
              display: 'flex',
              maxWidth: '900px',
            }}
          >
            {title}
          </div>
          <div
            style={{
              fontSize: 22,
              color: '#78716c',
              textAlign: 'center',
              lineHeight: 1.6,
              maxWidth: '800px',
              display: 'flex',
            }}
          >
            {trimmedSummary}
          </div>
        </div>
      </div>
    ),
    { ...size },
  )
}
