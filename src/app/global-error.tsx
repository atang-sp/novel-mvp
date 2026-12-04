'use client'

import { useEffect } from 'react'
import { reportClientError } from '@/lib/client-error-report'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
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
          <h2 style={{ fontSize: '1.5rem', fontWeight: 'bold', marginBottom: '0.75rem' }}>页面出了点问题</h2>
          <p style={{ color: '#666', marginBottom: '1rem', maxWidth: '28rem' }}>渲染应用时发生异常，您已保存的作品与本地草稿不受影响。请重试或返回首页。</p>
          {error.digest && (
            <p style={{ color: '#888', fontSize: '0.75rem', fontFamily: 'monospace', marginBottom: '1.5rem' }}>
              错误排查编号：{error.digest}
            </p>
          )}
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              onClick={() => reset()}
              style={{ padding: '0.75rem 1.5rem', backgroundColor: '#1c1917', color: 'white', borderRadius: '0.5rem', border: 'none', cursor: 'pointer' }}
            >
              重新加载
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              style={{ padding: '0.75rem 1.5rem', backgroundColor: '#ffffff', color: '#44403c', borderRadius: '0.5rem', border: '1px solid #e7e5e4', textDecoration: 'none' }}
            >
              返回首页
            </a>
          </div>
        </div>
      </body>
    </html>
  )
}
