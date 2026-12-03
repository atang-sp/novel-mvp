export function isSameOriginJson(request: Request) {
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  const url = new URL(request.url)
  const host = request.headers.get('Host')
  // Next can construct request.url with an internal hostname behind a proxy.
  const protocol = request.headers.get('X-Forwarded-Proto') === 'https' ? 'https:' : url.protocol
  const publicOrigin = host ? `${protocol}//${host}` : url.origin
  return (!origin || origin === url.origin || origin === publicOrigin) &&
    (!site || site === 'same-origin') && request.headers.get('Content-Type')?.split(';', 1)[0].trim() === 'application/json'
}
