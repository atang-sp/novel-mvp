export const chapterLengths = {
  initial: { label: '首发/长章', range: '1500–2000 字', tokens: 6144 },
  standard: { label: '续写/标准', range: '800–1200 字', tokens: 4096 },
  short: { label: '小步快走', range: '400–800 字', tokens: 2048 },
} as const
export type ChapterLength = keyof typeof chapterLengths
