import { reportClientError } from '@/lib/client-error-report'

export function isChunkLoadError(error: Error) {
  return error.name === 'ChunkLoadError' || /Loading (?:CSS )?chunk .+ failed|Failed to fetch dynamically imported module/i.test(error.message)
}

export function reportBoundaryError(error: Error & { digest?: string }, source: 'route_error_boundary' | 'global_error_boundary') {
  const chunkFailed = isChunkLoadError(error)
  let autoReload = false
  if (chunkFailed) {
    try {
      const key = `novel-chunk-reload:${window.location.pathname}`
      if (!window.sessionStorage.getItem(key)) {
        window.sessionStorage.setItem(key, '1')
        autoReload = true
      }
    } catch { /* Keep manual reload available when storage is blocked. */ }
  }

  reportClientError({
    source,
    errorCode: chunkFailed ? 'CHUNK_LOAD_FAILED'
      : source === 'global_error_boundary' ? 'UNHANDLED_GLOBAL_ERROR' : 'UNHANDLED_ROUTE_ERROR',
    message: error.message,
    details: chunkFailed ? { digest: error.digest ?? null, autoReload } : { digest: error.digest ?? null },
  })
  if (autoReload) window.location.reload()
}
