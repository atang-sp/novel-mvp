'use client'

import { Button } from '@/components/ui/button'
import type { CloudDraft } from './actions'

interface LocalDraftInfo {
  content: string
  sequence: number
  deviceId: string
  updatedAt?: string
}

interface DraftConflictDialogProps {
  local: LocalDraftInfo
  server: CloudDraft
  onKeepLocal: () => void
  onUseCloud: () => void
  isSaving?: boolean
}

function preview(text: string, maxLen = 120) {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > maxLen ? clean.slice(0, maxLen) + '…' : clean
}

function formatDate(iso?: string) {
  if (!iso) return '未知时间'
  try {
    return new Date(iso).toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  } catch { return iso }
}

export default function DraftConflictDialog({ local, server, onKeepLocal, onUseCloud, isSaving }: DraftConflictDialogProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl p-6 w-full max-w-lg shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-200">
        <div>
          <h2 className="text-lg font-bold text-stone-800">草稿版本冲突</h2>
          <p className="text-sm text-stone-500 mt-1">发现两份尚未正式保存的草稿。请选择继续编辑哪一份；选择前不会覆盖任何版本。</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Current browser draft */}
          <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-700 uppercase tracking-wide">当前版本</span>
              <span className="text-xs text-amber-600">第 {local.sequence} 章</span>
            </div>
            {local.updatedAt && <p className="text-xs text-stone-400">{formatDate(local.updatedAt)}</p>}
            <p className="text-sm text-stone-700 leading-relaxed border-t border-amber-100 pt-2">
              {preview(local.content) || <span className="text-stone-400 italic">（无内容）</span>}
            </p>
          </div>

          {/* Other draft version */}
          <div className="border border-sky-200 bg-sky-50 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-sky-700 uppercase tracking-wide">另一版本</span>
              <span className="text-xs text-sky-600">第 {server.sequence} 章</span>
            </div>
            {server.updated_at && <p className="text-xs text-stone-400">{formatDate(server.updated_at)}</p>}
            <p className="text-sm text-stone-700 leading-relaxed border-t border-sky-100 pt-2">
              {preview(server.content) || <span className="text-stone-400 italic">（无内容）</span>}
            </p>
          </div>
        </div>

        <div className="flex gap-3 pt-1">
          <Button
            variant="outline"
            className="flex-1 border-amber-300 text-amber-800 hover:bg-amber-50"
            onClick={onKeepLocal}
            disabled={isSaving}
          >
            {isSaving ? '暂存中…' : '保留当前版本'}
          </Button>
          <Button
            className="flex-1 bg-sky-700 hover:bg-sky-800 text-white"
            onClick={onUseCloud}
            disabled={isSaving}
          >
            使用另一版本
          </Button>
        </div>
        <p className="text-[11px] text-center text-stone-400">选择后会以选中的草稿继续编辑；正式保存章节前仍可修改。</p>
      </div>
    </div>
  )
}
