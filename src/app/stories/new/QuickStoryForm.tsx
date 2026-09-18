'use client'

import { useState } from 'react'
import { useFormState } from 'react-dom'
import { createStory } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { buildQuickStory, pairings, quickScenarios, writingStyles } from '@/lib/quick-story-presets'

export default function QuickStoryForm() {
  const [state, formAction] = useFormState(createStory, { error: '' })
  const [pairingId, setPairingId] = useState<string>('F/M')
  const [styleId, setStyleId] = useState<string>('restrained')
  const [scenarioId, setScenarioId] = useState<string>('workplace')
  const [customTitle, setCustomTitle] = useState('')
  const [notes, setNotes] = useState('')
  const story = buildQuickStory(pairingId, styleId, scenarioId)!
  const choiceClass = (selected: boolean) => `block h-full cursor-pointer rounded-xl border p-3 transition-colors ${selected ? 'border-amber-500 bg-amber-50' : 'border-stone-200 hover:bg-stone-50'} focus-within:ring-2 focus-within:ring-amber-600`

  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="creationMode" value="quick" />
      <fieldset className="space-y-3">
        <legend className="font-medium">1. 选择角色组合</legend>
        <p className="text-xs text-stone-500">F 表示女性，M 表示男性；前者是关系中更主动的一方。预设人物均为成年人。</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {pairings.map(pairing => (
            <label key={pairing.id} className={choiceClass(pairingId === pairing.id)}>
              <input className="sr-only" type="radio" name="pairingId" value={pairing.id} checked={pairingId === pairing.id} onChange={() => setPairingId(pairing.id)} />
              <span className="block text-lg font-semibold">{pairing.id}</span>
              <span className="mt-1 block text-xs text-stone-500">{pairing.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="font-medium">2. 想看什么风格？</legend>
        <div className="grid grid-cols-2 gap-3">
          {writingStyles.map(style => (
            <label key={style.id} className={choiceClass(styleId === style.id)}>
              <input className="sr-only" type="radio" name="styleId" value={style.id} checked={styleId === style.id} onChange={() => setStyleId(style.id)} />
              <span className="block text-sm font-medium">{style.label}</span>
              <span className="mt-1 block text-xs text-stone-500">{style.description}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="font-medium">3. 从哪里开始？</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {quickScenarios.map(scenario => (
            <label key={scenario.id} className={choiceClass(scenarioId === scenario.id)}>
              <input className="sr-only" type="radio" name="scenarioId" value={scenario.id} checked={scenarioId === scenario.id} onChange={() => setScenarioId(scenario.id)} />
              <span className="block text-sm font-medium">{scenario.label}</span>
              <span className="mt-1 block text-xs leading-relaxed text-stone-500">{scenario.hook}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <section aria-label="故事预览" className="rounded-xl bg-stone-50 p-5 space-y-3">
        <p className="text-xs text-stone-500">已为你准备好</p>
        <h2 className="text-xl font-semibold">《{customTitle.trim() || story.title}》</h2>
        <p className="text-sm font-medium">{story.names} · {writingStyles.find(style => style.id === styleId)?.label}</p>
        <p className="text-sm leading-relaxed text-stone-600">{story.opening}</p>
        <details className="text-sm text-stone-600">
          <summary className="cursor-pointer">看看人物和完整设定</summary>
          <p className="mt-3 whitespace-pre-wrap leading-relaxed">{story.background}</p>
        </details>
      </section>

      <details className="rounded-xl border border-stone-200 p-4">
        <summary className="cursor-pointer text-sm font-medium">还想微调一下？（可选）</summary>
        <div className="mt-4 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="quick-title">自定义标题</Label>
            <Input id="quick-title" name="title" value={customTitle} onChange={event => setCustomTitle(event.target.value)} placeholder={story.title} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="quick-notes">补充偏好</Label>
            <Textarea id="quick-notes" name="notes" value={notes} onChange={event => setNotes(event.target.value)} placeholder="例如：多写对话，节奏慢一点；把地点换成成都。" rows={3} />
          </div>
        </div>
      </details>
      <p className="text-xs text-stone-500">不用写大纲，也不用准备角色卡。直接开始，之后每章都可以调整走向。</p>
      {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      <CreateStorySubmit />
    </form>
  )
}
