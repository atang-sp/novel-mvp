export const chapterLengths = {
  initial: { label: '首发/长章', range: '2500–3500 字', tokens: 8192 },
  standard: { label: '续写/标准', range: '1200–2000 字', tokens: 5120 },
  short: { label: '小步快走', range: '500–800 字', tokens: 2048 },
} as const
export type ChapterLength = keyof typeof chapterLengths
