export type RevisionImpactReport = {
  findings: {
    chapter: number
    originalQuote: string | null
    revisedQuote: string | null
    laterQuote: string
    detail: string
  }[]
  checked: number
  through?: number
  partial?: boolean
}
