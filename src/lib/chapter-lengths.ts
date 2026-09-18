export const chapterLengths = {
  short: { label: '短章', range: '600–900 字', tokens: 4096 },
  standard: { label: '标准章', range: '1200–1800 字', tokens: 6144 },
} as const
export type ChapterLength = keyof typeof chapterLengths
