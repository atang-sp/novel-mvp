'use client'

import { useState } from 'react'
import { useRouter } from '@/i18n/routing'
import { createStoryForGeneration } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { getCharacterPresets, getElementPresets } from '@/lib/presets'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Check, ChevronRight, User, BookOpen, AlertCircle } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'

export default function AdvancedStoryForm() {
  const locale = useLocale()
  const t = useTranslations('AdvancedStoryForm')
  const characterPresets = getCharacterPresets(locale)
  const elementPresets = getElementPresets(locale)


  const router = useRouter()
  const [generating, setGenerating] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setGenerating(true)
    setErrorMsg('')
    try {
      const formData = new FormData(e.currentTarget)
      const result = await createStoryForGeneration(formData)
      if ('error' in result) throw new Error(result.error)
      router.push(`/stories/${result.id}?init=multi`)
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : t('createError'))
      setGenerating(false)
    }
  }

  const [characterId, setCharacterId] = useState<string>(characterPresets[0].id)
  const [elementIds, setElementIds] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const [background, setBackground] = useState('')
  const [customCharacter, setCustomCharacter] = useState<string | null>(null)
  
  const selectedCharacter = characterPresets.find(c => c.id === characterId)!
  const selectedElements = elementPresets.filter(e => elementIds.includes(e.id))

  const characterText = customCharacter ?? selectedCharacter.prompt
    const openingText = selectedElements.length > 0 
    ? `[涉及元素]\n- ` + selectedElements.map(e => e.prompt).join('\n- ') + `\n\n请直接根据上述设定与元素，生成开场情节与对话，不需拘泥于特定的开场场景，让剧情自然展开。`
    : ''
  const generatedPremise = `${background}\n\n${characterText}\n\n${openingText}`.trim()
  const displayTitle = title || t('defaultTitle', { character: selectedCharacter.name, opening: '故事' })

  return (
    <form onSubmit={onSubmit} className="space-y-10 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <input type="hidden" name="creationMode" value="advanced" />
      <input type="hidden" name="language" value={locale} />
      
      {/* 隐藏字段提交完整的 premise，由于使用原版 action，我们拆分为两个字段发送 */}
      <input type="hidden" name="characterCards" value={characterText} />
      <input type="hidden" name="opening" value={openingText} />
      <input type="hidden" name="premise" value={background} />
      {/* 如果没有手写标题，就用默认生成的标题 */}
      <input type="hidden" name="title" value={displayTitle} />

      <section className="space-y-5 rounded-2xl border border-stone-200/90 bg-white p-6 sm:p-8 shadow-xs relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-r from-amber-400 via-amber-600 to-amber-900" />
        
        <div>
          <h2 className="text-base sm:text-lg font-bold text-stone-900 flex items-center gap-2">
            <User className="h-4 w-4 text-amber-700" /> {t('stepCharacter')}
          </h2>
          <p className="text-xs sm:text-sm text-stone-500 mt-0.5">
            {t('characterHelp')}
          </p>
        </div>

        {/* 抽卡式横向滑动卡池 */}
        <div className="flex gap-4 overflow-x-auto pb-6 snap-x snap-mandatory py-2 scroll-smooth" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
          {characterPresets.map(char => {
            const isSelected = characterId === char.id
            return (
              <label
                key={char.id}
                className={`snap-center shrink-0 w-[260px] sm:w-[280px] relative flex flex-col justify-between cursor-pointer rounded-2xl border-2 p-5 transition-all duration-300 transform-gpu ${
                  isSelected
                    ? 'border-amber-500 bg-gradient-to-br from-amber-50/50 to-amber-100/30 shadow-lg ring-4 ring-amber-500/10 scale-100 -translate-y-1'
                    : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/50 scale-95 opacity-70'
                }`}
              >
                <input
                  className="sr-only"
                  type="radio"
                  name="characterId"
                  value={char.id}
                  checked={isSelected}
                  onChange={() => { setCharacterId(char.id); setCustomCharacter(null) }}
                />

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className={`flex items-center justify-center h-12 w-12 rounded-xl text-2xl shadow-inner ${isSelected ? 'bg-amber-100' : 'bg-stone-100'}`}>
                      {char.avatar}
                    </div>
                    {isSelected && (
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-600 text-white shadow-sm animate-in zoom-in duration-300">
                        <Check className="h-4 w-4" />
                      </span>
                    )}
                  </div>
                  
                  <div>
                    <h3 className="text-xl font-bold text-stone-900 tracking-tight">{char.name}</h3>
                    <div className="flex flex-wrap gap-1.5 mt-2.5">
                      {char.tags.map(tag => (
                        <span key={tag} className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${isSelected ? 'border-amber-300/50 bg-amber-500/10 text-amber-800' : 'border-stone-200 bg-stone-50 text-stone-500'}`}>
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  <p className="text-xs sm:text-sm text-stone-600 leading-relaxed min-h-[44px]">
                    {char.shortDesc}
                  </p>
                </div>
              </label>
            )
          })}
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-6 sm:p-8 shadow-xs">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-stone-900 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-amber-700" /> {t('elements') || '涉及元素 (可多选)'}
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
          {elementPresets.map(element => {
            const isSelected = elementIds.includes(element.id)
            return (
              <label
                key={element.id}
                className={`relative flex items-center justify-between cursor-pointer rounded-xl border-2 p-4 transition-all ${
                  isSelected
                    ? 'border-amber-600 bg-amber-50/50 shadow-xs ring-2 ring-amber-600/10'
                    : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/50'
                }`}
              >
                <input
                  className="sr-only"
                  type="checkbox"
                  name="elementId"
                  value={element.id}
                  checked={isSelected}
                  onChange={(e) => {
                    if (e.target.checked) setElementIds([...elementIds, element.id])
                    else setElementIds(elementIds.filter(id => id !== element.id))
                  }}
                />
                <span className={`text-sm font-bold ${isSelected ? 'text-amber-900' : 'text-stone-700'}`}>{element.label}</span>
                {isSelected && <Check className="h-4 w-4 text-amber-600" />}
              </label>
            )
          })}
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-6 sm:p-8 shadow-xs">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-stone-900 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-amber-700" /> {t('storyLength') || '篇幅'}
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2">
          <label className="flex items-center space-x-3 p-4 border border-stone-200 rounded-xl cursor-pointer hover:bg-stone-50 has-[:checked]:border-amber-600 has-[:checked]:bg-amber-50/50">
            <input type="radio" name="storyLength" value="long" defaultChecked className="text-amber-600 focus:ring-amber-500 w-4 h-4" />
            <span className="text-sm font-medium text-stone-700">{t('lengthLong') || '长篇小说 (注重世界观和细致铺垫)'}</span>
          </label>
          <label className="flex items-center space-x-3 p-4 border border-stone-200 rounded-xl cursor-pointer hover:bg-stone-50 has-[:checked]:border-amber-600 has-[:checked]:bg-amber-50/50">
            <input type="radio" name="storyLength" value="short" className="text-amber-600 focus:ring-amber-500 w-4 h-4" />
            <span className="text-sm font-medium text-stone-700">{t('lengthShort') || '短篇小说 (精简设定，直奔主题)'}</span>
          </label>
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-stone-200/90 bg-[#fffdf9] p-6 sm:p-8 shadow-sm">
        <div className="space-y-2">
          <Label htmlFor="story-background">{t('background')}</Label>
          <Textarea id="story-background" value={background} onChange={event => setBackground(event.target.value)} maxLength={20000} placeholder={t('backgroundPlaceholder')} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="character-cards">{t('characterCard')}</Label>
          <Textarea id="character-cards" value={characterText} onChange={event => setCustomCharacter(event.target.value)} maxLength={12000} rows={5} />
        </div>
        
        <div className="space-y-2">
          <Label htmlFor="advanced-title" className="text-sm font-bold text-stone-900">{t('title')}</Label>
          <Input
            id="advanced-title"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder={t('titlePlaceholder', { character: selectedCharacter.name, opening: '故事' })}
            className="h-12 text-sm sm:text-base bg-white font-medium shadow-2xs"
          />
        </div>

        <details className="text-xs sm:text-sm text-stone-500 group pt-4">
          <summary className="cursor-pointer font-medium text-stone-700 hover:text-stone-950 inline-flex items-center gap-1 py-1">
            <span>{t('showPrompt')}</span>
            <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
          </summary>
          <div className="mt-3 rounded-xl border border-stone-200/70 bg-white p-4 font-mono text-xs text-stone-700 whitespace-pre-wrap leading-relaxed shadow-inner">
            {generatedPremise}
          </div>
        </details>
      </section>

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-700 flex items-center gap-2.5">
          <AlertCircle className="h-5 w-5 text-red-500 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}


      {generating && (
        <section className="space-y-4 rounded-2xl border border-amber-200/90 bg-amber-50/30 p-6 sm:p-8 shadow-sm">
          <div className="flex flex-col space-y-2">
            <h3 className="text-lg font-bold text-amber-900 flex items-center gap-2">
              <span className="animate-spin text-amber-600">🌀</span>
              {t('creating')}
            </h3>
          </div>
        </section>
      )}

      {!generating && (

      <div className="space-y-2 pt-2">
        <CreateStorySubmit />
        <p className="text-xs text-stone-400 text-center">
          {t('costHint')}
        </p>
      </div>
      )}
    </form>
  )
}
