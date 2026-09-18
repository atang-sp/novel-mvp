'use client'

import { useFormStatus } from 'react-dom'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import ProgressStatus from '@/components/ProgressStatus'

export default function CreateStorySubmit() {
  const { pending } = useFormStatus()

  return (
    <div className="space-y-3">
      <Button type="submit" className="w-full" disabled={pending} aria-busy={pending}>
        {pending && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
        {pending ? '正在创建小说…' : '开始创作'}
      </Button>
      {pending && (
        <ProgressStatus label="正在创建小说…" hint="正在保存标题和设定，完成后将自动打开正文页并开始生成。" />
      )}
    </div>
  )
}
