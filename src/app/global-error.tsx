'use client'

import { useEffect } from 'react'
import { reportClientError } from '@/lib/client-error-report'

const messages: Record<string, { title: string; body: string; digest: string; reload: string; home: string }> = {
  zh: { title: '页面出了点问题', body: '渲染应用时发生异常，您已保存的作品与本地草稿不受影响。请重试或返回首页。', digest: '错误排查编号：', reload: '重新加载', home: '返回首页' },
  'zh-TW': { title: '頁面出了點問題', body: '渲染應用時發生異常，您已儲存的作品與本地草稿不受影響。請重試或返回首頁。', digest: '錯誤排查編號：', reload: '重新載入', home: '返回首頁' },
  en: { title: 'Something went wrong', body: 'An unexpected error occurred. Your saved work and local drafts are not affected. Please retry or go back to the homepage.', digest: 'Error reference: ', reload: 'Reload', home: 'Go to homepage' },
}

function getLocale(): string {
  if (typeof document !== 'undefined') {
    const lang = document.documentElement.lang
    if (lang && messages[lang]) return lang
    const prefix = lang?.split('-')[0]
    if (prefix && messages[prefix]) return prefix
  }
  return 'zh'
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const t = messages[getLocale()] ?? messages.zh

  useEffect(() => {
    const isChunkError = /Loading chunk .+ failed|ChunkLoadError/.test(error.message)
    const reloadKey = 'chunk-reload-attempted'
    if (isChunkError && typeof sessionStorage !== 'undefined' && !sessionStorage.getItem(reloadKey)) {
      sessionStorage.setItem(reloadKey, '1')
      window.location.reload()
      return
    }
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(reloadKey)

    reportClientError({
      source: 'global_error_boundary',
      errorCode: 'UNHANDLED_GLOBAL_ERROR',
      message: error.message,
      details: { digest: error.digest ?? null },
    })
  }, [error])

  return (
    <html>
      <body>
        <div style={{ display: 'flex', minHeight: '100vh', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif', padding: '2rem', textAlign: 'center' }}>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 'bold', marginBottom: '0.75rem' }}>{t.title}</h2>
          <p style={{ color: '#666', marginBottom: '1rem', maxWidth: '28rem' }}>{t.body}</p>
          {error.digest && (
            <p style={{ color: '#888', fontSize: '0.75rem', fontFamily: 'monospace', marginBottom: '1.5rem' }}>
              {t.digest}{error.digest}
            </p>
          )}
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              onClick={() => reset()}
              style={{ padding: '0.75rem 1.5rem', backgroundColor: '#1c1917', color: 'white', borderRadius: '0.5rem', border: 'none', cursor: 'pointer' }}
            >
              {t.reload}
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              style={{ padding: '0.75rem 1.5rem', backgroundColor: '#ffffff', color: '#44403c', borderRadius: '0.5rem', border: '1px solid #e7e5e4', textDecoration: 'none' }}
            >
              {t.home}
            </a>
          </div>
        </div>
      </body>
    </html>
  )
}
