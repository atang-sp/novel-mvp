'use client'

import { useCompletion } from '@ai-sdk/react'
import { useState, useEffect, useRef, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { saveSegment } from './actions'
import ReactMarkdown from 'react-markdown'
import { BookOpen, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import ProgressStatus from '@/components/ProgressStatus'

type Segment = {
  id: string
  content: string
  sequence: number
}

export default function ReaderClient({
  storyId,
  initialSegments,
  premise,
  initAutoStart,
  initialChapter
}: {
  storyId: string
  initialSegments: Segment[]
  premise: string
  initAutoStart: boolean
  initialChapter?: number
}) {
  const [segments, setSegments] = useState<Segment[]>(initialSegments)
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    (initialSegments.find(segment => segment.sequence === initialChapter)
      || initialSegments[initialSegments.length - 1])?.id || null
  )
  const selectChapter = useCallback((chapter: Segment) => {
    setSelectedId(chapter.id)
    const url = new URL(window.location.href)
    url.searchParams.set('chapter', String(chapter.sequence))
    url.searchParams.delete('init')
    window.history.replaceState(null, '', url)
  }, [])
  const [instruction, setInstruction] = useState('')
  const [isGenerating, setIsGenerating] = useState(initAutoStart && initialSegments.length === 0)
  const [justSaved, setJustSaved] = useState(false)

  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [pendingSegment, setPendingSegment] = useState<{ content: string; prompt: string; sequence: number } | null>(null)
  const autoStarted = useRef(false)
  const generating = useRef(false)

  const { completion, complete, isLoading, setCompletion, error } = useCompletion({
    id: storyId,
    api: '/api/generate',
    streamProtocol: 'data',
    body: { storyId },
  })

  const persistSegment = useCallback(async (pending: { content: string; prompt: string; sequence: number }) => {
    setIsSaving(true)
    setSaveError('')
    try {
      const saved = await saveSegment(storyId, pending.content, pending.prompt, pending.sequence)
      setSegments(prev => [...prev, saved])
      selectChapter(saved)
      setPendingSegment(null)
      setCompletion('')
      setInstruction('')
      setJustSaved(true)
    } catch {
      setSaveError('保存失败。正文已保留在此页面，请重试保存。')
    } finally {
      setIsSaving(false)
    }
  }, [storyId, setCompletion, selectChapter])

  const handleGenerate = useCallback(async (customInstruction?: string) => {
    if (generating.current || isSaving || pendingSegment) return
    generating.current = true
    setIsGenerating(true)
    setJustSaved(false)
    setSaveError('')
    setSelectedId(null)
    const nextSequence = segments.length ? Math.max(...segments.map(s => s.sequence)) + 1 : 1
    const fullContext = `
[设定与背景]
${premise}

[前文回顾]
${segments.slice(-3).map(s => `第 ${s.sequence} 章\n${s.content}`).join('\n\n')}

[作者指令/要求]
${customInstruction || instruction || '继续按当前节奏往下写，刻画细节。'}

[章节要求]
本次只创作第 ${nextSequence} 章，承接最新一章的发展，不要重写前面的章节。
围绕一个主要情节展开，形成清晰的起承转合，结尾自然收束或留下悬念。
不要在本次输出中另起下一章。只输出本章正文，不要输出章节编号、标题、自我介绍或总结。
`
    try {
      const result = await complete(fullContext)
      if (result?.trim()) {
        const pending = {
          content: result,
          prompt: fullContext,
          sequence: nextSequence,
        }
        setPendingSegment(pending)
        await persistSegment(pending)
      } else {
        setSelectedId(segments[segments.length - 1]?.id || null)
        if (result !== undefined && result !== null) setSaveError('AI 未返回正文，请重试生成。')
      }
    } finally {
      generating.current = false
      setIsGenerating(false)
    }
  }, [complete, instruction, isSaving, pendingSegment, persistSegment, premise, segments])

  useEffect(() => {
    if (initAutoStart && segments.length === 0 && !autoStarted.current) {
      autoStarted.current = true
      void handleGenerate('请根据以下设定，开始小说的第一章。详细描写人物的出场和心理状态。')
    }
  }, [initAutoStart, segments.length, handleGenerate])

  const busy = isGenerating || isLoading || isSaving
  const nextSequence = segments.length ? Math.max(...segments.map(s => s.sequence)) + 1 : 1
  const selectedIndex = segments.findIndex(segment => segment.id === selectedId)
  const selectedChapter = segments[selectedIndex]
  const hasDraft = busy || !!completion || !!pendingSegment
  const statusLabel = isSaving ? '正在保存本章…' : completion ? '正在创作本章…' : '正在等待 AI 生成…'

  return (
    <div className="space-y-8 pb-32">
      {busy && (
        <ProgressStatus
          key={isSaving ? 'saving' : 'generating'}
          label={statusLabel}
          hint={isSaving
            ? '生成已完成，正在保存。保存完成前请不要关闭或刷新页面。'
            : completion
              ? '正文正在逐步显示，生成完成后会自动保存。'
              : 'AI 正在准备正文，首段内容可能需要一些时间，收到后会立即显示。'}
        />
      )}
      {!busy && justSaved && <p role="status" className="text-sm text-green-700">正文已保存，可以继续创作。</p>}
      {(segments.length > 0 || hasDraft) && (
        <section className="rounded-xl border border-stone-200 bg-white p-4 space-y-3" aria-label="章节目录">
          <div className="flex items-center justify-between gap-4">
            <label htmlFor="chapter-select" className="flex items-center gap-2 text-sm font-medium">
              <BookOpen aria-hidden="true" className="h-4 w-4" /> 章节目录
            </label>
            <span className="text-xs text-stone-500">已保存 {segments.length} 章</span>
          </div>
          <select
            id="chapter-select"
            value={selectedChapter?.id || ''}
            disabled={busy}
            onChange={event => {
              const chapter = segments.find(segment => segment.id === event.target.value)
              if (chapter) selectChapter(chapter)
              else setSelectedId(null)
            }}
            className="w-full rounded-lg border border-stone-200 bg-white p-2 text-sm disabled:opacity-60"
          >
            {segments.map(segment => <option key={segment.id} value={segment.id}>第 {segment.sequence} 章</option>)}
            {hasDraft && <option value="">第 {nextSequence} 章 · {busy ? '创作中' : '未保存'}</option>}
          </select>
          <p className="text-xs text-stone-500">每次创作新增一章，始终承接最新章节。</p>
        </section>
      )}

      {(selectedChapter || hasDraft) && (
        <article key={selectedChapter?.id || 'draft'} className="chapter-enter rounded-xl bg-white px-5 py-8 shadow-sm sm:px-10">
          <h2 className="mb-8 text-center text-xl font-semibold">第 {selectedChapter?.sequence || nextSequence} 章</h2>
          <div className="prose prose-stone max-w-none prose-p:leading-loose prose-p:indent-8 prose-p:text-lg">
            <ReactMarkdown>{selectedChapter?.content || completion}</ReactMarkdown>
          </div>
          {!selectedChapter && busy && !completion && (
            <div className="space-y-4" aria-hidden="true">
              {[100, 92, 97, 78].map(width => <div key={width} className="writing-skeleton h-3 rounded" style={{ width: `${width}%` }} />)}
            </div>
          )}
        </article>
      )}

      {selectedChapter && (
        <nav aria-label="章节翻页" className="flex items-center justify-between">
          <Button variant="outline" disabled={busy || selectedIndex <= 0} onClick={() => selectChapter(segments[selectedIndex - 1])}>
            <ChevronLeft aria-hidden="true" className="h-4 w-4" /> 上一章
          </Button>
          <span className="text-sm text-stone-500">{selectedIndex + 1} / {segments.length}</span>
          <Button variant="outline" disabled={busy || selectedIndex >= segments.length - 1} onClick={() => selectChapter(segments[selectedIndex + 1])}>
            下一章 <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Button>
        </nav>
      )}

      {segments.length === 0 && !busy && !completion && !error && !saveError && (
        <div className="text-center py-20 text-stone-500">
          还没有内容，在下方输入要求开始生成吧。
        </div>
      )}

      {(error || saveError) && (
        <div role="alert" className="text-red-600 space-y-2">
          <p>{saveError || error?.message}</p>
          {pendingSegment && (
            <Button disabled={busy} onClick={() => void persistSegment(pendingSegment)}>重试保存</Button>
          )}
        </div>
      )}

      {/* Control Panel */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-stone-200 p-4 shadow-[0_-10px_40px_-15px_rgba(0,0,0,0.1)]">
        <div className="max-w-4xl mx-auto flex gap-4 items-end">
          <div className="flex-1 space-y-2">
            <label htmlFor="chapter-instruction" className="text-xs text-stone-500 font-medium">下一章的走向（可选）</label>
            <Textarea
              id="chapter-instruction"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="例如：接下来描写一次激烈的争吵，重点刻画女主的委屈心理..."
              className="resize-none"
              rows={2}
              disabled={busy || !!pendingSegment}
            />
          </div>
          <Button
            onClick={() => handleGenerate()}
            disabled={busy || !!pendingSegment}
            className="mb-1 w-32"
          >
            {busy && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
            {isSaving ? '保存中…' : busy ? '生成中…' : `创作第 ${nextSequence} 章`}
          </Button>
        </div>
      </div>
    </div>
  )
}
