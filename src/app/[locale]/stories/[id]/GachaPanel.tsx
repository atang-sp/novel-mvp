'use client'

import { useCompletion } from '@ai-sdk/react'
import { useState, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import ReactMarkdown from 'react-markdown'
import { Loader2, Check } from 'lucide-react'
import { notifyCredits } from '@/lib/credits-client'
import { useTranslations } from 'next-intl'
import { promptSnapshotUnavailable, type PromptVariant } from '@/lib/generation-prompt'

const VARIANTS: { type: PromptVariant, color: string }[] = [
  { type: 'psychology', color: 'bg-blue-50/50 border-blue-200' },
  { type: 'action', color: 'bg-rose-50/50 border-rose-200' },
  { type: 'plot', color: 'bg-purple-50/50 border-purple-200' },
]

function GachaOption({ storyId, isDefaultInstruction, length, sequence, requestPrompt, variant, batchId, requestId, onSelect, isActive, onGenerateComplete }: {
  storyId: string
  isDefaultInstruction: boolean
  length: string
  sequence: number
  requestPrompt: string
  variant: { type: PromptVariant, color: string }
  batchId: string
  requestId: string
  onSelect: (content: string, requestId: string) => void
  isActive: boolean
  onGenerateComplete: () => void
}) {
  const t = useTranslations('GachaPanel')
  const tReader = useTranslations('Reader')
  const [started, setStarted] = useState(false)
  
  const { completion, complete, isLoading, stop, error } = useCompletion({
    api: '/api/generate',
    streamProtocol: 'data',
    body: { requestId, storyId, draftId: batchId, isDefaultInstruction, instruction: requestPrompt, length, sequence, variant: variant.type, reservationId: batchId, temperature: 0.85 },
    onFinish: () => onGenerateComplete(),
    onError: () => onGenerateComplete(),
  })

  useEffect(() => {
    if (isActive && !started) {
      setStarted(true)
      void complete('')
    }
  }, [isActive, started, complete, requestPrompt])

  return (
    <div className={`flex flex-col h-[500px] sm:h-[600px] border rounded-xl p-4 transition-all shadow-sm ${variant.color}`}>
      <div className="flex items-center justify-between mb-4 border-b pb-2 border-stone-200/50">
        <h3 className="font-semibold text-stone-700 flex items-center gap-2">
          {t(variant.type)}
          {isLoading && <Loader2 className="h-3 w-3 animate-spin text-stone-400" />}
        </h3>
      </div>
      <div className="flex-1 overflow-auto prose prose-sm prose-stone mb-4 prose-p:indent-6">
        {error && <p role="alert">{tReader(error.message.includes(promptSnapshotUnavailable) ? 'promptSnapshotUnavailable' : 'generationError')}</p>}
        {(!error || completion.trim()) && <ReactMarkdown>{completion || t('connecting')}</ReactMarkdown>}
        {isLoading && <span className="writing-dot inline-block h-4 w-1 rounded-full bg-amber-600 ml-1" />}
      </div>
      <div className="flex justify-between items-center mt-auto pt-4 border-t border-stone-200/50">
        <Button variant="outline" size="sm" onClick={() => stop()} disabled={!isLoading}>{t('stop')}</Button>
        <Button size="sm" onClick={() => onSelect(completion, requestId)} disabled={isLoading || !completion.trim()} className="bg-stone-900 hover:bg-stone-800 text-white">
          <Check className="h-4 w-4 mr-1" />
          {t('choose')}
        </Button>
      </div>
    </div>
  )
}

export default function GachaPanel({ storyId, isDefaultInstruction, length, sequence, requestPrompt, batchId, requestIds, onSelect, onCancel }: {
  storyId: string
  isDefaultInstruction: boolean
  length: string
  sequence: number
  requestPrompt: string
  batchId: string
  requestIds: Record<PromptVariant, string>
  onSelect: (content: string, requestId: string) => void
  onCancel: () => void
}) {
  const t = useTranslations('GachaPanel')
  const settledCount = useRef(0)
  const completed = () => {
    settledCount.current += 1
    if (settledCount.current === VARIANTS.length) notifyCredits('settled')
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white/80 backdrop-blur-sm p-4 sm:p-8">
      <div className="flex justify-between items-center mb-6 max-w-7xl mx-auto w-full">
        <div>
          <h2 className="text-2xl font-bold text-stone-800">{t('title')}</h2>
          <p className="text-stone-500 text-sm mt-1">{t('description')}</p>
        </div>
        <Button variant="ghost" onClick={onCancel}>{t('cancel')}</Button>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 max-w-7xl mx-auto w-full flex-1 overflow-y-auto pb-20">
        {VARIANTS.map(variant => (
          <GachaOption 
            key={variant.type}
            sequence={sequence}
            storyId={storyId}
            isDefaultInstruction={isDefaultInstruction}
            length={length}
            requestPrompt={requestPrompt}
            batchId={batchId}
            requestId={requestIds[variant.type]}
            variant={variant}
            isActive={true}
            onSelect={onSelect}
            onGenerateComplete={completed}
          />
        ))}
      </div>
    </div>
  )
}
