const ENGLISH_WEEKDAYS: Record<string, number> = {
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7,
}
const CHINESE_WEEKDAYS: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }

function weekdayNumber(value: string): number | undefined {
  return CHINESE_WEEKDAYS[value] ?? ENGLISH_WEEKDAYS[value.toLowerCase()]
}

function todayWeekdayMentions(text: string): { index: number; day: number }[] {
  const mentions: { index: number; day: number }[] = []
  for (const match of text.matchAll(/今天(?:是|为)?周([一二三四五六日天])/g)) mentions.push({ index: match.index || 0, day: weekdayNumber(match[1])! })
  for (const match of text.matchAll(/\btoday(?:\s+is|\s+was)?\s*[, :]?\s*(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/gi)) mentions.push({ index: match.index || 0, day: weekdayNumber(match[1])! })
  return mentions.sort((left, right) => left.index - right.index)
}

function tomorrowWeekdayMentions(text: string): { index: number; day: number; match: string }[] {
  const mentions: { index: number; day: number; match: string }[] = []
  for (const match of text.matchAll(/明天(?:是)?周([一二三四五六日天])/g)) mentions.push({ index: match.index || 0, day: weekdayNumber(match[1])!, match: match[0] })
  for (const match of text.matchAll(/\btomorrow(?:\s+will\s+be|\s+is)?\s*[,(:]?\s*(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/gi)) mentions.push({ index: match.index || 0, day: weekdayNumber(match[1])!, match: match[0] })
  return mentions.sort((left, right) => left.index - right.index)
}

function chapterWeekday(text: string): { index: number; day: number } | undefined {
  const chinese = /周([一二三四五六日天])/.exec(text.slice(0, 180))
  if (chinese) return { index: chinese.index || 0, day: weekdayNumber(chinese[1])! }
  const english = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.exec(text.slice(0, 180))
  if (english) return { index: english.index || 0, day: weekdayNumber(english[1])! }
  return undefined
}

function dayAdvanceCount(text: string): number {
  return [...text.matchAll(/第二天|次日|隔天|\b(?:the\s+)?(?:next|following)\s+day\b|\bthe\s+day\s+after\b/gi)].length
}

export type ProseDateIssue = { code: 'DAY_CONFLICT' | 'CROSS_CHAPTER_DAY_CONFLICT'; detail: string; evidence: string; start: number; end: number }

export function inspectProseDates(content: string, priorContent = ''): ProseDateIssue[] {
  const issues: ProseDateIssue[] = []
  const explicitToday = todayWeekdayMentions(content)
  const openingWeekday = chapterWeekday(content)
  for (const tomorrow of tomorrowWeekdayMentions(content)) {
    const currentDay = explicitToday.filter(item => item.index < tomorrow.index).at(-1) || openingWeekday
    if (!currentDay || currentDay.index >= tomorrow.index) continue
    const advance = dayAdvanceCount(content.slice(currentDay.index, tomorrow.index))
    const expected = ((currentDay.day - 1 + advance + 1) % 7) + 1
    if (tomorrow.day !== expected) {
      const reference = Object.entries(CHINESE_WEEKDAYS).find(([, day]) => day === currentDay.day)?.[0]
      const actual = Object.entries(CHINESE_WEEKDAYS).find(([, day]) => day === tomorrow.day)?.[0]
      const label = reference ? `周${reference}` : Object.keys(ENGLISH_WEEKDAYS).find(key => ENGLISH_WEEKDAYS[key] === currentDay.day)
      const tomorrowLabel = actual ? `周${actual}` : Object.keys(ENGLISH_WEEKDAYS).find(key => ENGLISH_WEEKDAYS[key] === tomorrow.day)
      issues.push({ code: 'DAY_CONFLICT', detail: `${label}的明天被写成${tomorrowLabel}`, evidence: tomorrow.match, start: tomorrow.index, end: tomorrow.index + tomorrow.match.length })
    }
  }
  const priorTail = priorContent.slice(-350)
  const priorDay = todayWeekdayMentions(priorTail).at(-1)
  const followingDay = /(?:第二天|次日|隔天|\b(?:the\s+)?(?:next|following)\s+day\b|\bthe\s+day\s+after\b)[^。！？.!?\n]{0,80}?(?:周([一二三四五六日天])|(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))/i.exec(content.slice(0, 220))
  if (priorDay && followingDay) {
    const mentionedDay = weekdayNumber(followingDay[1] || followingDay[2])
    const expected = (priorDay.day % 7) + 1
    if (mentionedDay && mentionedDay !== expected) {
      const previousLabel = Object.keys(ENGLISH_WEEKDAYS).find(key => ENGLISH_WEEKDAYS[key] === priorDay.day)
      const nextLabel = followingDay[1] ? `周${followingDay[1]}` : followingDay[2]
      issues.push({ code: 'CROSS_CHAPTER_DAY_CONFLICT', detail: `前章今天是${previousLabel}，次日被写成${nextLabel}`, evidence: followingDay[0], start: followingDay.index, end: followingDay.index + followingDay[0].length })
    }
  }
  return issues
}
