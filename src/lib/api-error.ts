import { z } from 'zod'

const uuidSchema = z.string().uuid()

export function resolveRequestId(request?: Request, preferred?: string | null): string {
  const fromPreferred = preferred && uuidSchema.safeParse(preferred).success ? preferred : null
  if (fromPreferred) return fromPreferred
  const fromHeader = request?.headers.get('X-Request-Id') || request?.headers.get('X-Generation-Request-Id')
  if (fromHeader && uuidSchema.safeParse(fromHeader).success) return fromHeader
  return crypto.randomUUID()
}

export function withRequestId(response: Response, requestId: string): Response {
  try {
    response.headers.set('X-Request-Id', requestId)
    return response
  } catch {
    const headers = new Headers(response.headers)
    headers.set('X-Request-Id', requestId)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}

export function apiJsonError(
  code: string,
  status: number,
  requestId: string,
  options: {
    headers?: HeadersInit
    extra?: Record<string, unknown>
    includeRequestIdInBody?: boolean
  } = {},
): Response {
  const headers = new Headers(options.headers)
  headers.set('X-Request-Id', requestId)
  const body: Record<string, unknown> = {
    error: code,
    ...(options.includeRequestIdInBody !== false ? { requestId } : {}),
    ...(options.extra ?? {}),
  }
  return Response.json(body, { status, headers })
}

/**
 * Validates same-origin JSON requests behind proxies where Next.js may populate
 * `request.url` with an internal hostname.
 */
export function isSameOriginJsonRequest(request: Request): boolean {
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  const url = new URL(request.url)
  const host = request.headers.get('Host')
  const protocol = request.headers.get('X-Forwarded-Proto') === 'https' ? 'https:' : url.protocol
  const publicOrigin = host ? `${protocol}//${host}` : url.origin
  if ((origin && origin !== url.origin && origin !== publicOrigin) || (site && site !== 'same-origin')) {
    return false
  }
  return request.headers.get('Content-Type')?.split(';', 1)[0].trim() === 'application/json'
}
