export function emailSignupEnabled(): boolean {
  if (process.env.EMAIL_SIGNUP_ENABLED === 'true') return true
  if (process.env.EMAIL_SIGNUP_ENABLED === 'false') return false
  // Production is forum-only until custom SMTP is configured. Preview and
  // local builds keep email signup so authentication and browser tests work.
  return process.env.VERCEL_ENV !== 'production'
}

export function gachaEnabled(): boolean {
  if (process.env.GACHA_ENABLED === 'true') return true
  if (process.env.GACHA_ENABLED === 'false') return false
  return process.env.VERCEL_ENV !== 'production'
}
