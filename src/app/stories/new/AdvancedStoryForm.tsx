'use client'

import { useState } from 'react'
import { useFormState } from 'react-dom'
import { Check, Sparkles, Users, BookOpen, AlertCircle, Plus } from 'lucide-react'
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

  const containsPreset = (content: string) =>
    characterCards.replace(/\r\n/g, '\n').includes(content.replace(/\r\n/g, '\n'))

  const selectStarter = (id: string) => {
    if (starterId === id) {
      setStarterId('')
      return
    }
    const starter = storyStarters.find(item => item.id === id)
    if (!starter) return
    setStarterId(id)
    setTitle(current => current || starter.title)
    setBackground(current => current || starter.background)
    setOpening(starter.opening)
  }

  return (
    <form action={formAction} className="space-y-10">
      <input type="hidden" name="creationMode" value="advanced" />
      <input type="hidden" name="starterId" value={starterId} />

      {/* Step 1: Starter Inspirations */}
      <section className="space-y-4" aria-labelledby="starter-heading">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
            01
          </span>
          <h2 id="starter-heading" className="text-base font-semibold text-stone-900 tracking-tight flex items-center gap-2">
            <Sparkles aria-hidden="true" className="h-4 w-4 text-amber-600" />
            选择开场灵感（可选）
          </h2>
        </div>
        <p className="text-xs sm:text-sm text-stone-500 pl-8">
          点击快速载入精选的开场构想与情境；也可以跳过此步，直接在下方编写你的故事。
        </p>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 pl-0 sm:pl-8">
          {storyStarters.map(starter => {
            const isSelected = starterId === starter.id
            return (
              <button
                key={starter.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => selectStarter(starter.id)}
                className={`relative rounded-xl border p-4 text-left transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 flex flex-col justify-between ${
                  isSelected
                    ? 'border-amber-500 bg-amber-50/70 shadow-sm ring-1 ring-amber-400/30'
                    : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/70'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-stone-100 text-stone-600">
                      {starter.genre}
                    </span>
                    {isSelected && (
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-600 text-white">
                        <Check aria-hidden="true" className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-semibold text-stone-900 mb-1.5 leading-snug">
                    {starter.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-stone-600 line-clamp-2 leading-relaxed">
                    {starter.hook}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
        <p className="text-xs text-stone-400 pl-0 sm:pl-8">
          💡 点击选中模板会自动填入下方的开场剧情与背景，已自拟的标题和角色卡会被妥善保留。
        </p>
      </section>

      {/* Step 2: Character Dossiers */}
      <section className="space-y-4" aria-labelledby="characters-heading">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
            02
          </span>
          <h2 id="characters-heading" className="text-base font-semibold text-stone-900 tracking-tight flex items-center gap-2">
            <Users aria-hidden="true" className="h-4 w-4 text-amber-600" />
            角色设定卡（可选参考）
          </h2>
        </div>
        <p className="text-xs sm:text-sm text-stone-500 pl-8">
          包含角色身份、说话习惯、心理软肋与故事走向；可一键导入范例，或直接在输入框粘贴自拟设定。
        </p>

        <div className="grid gap-4 sm:grid-cols-2 pl-0 sm:pl-8">
          {characterPresets.map(preset => {
            const added = containsPreset(preset.content)
            return (
              <div
                key={preset.id}
                className="rounded-xl border border-stone-200/90 bg-white p-4 sm:p-5 flex flex-col justify-between space-y-3.5 shadow-sm"
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <h3 className="font-semibold text-stone-900 text-base">《{preset.title}》</h3>
                    <span className="text-xs bg-stone-100 text-stone-600 px-2 py-0.5 rounded-full font-medium">
                      人物总表范式
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-stone-600 leading-relaxed">
                    {preset.summary}
                  </p>

                  <details className="mt-3 group">
                    <summary className="cursor-pointer text-xs font-medium text-amber-800 hover:text-amber-900 select-none flex items-center gap-1">
                      <span>查看人物卡原文范本</span>
                    </summary>
                    <div className="mt-2.5 max-h-56 overflow-auto rounded-lg bg-[#fbf9f4] border border-stone-200 p-3 text-xs text-stone-700 whitespace-pre-wrap break-words leading-relaxed font-mono">
                      {preset.content}
                    </div>
                  </details>
                </div>

                <button
                  type="button"
                  disabled={added}
                  onClick={() =>
                    setCharacterCards(current =>
                      `${current}${current ? '\n\n' : ''}《${preset.title}》\n${preset.content}`
                    )
                  }
                  className={`w-full py-2.5 px-3 rounded-lg text-xs sm:text-sm font-medium transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    added
                      ? 'bg-stone-100 text-stone-400 border border-stone-200 cursor-default'
                      : 'bg-stone-50 hover:bg-stone-100 text-stone-800 border border-stone-200/90 shadow-2xs'
                  }`}
                >
                  {added ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      已导入角色卡
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5 text-stone-600" />
                      导入此角色卡到下方
                    </>
                  )}
                </button>
              </div>
            )
          })}
        </div>

        <div className="pl-0 sm:pl-8 space-y-2 pt-2">
          <Label htmlFor="characterCards" className="text-xs sm:text-sm font-medium text-stone-800">
            角色卡设定内容（随书长久记忆）
          </Label>
          <Textarea
            id="characterCards"
            name="characterCards"
            value={characterCards}
            onChange={event => setCharacterCards(event.target.value)}
            rows={7}
            className="rounded-xl border-stone-200 bg-white p-3.5 text-xs sm:text-sm leading-relaxed focus:border-amber-500 font-mono shadow-2xs"
            placeholder="把已有的人物设定直接粘贴在这里，可包含多位角色的姓名、性格、身份、心理软肋与说话习惯…"
          />
          <p className="text-xs text-stone-400 leading-relaxed">
            💡 原文会随小说保存，AI 模型在构思后续每一章节的剧情与对话时都会深度参考这些人物约束。
          </p>
        </div>
      </section>

      {/* Step 3: Story Details */}
      <section className="space-y-5" aria-labelledby="details-heading">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
            03
          </span>
          <h2 id="details-heading" className="text-base font-semibold text-stone-900 tracking-tight flex items-center gap-2">
            <BookOpen aria-hidden="true" className="h-4 w-4 text-amber-600" />
            确认故事细节
          </h2>
        </div>

        <div className="pl-0 sm:pl-8 space-y-5">
          <div className="space-y-2">
            <Label htmlFor="title" className="text-xs sm:text-sm font-medium text-stone-800">
              小说书名 <span className="text-amber-600">*</span>
            </Label>
            <Input
              id="title"
              name="title"
              value={title}
              onChange={event => setTitle(event.target.value)}
              placeholder="例如：《办公室的门缝》、《深秋重逢》…"
              className="h-12 px-4 rounded-xl border-stone-200 bg-white text-sm sm:text-base focus:border-amber-500 shadow-2xs"
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="opening" className="text-xs sm:text-sm font-medium text-stone-800">
              第一章开场情境 (Opening Scene) <span className="text-amber-600">*</span>
            </Label>
            <Textarea
              id="opening"
              name="opening"
              value={opening}
              onChange={event => setOpening(event.target.value)}
              rows={5}
              placeholder="故事从哪个具体的场景或冲突开始？可以使用上方的模板，也可以写下你的构想…"
              className="p-3.5 rounded-xl border-stone-200 bg-white text-xs sm:text-sm leading-relaxed focus:border-amber-500 shadow-2xs"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="premise" className="text-xs sm:text-sm font-medium text-stone-800">
              故事背景与偏好要求 (Background & Directives)
            </Label>
            <Textarea
              id="premise"
              name="premise"
              value={background}
              onChange={event => setBackground(event.target.value)}
              rows={4}
              placeholder="补充世界观背景、核心冲突或喜好的行文节奏；已有角色卡或详细开场时也可留空…"
              className="p-3.5 rounded-xl border-stone-200 bg-white text-xs sm:text-sm leading-relaxed focus:border-amber-500 shadow-2xs"
            />
          </div>
        </div>
      </section>

      {state.error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-700 flex items-center gap-2.5"
        >
          <AlertCircle className="h-5 w-5 text-red-500 shrink-0" />
          <span>{state.error}</span>
        </div>
      )}

      <div className="pl-0 sm:pl-8">
        <CreateStorySubmit />
      </div>
    </form>
  )
}

