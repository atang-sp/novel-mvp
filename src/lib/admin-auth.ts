type AdminUser = {
  id: string
}

function getAdminUserIds() {
  return new Set((process.env.ADMIN_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean))
}

export function isAdminUser(user: AdminUser | null | undefined) {
  if (!user) return false

  return getAdminUserIds().has(user.id)
}
