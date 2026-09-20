type AdminUser = {
  id: string
  email?: string | null
}

const defaultAdminEmails = ['rkz2013@126.com']

function getAdminEmails() {
  const configuredEmails = [
    process.env.ADMIN_EMAIL,
    ...(process.env.ADMIN_EMAILS?.split(',') ?? []),
  ]

  return new Set(
    [...defaultAdminEmails, ...configuredEmails]
      .map((email) => email?.trim().toLowerCase())
      .filter((email): email is string => Boolean(email)),
  )
}

export function isAdminUser(user: AdminUser | null | undefined) {
  if (!user) return false

  const adminUserId = process.env.ADMIN_USER_ID?.trim()
  if (adminUserId && user.id === adminUserId) return true

  const email = user.email?.trim().toLowerCase()
  return Boolean(email && getAdminEmails().has(email))
}
