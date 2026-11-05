'use client'

import { useState, useEffect, useCallback } from 'react'
import { Key, Copy, Plus, Loader2, Check } from 'lucide-react'
import { generateInviteCodes, getRecentInviteCodes } from './actions'
import { useLocale, useTranslations } from 'next-intl'

type InviteCode = {
  code: string
  max_uses: number
  used_count: number
  initial_credits: number
  created_at: string
}

export function InviteCodeManager() {
  const locale = useLocale()
  const t = useTranslations('InviteCodeManager')
  const [codes, setCodes] = useState<InviteCode[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isGenerating, setIsGenerating] = useState(false)
  
  // form state
  const [count, setCount] = useState(10)
  const [credits, setCredits] = useState(20)

  // feedback state
  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const [batchCopied, setBatchCopied] = useState(false)
  const [notice, setNotice] = useState<{ type: 'success' | 'error', message: string } | null>(null)
  
  const fetchCodes = useCallback(async () => {
    setIsLoading(true)
    try {
      const data = await getRecentInviteCodes(locale)
      setCodes(data)
    } catch (e) {
      console.error(e)
      setNotice({
        type: 'error',
        message: e instanceof Error ? e.message : t('readFailed'),
      })
    } finally {
      setIsLoading(false)
    }
  }, [locale, t])

  useEffect(() => {
    void fetchCodes()
  }, [fetchCodes])

  const handleGenerate = async () => {
    if (!Number.isInteger(count) || count <= 0 || count > 100) {
      setNotice({ type: 'error', message: t('invalidCount') })
      return
    }
    if (!Number.isInteger(credits) || credits < 0 || credits > 100000) {
      setNotice({ type: 'error', message: t('invalidCredits') })
      return
    }

    setNotice(null)
    setIsGenerating(true)
    try {
      const generatedCodes = await generateInviteCodes(count, credits, locale)
      await fetchCodes()
      setNotice({ type: 'success', message: t('generated', { count: generatedCodes.length.toLocaleString(locale) }) })
    } catch (e) {
      console.error(e)
      setNotice({
        type: 'error',
        message: e instanceof Error ? e.message : t('generateFailed'),
      })
    } finally {
      setIsGenerating(false)
    }
  }

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text)
    setCopiedCode(text)
    setTimeout(() => setCopiedCode(null), 2000)
  }

  const copyUnused = () => {
    const unused = codes.filter(c => c.used_count < c.max_uses).map(c => c.code).join('\n')
    if (!unused) return
    navigator.clipboard.writeText(unused)
    setBatchCopied(true)
    setTimeout(() => setBatchCopied(false), 2000)
  }

  return (
    <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
      <div className="px-6 py-5 border-b border-stone-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Key className="w-5 h-5 text-amber-500" />
          <h2 className="text-lg font-medium text-stone-900">{t('title')}</h2>
        </div>
        <button
          onClick={copyUnused}
          disabled={!codes.some(c => c.used_count < c.max_uses)}
          className="text-xs text-stone-500 hover:text-stone-900 flex items-center gap-1 bg-stone-100 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-40"
        >
          {batchCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          {batchCopied ? t('copied') : t('copyUnused')}
        </button>
      </div>

      <div className="p-6 border-b border-stone-100 bg-stone-50/50">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-stone-500">{t('countLabel')}</label>
            <input 
              type="number" 
              min={1}
              max={100}
              step={1}
              value={count} 
              onChange={e => setCount(Number(e.target.value))}
              className="w-24 px-3 py-2 border border-stone-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-stone-500">{t('creditsLabel')}</label>
            <input 
              type="number" 
              min={0}
              max={100000}
              step={1}
              value={credits} 
              onChange={e => setCredits(Number(e.target.value))}
              className="w-32 px-3 py-2 border border-stone-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
            />
          </div>
          <button 
            onClick={handleGenerate}
            disabled={isGenerating}
            className="h-[38px] px-5 bg-stone-900 text-white rounded-lg text-sm font-medium hover:bg-stone-800 transition-colors flex items-center gap-2 disabled:opacity-50"
          >
            {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {isGenerating ? t('generating') : t('generate')}
          </button>
        </div>
        {notice && (
          <div
            role={notice.type === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className={`mt-4 rounded-lg border px-3 py-2 text-sm ${
              notice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {notice.message}
          </div>
        )}
      </div>

      <div className="max-h-[400px] overflow-y-auto p-0">
        {isLoading ? (
          <div className="p-8 text-center text-stone-400"><Loader2 className="w-5 h-5 animate-spin mx-auto" /></div>
        ) : codes.length === 0 ? (
          <div className="p-8 text-center text-stone-500 text-sm">{t('empty')}</div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-white/95 backdrop-blur text-xs font-medium text-stone-500 border-b border-stone-200">
              <tr>
                <th className="px-6 py-3">{t('code')}</th>
                <th className="px-6 py-3">{t('status')}</th>
                <th className="px-6 py-3">{t('credits')}</th>
                <th className="px-6 py-3">{t('createdAt')}</th>
                <th className="px-6 py-3">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-sm">
              {codes.map((c) => {
                const isUsed = c.used_count >= c.max_uses
                return (
                  <tr key={c.code} className="hover:bg-stone-50 transition-colors">
                    <td className="px-6 py-3 font-mono text-stone-900 font-semibold">{c.code}</td>
                    <td className="px-6 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
                        isUsed ? 'bg-stone-100 text-stone-500' : 'bg-emerald-100 text-emerald-700'
                      }`}>
                        {isUsed ? t('used') : t('unused')}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-stone-600">{c.initial_credits.toLocaleString(locale)}</td>
                    <td className="px-6 py-3 text-stone-500 text-xs">{new Date(c.created_at).toLocaleString(locale)}</td>
                    <td className="px-6 py-3">
                      <button 
                        onClick={() => copyToClipboard(c.code)}
                        className="text-stone-400 hover:text-stone-900 transition-colors"
                        title={t('copy')}
                      >
                        {copiedCode === c.code ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
