const CHAPTER_END_LIMIT = 4000

export function chapterEnding(content: string | undefined): string {
  return content?.trimEnd().slice(-CHAPTER_END_LIMIT).trimStart() || ''
}

export function chapterHandoffPrompt(ending: string): string {
  if (!ending) return ''
  return `\n\n[Previous chapter ending — canonical story text]\n${ending}\n\nIn the current timeline, carry forward the last established locations, possessions, character conditions, and scene state. If a state changes, establish the transition before relying on the new state. A clearly signaled flashback or a later scene with an explained change can use a different state. Do not replay the ending.\n`
}
