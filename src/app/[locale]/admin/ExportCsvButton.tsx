'use client'

import { Download } from 'lucide-react'
import { useTranslations } from 'next-intl'

export function ExportCsvButton({ href, label }: { href: string; label?: string }) {
  const t = useTranslations('AdminCommon')

  return (
    <a
      href={href}
      download
      className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 shadow-sm transition-colors"
    >
      <Download className="w-3.5 h-3.5" />
      {label || t('exportCsv')}
    </a>
  )
}
