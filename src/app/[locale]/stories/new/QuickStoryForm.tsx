'use client'

import { useState } from 'react'
import { useRouter } from '@/i18n/routing'
import { generateMultiStageStory } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getQuickStoryPresets, buildQuickStory } from '@/lib/quick-story-presets'
import { BookOpen, Check, ChevronDown, Compass, Feather, Sparkles, Users } from 'lucide-react'
import { useLocale } from 'next-intl'

export default function QuickStoryForm() {
  const locale = useLocale()
  const { pairings, styles: writingStyles, scenarios: quickScenarios } = getQuickStoryPresets(locale)


  const router = useRouter()
  const [generating, setGenerating] = useState(false)
  const [generatedContent, setGeneratedContent] = useState('')
  const [currentStage, setCurrentStage] = useState<{stage: number, label: string} | null>(null)
  const [errorMsg, setErrorMsg] = useState('')

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setGenerating(true)
    setErrorMsg('')
    setGeneratedContent('')
    
    try {
      const formData = new FormData(e.currentTarget)
      const eventStream = await generateMultiStageStory(formData)
      
      for await (const event of eventStream) {
        if (!event) continue;
        if (event.type === 'stage_change') {
          setCurrentStage({ stage: event.stage, label: event.label })
        } else if (event.type === 'text_delta') {
          setGeneratedContent(prev => prev + event.text)
        } else if (event.type === 'finish') {
          setCurrentStage(null)
          router.push(`/stories/${event.storyId}`)
        } else if (event.type === 'error') {
          setErrorMsg(event.message)
          setGenerating(false)
        }
      }
    } catch (err) {
      setErrorMsg('生成失败，请重试')
      setGenerating(false)
    }
  }

  const [pairingId, setPairingId] = useState<string>(pairings[0].id)
  const [styleId, setStyleId] = useState<string>(writingStyles[0].id)
  const [scenarioId, setScenarioId] = useState<string>(quickScenarios[0].id)
  const [customTitle, setCustomTitle] = useState('')
  const [notes, setNotes] = useState('')

  const story = buildQuickStory(pairingId, styleId, scenarioId, locale)!
  const currentStyle = writingStyles.find(style => style.id === styleId)
  const currentScenario = quickScenarios.find(scenario => scenario.id === scenarioId)

  return (
    <form onSubmit={onSubmit} className="space-y-10">
      <input type="hidden" name="creationMode" value="quick" />
      <input type="hidden" name="language" value={locale} />

      {/* ── 步骤 1：选择角色羁绊 ───────────────────────────── */}
      <section className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-6 sm:p-8 shadow-xs">
        <div className="flex items-center gap-2.5 border-b border-stone-100 pb-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-100 text-amber-900 text-xs font-extrabold">
            01
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-stone-900 flex items-center gap-2">
              <Users className="h-4 w-4 text-amber-700" /> 选择主角羁绊与管教关系
            </h2>
            <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
              鲜明立体的两性/同性羁绊组合。左侧角色掌握主导权与规矩，右侧在骄傲与隐忍间受教。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2">
          {pairings.map(pairing => {
            const isSelected = pairingId === pairing.id
            return (
              <label
                key={pairing.id}
                className={`relative flex flex-col justify-between cursor-pointer rounded-xl border-2 p-4 sm:p-5 transition-all ${
                  isSelected
                    ? 'border-amber-600 bg-amber-50/50 shadow-xs ring-2 ring-amber-600/10'
                    : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/50'
                }`}
              >
                <input
                  className="sr-only"
                  type="radio"
                  name="pairingId"
                  value={pairing.id}
                  checked={isSelected}
                  onChange={() => setPairingId(pairing.id)}
                />

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-base sm:text-lg font-bold text-stone-900">
                      {pairing.names}
                    </span>
                    <span
                      className={`text-xs font-semibold px-2.5 py-0.5 rounded-full flex items-center gap-1 ${
                        isSelected
                          ? 'bg-amber-600 text-white'
                          : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                      {pairing.id} · {pairing.label.split('·')[0].trim()}
                    </span>
                  </div>

                  <p className="text-xs sm:text-sm text-stone-600 leading-relaxed line-clamp-2">
                    {pairing.first}
                  </p>
                  <p className="text-xs sm:text-sm text-stone-500 leading-relaxed line-clamp-2">
                    {pairing.second}
                  </p>
                </div>
              </label>
            )
          })}
        </div>
      </section>

      {/* ── 步骤 2：选择写作风格 ───────────────────────────── */}
      <section className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-6 sm:p-8 shadow-xs">
        <div className="flex items-center gap-2.5 border-b border-stone-100 pb-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-100 text-amber-900 text-xs font-extrabold">
            02
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-stone-900 flex items-center gap-2">
              <Feather className="h-4 w-4 text-amber-700" /> 选择 SP 叙事文风（心理拉扯 / 威严训诫）
            </h2>
            <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
              决定第一章受罚者的心理羞耻感、动作凌厉程度、规矩威慑力与惩后安抚节奏。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-2">
          {writingStyles.map(style => {
            const isSelected = styleId === style.id
            return (
              <label
                key={style.id}
                className={`relative flex flex-col justify-between cursor-pointer rounded-xl border-2 p-4 sm:p-5 transition-all ${
                  isSelected
                    ? 'border-amber-600 bg-amber-50/50 shadow-xs ring-2 ring-amber-600/10'
                    : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/50'
                }`}
              >
                <input
                  className="sr-only"
                  type="radio"
                  name="styleId"
                  value={style.id}
                  checked={isSelected}
                  onChange={() => setStyleId(style.id)}
                />

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-stone-900">
                      {style.label}
                    </span>
                    {isSelected && (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-600 text-white">
                        <Check className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-stone-500 line-clamp-2">
                    {style.prompt}
                  </p>
                </div>
              </label>
            )
          })}
        </div>
      </section>

      {/* ── 步骤 3：选择开篇场景 ───────────────────────────── */}
      <section className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-6 sm:p-8 shadow-xs">
        <div className="flex items-center gap-2.5 border-b border-stone-100 pb-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-100 text-amber-900 text-xs font-extrabold">
            03
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-stone-900 flex items-center gap-2">
              <Compass className="h-4 w-4 text-amber-700" /> 选择第一章起始冲突情境
            </h2>
            <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
              从一个具体的违规、犯错或对质切入，迅速营造空气凝固的立规与惩诫张力。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-2">
          {quickScenarios.map(scenario => {
            const isSelected = scenarioId === scenario.id
            return (
              <label
                key={scenario.id}
                className={`relative flex flex-col justify-between cursor-pointer rounded-xl border-2 p-4 sm:p-5 transition-all ${
                  isSelected
                    ? 'border-amber-600 bg-amber-50/50 shadow-xs ring-2 ring-amber-600/10'
                    : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/50'
                }`}
              >
                <input
                  className="sr-only"
                  type="radio"
                  name="scenarioId"
                  value={scenario.id}
                  checked={isSelected}
                  onChange={() => setScenarioId(scenario.id)}
                />

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-stone-100 text-stone-700">
                      {scenario.label}
                    </span>
                    {isSelected && <Check className="h-4 w-4 text-amber-600 font-bold" />}
                  </div>
                  <h3 className="text-base font-bold text-stone-900">
                    《{scenario.title}》
                  </h3>
                  <p className="text-xs sm:text-sm text-stone-600 leading-relaxed">
                    {scenario.hook}
                  </p>
                </div>
              </label>
            )
          })}
        </div>
      </section>

      {/* ── 步骤 4：新书定妆与开篇引文预览 ───────────────── */}
      <section className="relative overflow-hidden rounded-2xl border border-stone-200/90 bg-[#fffdf9] p-6 sm:p-8 shadow-sm space-y-5">
        <div className="absolute left-0 top-0 bottom-0 w-2 bg-gradient-to-b from-amber-600 via-stone-800 to-amber-900" />

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/70 pb-4 pl-1">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-amber-700" />
            <span className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
              即将立项的新作定妆照
            </span>
          </div>
          <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2.5 py-0.5 rounded-full">
            已就绪 · 点击即可生成
          </span>
        </div>

        <div className="space-y-4 pl-1">
          <div>
            <h3 className="text-2xl sm:text-3xl font-extrabold text-stone-900 tracking-tight font-serif">
              《{customTitle.trim() || story.title}》
            </h3>
            <div className="flex flex-wrap items-center gap-2 pt-2 text-xs font-medium">
              <span className="bg-amber-100/70 text-amber-900 px-2.5 py-1 rounded-md">
                主角：{story.names}
              </span>
              <span className="bg-stone-100 text-stone-700 px-2.5 py-1 rounded-md">
                风格：{currentStyle?.label}
              </span>
              <span className="bg-stone-100 text-stone-700 px-2.5 py-1 rounded-md">
                场景：{currentScenario?.label}
              </span>
            </div>
          </div>

          {/* 开篇引文卡片 */}
          <div className="rounded-xl border-l-4 border-amber-600 bg-amber-50/40 p-4 sm:p-5 space-y-2">
            <p className="text-xs font-semibold text-amber-900/80 tracking-wide uppercase">
              第一章开篇悬念
            </p>
            <p className="text-sm sm:text-base font-serif text-stone-800 leading-relaxed italic">
              “{story.opening}”
            </p>
          </div>

          <details className="text-xs sm:text-sm text-stone-500 group">
            <summary className="cursor-pointer font-medium text-stone-700 hover:text-stone-950 inline-flex items-center gap-1 py-1">
              <span>展开查看完整人物设定与世界观背景</span>
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-3 rounded-xl border border-stone-200/70 bg-white p-4 font-mono text-xs text-stone-700 whitespace-pre-wrap leading-relaxed">
              {story.background}
            </div>
          </details>
        </div>
      </section>

      {/* ── 步骤 5：微调偏好（可选手风琴）───────────────────── */}
      <details className="rounded-2xl border border-stone-200/90 bg-white p-5 sm:p-6 shadow-xs group">
        <summary className="cursor-pointer text-sm sm:text-base font-bold text-stone-800 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-600" />
            想要自定义书名或微调剧情偏好？（可选）
          </span>
          <ChevronDown className="h-4 w-4 text-stone-400 transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-5 space-y-4 pt-4 border-t border-stone-100">
          <div className="space-y-1.5">
            <Label htmlFor="quick-title" className="text-xs font-medium text-stone-700">自定义小说标题</Label>
            <Input
              id="quick-title"
              name="title"
              value={customTitle}
              onChange={event => setCustomTitle(event.target.value)}
              placeholder={story.title}
              className="h-10 text-sm bg-stone-50/50"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="quick-notes" className="text-xs font-medium text-stone-700">对第一章的特殊偏好（可选）</Label>
            <Textarea
              id="quick-notes"
              name="notes"
              value={notes}
              onChange={event => setNotes(event.target.value)}
              placeholder="例如：多写眼神和微表情对话；把地点换在冬夜的成都……"
              rows={3}
              className="text-sm bg-stone-50/50 leading-relaxed resize-none"
            />
          </div>
        </div>
      </details>

      {/* 错误提示与开始创作按钮 */}
      {errorMsg && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-700 font-medium">
          {errorMsg}
        </div>
      )}


      {generating && (
        <section className="space-y-4 rounded-2xl border border-amber-200/90 bg-amber-50/30 p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col space-y-2">
            <h3 className="text-lg font-bold text-amber-900 flex items-center gap-2">
              <span className="animate-spin text-amber-600">🌀</span>
              {currentStage ? currentStage.label : '准备生成中...'}
            </h3>
            {currentStage && (
              <div className="w-full bg-amber-200/50 rounded-full h-2 mt-2 overflow-hidden">
                <div 
                  className="bg-amber-600 h-2 rounded-full transition-all duration-500" 
                  style={{ width: `${(currentStage.stage / 3) * 100}%` }}
                ></div>
              </div>
            )}
            <div className="mt-4 prose prose-sm max-w-none text-stone-700 whitespace-pre-wrap h-64 overflow-y-auto border border-amber-200 rounded-xl p-4 bg-white shadow-inner">
              {generatedContent || 'AI 正在提笔...'}
            </div>
          </div>
        </section>
      )}

      {!generating && (

      <div className="space-y-2 pt-2">
        <CreateStorySubmit />
        <p className="text-xs text-stone-400 text-center">
          无需准备大纲，生成后正文自动进入个人书库，每一章均可自由掌控后续走向。
        </p>
      </div>
      )}
    </form>
  )
}
