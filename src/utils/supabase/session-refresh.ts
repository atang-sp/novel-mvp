const AUTH_TOKEN_COOKIE_RE = /^(sb-[^-]+-auth-token)(?:\.(\d+))?$/
const BASE64_PREFIX = 'base64-'

function decodeBase64UrlUtf8(encoded: string): string | null {
  try {
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
    const padLength = (4 - (base64.length % 4)) % 4
    const binary = atob(base64 + '='.repeat(padLength))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

function decodeCookiePayload(raw: string): string | null {
  if (!raw.startsWith(BASE64_PREFIX)) return raw
  return decodeBase64UrlUtf8(raw.slice(BASE64_PREFIX.length))
}

function readJwtExp(token: unknown): number | null {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null
  const decoded = decodeBase64UrlUtf8(parts[1])
  if (!decoded) return null
  try {
    const payload = JSON.parse(decoded) as { exp?: unknown }
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : null
  } catch {
    return null
  }
}

/**
 * Returns true when an existing Supabase auth cookie needs a server-side session
 * refresh/verification in middleware, and false when there is either no session
 * cookie (anonymous visitor) or the stored access token is still fresh.
 */
export function shouldRefreshSupabaseSession(
  cookies: ReadonlyArray<{ name: string; value: string }>,
  nowSeconds = Math.floor(Date.now() / 1000),
  refreshWindowSeconds = 300
): boolean {
  const groups = new Map<string, Array<{ index: number; value: string }>>()

  for (const cookie of cookies) {
    if (cookie.name.endsWith('-code-verifier')) continue
    const match = AUTH_TOKEN_COOKIE_RE.exec(cookie.name)
    if (!match) continue
    const baseName = match[1]
    const index = match[2] === undefined ? 0 : Number(match[2])
    const chunks = groups.get(baseName)
    if (chunks) chunks.push({ index, value: cookie.value })
    else groups.set(baseName, [{ index, value: cookie.value }])
  }

  if (groups.size === 0) return false

  for (const chunks of groups.values()) {
    chunks.sort((a, b) => a.index - b.index)
    const combined = chunks.map(chunk => chunk.value).join('')
    const decoded = decodeCookiePayload(combined)
    if (!decoded) return true

    let session: { expires_at?: unknown; access_token?: unknown }
    try {
      session = JSON.parse(decoded) as { expires_at?: unknown; access_token?: unknown }
    } catch {
      return true
    }

    if (!session || typeof session !== 'object') return true

    const expiresAt =
      typeof session.expires_at === 'number' && Number.isFinite(session.expires_at)
        ? session.expires_at
        : readJwtExp(session.access_token)

    if (expiresAt === null) return true
    if (expiresAt <= nowSeconds + refreshWindowSeconds) return true
  }

  return false
}
