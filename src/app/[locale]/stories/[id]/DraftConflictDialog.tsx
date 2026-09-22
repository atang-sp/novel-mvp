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
          <p className="text-sm text-stone-500 mt-1">本地与云端草稿不一致，请选择保留哪个版本。未选择前两个版本均不会被覆盖。</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Local version */}
          <div className="border border-amber-200 bg-amber-50 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-700 uppercase tracking-wide">本地版本</span>
              <span className="text-xs text-amber-600">第 {local.sequence} 章</span>
            </div>
            <p className="text-xs text-stone-500">设备：{local.deviceId.slice(0, 8)}…</p>
            {local.updatedAt && <p className="text-xs text-stone-400">{formatDate(local.updatedAt)}</p>}
            <p className="text-sm text-stone-700 leading-relaxed border-t border-amber-100 pt-2">
              {preview(local.content) || <span className="text-stone-400 italic">（无内容）</span>}
            </p>
          </div>

          {/* Cloud version */}
          <div className="border border-sky-200 bg-sky-50 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-sky-700 uppercase tracking-wide">云端版本</span>
              <span className="text-xs text-sky-600">第 {server.sequence} 章</span>
            </div>
            <p className="text-xs text-stone-500">设备：{server.device_id.slice(0, 8)}…</p>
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
            {isSaving ? '保存中…' : '保留本地'}
          </Button>
          <Button
            className="flex-1 bg-sky-700 hover:bg-sky-800 text-white"
            onClick={onUseCloud}
            disabled={isSaving}
          >
            使用云端
          </Button>
        </div>
        <p className="text-[11px] text-center text-stone-400">两个版本的内容均已安全保存在本地，选择后才会覆盖云端。</p>
      </div>
    </div>
  )
}
