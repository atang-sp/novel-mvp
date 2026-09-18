'use client'

import { useState } from 'react'
import { useFormState } from 'react-dom'
import { Check, Sparkles } from 'lucide-react'
import { createStory } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { storyStarters } from '@/lib/story-starters'
import characterPresets from '@/lib/character-presets.json'

export default function AdvancedStoryForm() {
  const [state, formAction] = useFormState(createStory, { error: '' })
  const [starterId, setStarterId] = useState('')
  const [title, setTitle] = useState('')
  const [background, setBackground] = useState('')
  const [characterCards, setCharacterCards] = useState('')
  const [opening, setOpening] = useState('')
  const containsPreset = (content: string) => characterCards.replace(/\r\n/g, '\n').includes(content.replace(/\r\n/g, '\n'))

  const selectStarter = (id: string) => {
    const starter = storyStarters.find(item => item.id === id)
    if (!starter) return
    setStarterId(id)
    setTitle(current => current || starter.title)
    setBackground(current => current || starter.background)
    setOpening(starter.opening)
  }

  return (
    <form action={formAction} className="space-y-8">
      <input type="hidden" name="creationMode" value="advanced" />
      <input type="hidden" name="starterId" value={starterId} />
      <section className="space-y-3" aria-labelledby="starter-heading">
        <h2 id="starter-heading" className="flex items-center gap-2 font-medium"><Sparkles aria-hidden="true" className="h-4 w-4 text-amber-600" /> 1. 选一个故事开场</h2>
        <p className="text-sm text-stone-500">通用灵感模板，选中后即可开始创作；也可以跳过，写自己的故事。</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {storyStarters.map(starter => (
            <button key={starter.id} type="button" aria-pressed={starterId === starter.id} onClick={() => selectStarter(starter.id)}
              className={`rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 ${starterId === starter.id ? 'border-amber-500 bg-amber-50' : 'border-stone-200 bg-white hover:bg-stone-50'}`}>
              <span className="text-xs text-stone-500">{starter.genre}</span>
              <span className="mt-1 flex items-center justify-between font-medium">{starter.title}{starterId === starter.id && <Check aria-hidden="true" className="h-4 w-4 text-amber-700" />}</span>
              <span className="mt-2 block text-sm text-stone-600">{starter.hook}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-stone-500">切换模板会替换下方的开场剧情，已填写的标题、背景和角色卡会保留。</p>
      </section>

      <section className="space-y-3" aria-labelledby="characters-heading">
        <h2 id="characters-heading" className="font-medium">2. 参考角色卡，定制你的人物</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {characterPresets.map(preset => (
            <div key={preset.id} className="rounded-xl border border-stone-200 p-4 space-y-2">
              <h3 className="font-medium">《{preset.title}》</h3>
              <p className="text-sm text-stone-600">{preset.summary}</p>
              <details className="text-xs text-stone-500">
                <summary className="cursor-pointer">查看角色卡原文</summary>
                <p className="mt-2">来源：{preset.source} · 人物设定</p>
                <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words font-sans leading-relaxed">{preset.content}</pre>
              </details>
              <button type="button" disabled={containsPreset(preset.content)}
                onClick={() => setCharacterCards(current => `${current}${current ? '\n\n' : ''}《${preset.title}》\n${preset.content}`)}
                className="rounded-lg border border-stone-200 px-3 py-2 text-sm hover:bg-stone-50 disabled:opacity-50">
                {containsPreset(preset.content) ? '已加入' : '加入角色卡'}
              </button>
            </div>
          ))}
        </div>
        <Label htmlFor="characterCards">角色卡原文</Label>
        <Textarea id="characterCards" name="characterCards" value={characterCards} onChange={event => setCharacterCards(event.target.value)} rows={7}
          placeholder="把已有的人物设定直接粘贴在这里，可包含多位角色的姓名、性格、关系、经历和说话习惯。" />
        <p className="text-xs text-stone-500">这些是完整人物设定的进阶示例，可借鉴写法，也可粘贴你自己的角色卡。原文随小说保存，每章都会参考。</p>
      </section>

      <section className="space-y-4" aria-labelledby="details-heading">
        <h2 id="details-heading" className="font-medium">3. 确认一下，就能开始</h2>
        <div className="space-y-2">
          <Label htmlFor="title">小说标题</Label>
          <Input id="title" name="title" value={title} onChange={event => setTitle(event.target.value)} placeholder="给你的故事取个名字" required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="opening">第一章开场</Label>
          <Textarea id="opening" name="opening" value={opening} onChange={event => setOpening(event.target.value)} rows={5} placeholder="故事从哪个场景开始？可以使用上面的模板，也可以自己写。" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="premise">背景与补充要求</Label>
          <Textarea id="premise" name="premise" value={background} onChange={event => setBackground(event.target.value)} rows={4} placeholder="补充背景、人物关系或喜欢的文风；已有角色卡或开场时可留空。" />
        </div>
      </section>
      {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      <CreateStorySubmit />
    </form>
  )
}
