import { createHash } from 'node:crypto'
import { headers } from 'next/headers'

export async function requestOrigin(): Promise<string> {
  const requestHeaders = await headers()
  const host = requestHeaders.get('x-forwarded-host') || requestHeaders.get('host')
  if (!host) return process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
  const forwardedProto = requestHeaders.get('x-forwarded-proto')
  const proto = forwardedProto || (/^(localhost|127\.0\.0\.1|\[::1\])(?::|$)/.test(host) ? 'http' : 'https')
  return `${proto}://${host}`
}

export async function clientAddressHash(): Promise<string> {
  const requestHeaders = await headers()
  const address = (requestHeaders.get('x-forwarded-for') || '').split(',')[0].trim()
    || requestHeaders.get('x-real-ip')
    || 'unknown'
  const secret = process.env.RATE_LIMIT_HASH_SECRET || process.env.REPORT_HASH_SECRET || 'novel-mvp-rate-limit'
  return createHash('sha256').update(`${secret}:${address}`).digest('hex')
}
