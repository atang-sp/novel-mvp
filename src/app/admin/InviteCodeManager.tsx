'use client'

import { useState, useEffect } from 'react'
import { Key, Copy, Plus, Loader2, Check } from 'lucide-react'
import { generateInviteCodes, getRecentInviteCodes } from './actions'

type InviteCode = {
  code: string
  max_uses: number
  used_count: number
  initial_credits: number
  created_at: string
}

export function InviteCodeManager() {
  const [codes, setCodes] = useState<InviteCode[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isGenerating, setIsGenerating] = useState(false)
  
  // form state
  const [count, setCount] = useState(10)
  const [credits, setCredits] = useState(20)

  // feedback state
  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const [batchCopied, setBatchCopied] = useState(false)
  
  const fetchCodes = async () => {
    setIsLoading(true)
    try {
      const data = await getRecentInviteCodes()
      setCodes(data)
    } catch (e) {
      console.error(e)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    fetchCodes()
  }, [])

  const handleGenerate = async () => {
    if (count <= 0 || count > 100) return
    setIsGenerating(true)
    try {
      await generateInviteCodes(count, credits)
      await fetchCodes()
    } catch (e) {
      console.error(e)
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
          <h2 className="text-lg font-medium text-stone-900">邀请码管理 (Beta 内测)</h2>
        </div>
        <button
          onClick={copyUnused}
          disabled={!codes.some(c => c.used_count < c.max_uses)}
          className="text-xs text-stone-500 hover:text-stone-900 flex items-center gap-1 bg-stone-100 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-40"
        >
          {batchCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          {batchCopied ? '已复制到剪贴板' : '一键复制未使用的邀请码'}
        </button>
      </div>

      <div className="p-6 border-b border-stone-100 bg-stone-50/50">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-stone-500">生成数量</label>
            <input 
              type="number" 
              value={count} 
              onChange={e => setCount(parseInt(e.target.value))} 
              className="w-24 px-3 py-2 border border-stone-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-stone-500">附赠额度 (生成次数)</label>
            <input 
              type="number" 
              value={credits} 
              onChange={e => setCredits(parseInt(e.target.value))} 
              className="w-32 px-3 py-2 border border-stone-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
            />
          </div>
          <button 
            onClick={handleGenerate}
            disabled={isGenerating}
            className="h-[38px] px-5 bg-stone-900 text-white rounded-lg text-sm font-medium hover:bg-stone-800 transition-colors flex items-center gap-2 disabled:opacity-50"
          >
            {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            批量生成
          </button>
        </div>
      </div>

      <div className="max-h-[400px] overflow-y-auto p-0">
        {isLoading ? (
          <div className="p-8 text-center text-stone-400"><Loader2 className="w-5 h-5 animate-spin mx-auto" /></div>
        ) : codes.length === 0 ? (
          <div className="p-8 text-center text-stone-500 text-sm">暂无邀请码，请生成。</div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-white/95 backdrop-blur text-xs font-medium text-stone-500 border-b border-stone-200">
              <tr>
                <th className="px-6 py-3">邀请码</th>
                <th className="px-6 py-3">状态</th>
                <th className="px-6 py-3">附赠额度</th>
                <th className="px-6 py-3">创建时间</th>
                <th className="px-6 py-3">操作</th>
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
                        {isUsed ? '已使用' : '未使用'}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-stone-600">{c.initial_credits}</td>
                    <td className="px-6 py-3 text-stone-500 text-xs">{new Date(c.created_at).toLocaleString('zh-CN')}</td>
                    <td className="px-6 py-3">
                      <button 
                        onClick={() => copyToClipboard(c.code)}
                        className="text-stone-400 hover:text-stone-900 transition-colors"
                        title="复制"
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
