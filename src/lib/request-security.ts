import 'server-only'

import crypto from 'crypto'

export function safeInternalPath(value: string | null, fallback = '/stories') {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : fallback
}

export function requestIp(request: Request) {
  return request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || 'unknown'
}

export function keyedHash(value: string, secretName = 'REPORT_HASH_SECRET'): string | null {
  const secret = process.env[secretName]
  if (!secret) {
    console.error(`[security] ${secretName} is not configured`)
    return null
  }
  return crypto.createHmac('sha256', secret).update(value).digest('hex')
}

export function isDiscourseSsoEnabled() {
  return process.env.DISCOURSE_SSO_ENABLED?.toLowerCase() === 'true'
}
