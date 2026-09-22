'use client'

import { useFormStatus } from 'react-dom'
import { Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import ProgressStatus from '@/components/ProgressStatus'

export default function CreateStorySubmit() {
  const { pending } = useFormStatus()

  return (
    <div className="space-y-4 pt-2">
      <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
        <input name="adult_terms" value="2026-09-21" required type="checkbox" className="mt-0.5" />
        <span>我已年满 18 周岁，并确认故事中的所有人物均为成年人；作品为虚构且遵守明确同意边界。</span>
      </label>
      <Button
        type="submit"
        disabled={pending}
        aria-busy={pending}
        className="w-full h-13 py-3.5 text-base font-semibold shadow-lg shadow-amber-600/10 bg-stone-900 hover:bg-stone-800 text-stone-100 rounded-xl transition-all active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
      >
        {pending ? (
          <>
            <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />
            <span>正在创建小说并构思第一章…</span>
          </>
        ) : (
          <>
            <Sparkles aria-hidden="true" className="h-5 w-5 text-amber-400" />
            <span>开启创作之旅 · 生成第一章</span>
          </>
        )}
      </Button>
      {pending && (
        <ProgressStatus
          label="正在创建小说…"
          hint="正在保存标题与世界观设定，完成后将自动打开正文阅读器并开始生成第一章正文。"
        />
      )}
    </div>
  )
}
