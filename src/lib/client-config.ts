export function isPublicSupabaseKey(key: string): boolean {
  if (key.startsWith('sb_publishable_') && key.length > 20) return true
  if (key.split('.').length !== 3) return false
  try {
    const payload = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return payload.role === 'anon'
  } catch { return false }
}
