import { reportClientError } from '@/lib/client-error-report'

const reported = new WeakMap<Error, string>()

export function isChunkLoadError(error: Error) {
  return error.name === 'ChunkLoadError' || /Loading (?:CSS )?chunk .+ failed|Failed to fetch dynamically imported module/i.test(error.message)
}

function sameOriginAssets(text: string | undefined, limit: number) {
  const frames: string[] = []
  for (const [value] of text?.matchAll(/https?:\/\/[^\s)]+/g) ?? []) {
    const position = value.match(/:\d+:\d+$/)?.[0] ?? ''
    try {
      const url = new URL(value.slice(0, value.length - position.length))
      if (url.origin === window.location.origin && /^\/_next\/static\/[\w/%.[\]-]+\.(js|css)$/.test(url.pathname)) {
        frames.push(url.pathname + position)
      }
    } catch { /* Ignore malformed and non-asset frames. */ }
    if (frames.length === limit) break
  }
  return frames.join('\n').slice(0, 300) || null
}

export function reportBoundaryError(error: Error & { digest?: string }, source: 'route_error_boundary' | 'global_error_boundary') {
  const previous = reported.get(error)
  if (previous !== undefined) return previous
  const requestId = crypto.randomUUID?.() ?? ''
  reported.set(error, requestId)
  const chunkFailed = isChunkLoadError(error)
  const networkFailed = /network ?error|failed to fetch|load failed/i.test(error.message)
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
    requestId: requestId || undefined,
    source,
    errorCode: chunkFailed ? 'CHUNK_LOAD_FAILED'
      : source === 'global_error_boundary' ? 'UNHANDLED_GLOBAL_ERROR' : 'UNHANDLED_ROUTE_ERROR',
    message: chunkFailed ? 'Page asset failed to load' : networkFailed ? 'Browser network error' : undefined,
    details: {
      digest: error.digest && /^[\w.-]{1,100}$/.test(error.digest) ? error.digest : null,
      ...(error.name === 'TypeError' && { errorKind:
        /cannot read (?:properties|property) of (?:null|undefined)/i.test(error.message) ? 'missing_value'
          : /is not a function/i.test(error.message) ? 'not_callable'
          : /is not iterable/i.test(error.message) ? 'not_iterable' : 'other_type_error' }),
      operation: chunkFailed ? 'load_chunk' : networkFailed ? 'network' : 'render',
      errorName: /^[\w]{1,64}$/.test(error.name) ? error.name : 'Error',
      stackFrames: sameOriginAssets(error.stack, 3),
      deploymentCommit: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || null,
      online: window.navigator?.onLine ?? null,
      ...(chunkFailed && { autoReload, failedAsset: sameOriginAssets(error.message, 1) }),
    },
  })
  if (autoReload) window.location.reload()
  return requestId
}
