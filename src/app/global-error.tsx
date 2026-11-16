'use client'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html>
      <body>
        <div style={{ display: 'flex', minHeight: '100vh', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif', padding: '2rem', textAlign: 'center' }}>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 'bold', marginBottom: '1rem' }}>页面出错了</h2>
          <p style={{ color: '#666', marginBottom: '2rem' }}>渲染应用布局时发生了严重错误。({error.message})</p>
          <button
            onClick={() => reset()}
            style={{ padding: '0.75rem 1.5rem', backgroundColor: '#1c1917', color: 'white', borderRadius: '0.5rem', border: 'none', cursor: 'pointer' }}
          >
            重试
          </button>
        </div>
      </body>
    </html>
  )
}
