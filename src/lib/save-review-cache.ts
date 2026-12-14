// Process-local. Store only the judge's JSON, never the prompt or a save receipt.
// A hit must still pass current evidence validation and atomic receipt issuance.
const entries = new Map<string, { json: string; expires: number }>()
const ttl = 5 * 60_000

export function lookupSaveReview(key: string, now = Date.now()) {
  const entry = entries.get(key)
  if (entry && entry.expires > now) return entry.json
  entries.delete(key)
}

export function rememberSaveReview(key: string, json: string, now = Date.now()) {
  if (json.length > 64_000) return
  for (const [id, item] of entries) if (item.expires <= now) entries.delete(id)
  if (entries.size >= 64) entries.delete(entries.keys().next().value!)
  entries.set(key, { json, expires: now + ttl })
}
