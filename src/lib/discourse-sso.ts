import crypto from 'crypto'

export function signDiscoursePayload(payload: string, secret: string) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex')
}

export function verifyDiscourseSignature(payload: string, signature: string, secret: string) {
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false
  const expected = signDiscoursePayload(payload, secret)
  return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))
}

export function decodeDiscoursePayload(payload: string) {
  if (!payload || payload.length > 20000 || !/^[A-Za-z0-9+/=_-]+$/.test(payload)) return null
  try { return new URLSearchParams(Buffer.from(payload, 'base64').toString('utf8')) }
  catch { return null }
}

type UserPage = { users: { id: string; email?: string | null }[]; nextPage?: number | null }
export async function findDiscourseEmailOwner(
  listUsers: (options: { page: number; perPage: number }) => Promise<{ data: UserPage | null; error: unknown }>,
  email: string,
): Promise<{ id: string } | null> {
  let page = 1
  let owner: { id: string } | undefined
  for (;;) {
    const result = await listUsers({ page, perPage: 1000 })
    if (result.error || !result.data) throw new Error('user lookup failed')
    owner ||= result.data.users.find(user => user.email?.toLowerCase() === email)
    if (!result.data.nextPage) return owner || null
    if (result.data.nextPage <= page) throw new Error('invalid user pagination')
    page = result.data.nextPage
  }
}
