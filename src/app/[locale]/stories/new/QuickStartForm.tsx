'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/routing'
import { createStoryForGeneration } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Textarea } from '@/components/ui/textarea'
import { getQuickStartTags, type QuickStartTag } from '@/lib/tag-story-presets'
import { Dices } from 'lucide-react'

const RANDOM_PROMPTS_ZH = [
  '两个成年恋人，约好不再隐瞒，其中一人却又偷偷瞒了件事……',
  '师父发现弟子瞒伤已久，表面平静地让弟子自己交代。',
  '她为了保护搭档违反了铁令，回来后他一言不发地指了指墙角。',
  '逞强太久终于在最信任的人面前崩溃，对方沉默片刻后说：该罚的还是要罚。',
  '明明已经被原谅了，第二天却发现对方翻出了旧账。',
  '一向温柔的人第一次真的生气了，整个房间安静得可怕。',
]

const RANDOM_PROMPTS_JA = [
  '十年ぶりに故郷の駅で再会した二人。どちらも同じ差出人からの手紙を持っていた。',
  '閉店間際の古書店で、店主は亡き父の筆跡で書かれた栞を見つける。',
  'もう隠し事はしないと約束した恋人同士。ある朝、届いた小包に一人が顔色を変える。',
]

const RANDOM_PROMPTS_EN = [
  'Two adult partners promised no more secrets, but one of them hid something again…',
  'The mentor discovers their apprentice has been hiding an injury. They calmly ask for a full confession.',
  'She broke the iron rule to protect her partner. When she returned, he silently pointed to the corner.',
]

export default function QuickStartForm() {
  const locale = useLocale()
  const t = useTranslations('QuickStartForm')
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [premise, setPremise] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])

  const tags = getQuickStartTags(locale)
  const tagsByGroup = tags.reduce<Record<string, QuickStartTag[]>>((acc, tag) => {
    (acc[tag.group] ||= []).push(tag)
    return acc
  }, {})

  const toggleTag = (id: string) => {
    setSelectedTags(prev => prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id])
  }

  const randomInspiration = () => {
    const pool = locale === 'ja' ? RANDOM_PROMPTS_JA : locale === 'en' ? RANDOM_PROMPTS_EN : RANDOM_PROMPTS_ZH
    const current = premise.trim()
    let next: string
    do {
      next = pool[Math.floor(Math.random() * pool.length)]
    } while (next === current && pool.length > 1)
    setPremise(next)
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!premise.trim()) {
      setError(t('emptyPrompt'))
      return
    }
    setPending(true)
    setError('')
    try {
      const result = await createStoryForGeneration(new FormData(event.currentTarget))
      if ('error' in result) throw new Error(result.error)
      router.push(`/stories/${result.id}?init=quick`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('createError'))
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
      <input type="hidden" name="creationMode" value="quick-start" />
      <input type="hidden" name="language" value={locale} />
      <input type="hidden" name="storyLength" value="long" />
      <input type="hidden" name="premise" value={premise} />
      {selectedTags.map(id => (
        <input key={id} type="hidden" name="quickStartTags" value={id} />
      ))}

      <div className="space-y-2 text-center">
        <h2 className="text-xl sm:text-2xl font-bold text-stone-900">{t('heading')}</h2>
        <p className="text-sm text-stone-500">{t('description')}</p>
      </div>

      <Textarea
        value={premise}
        onChange={e => setPremise(e.target.value)}
        maxLength={4000}
        rows={3}
        placeholder={t('placeholder')}
        className="text-base resize-none"
      />

      {Object.entries(tagsByGroup).map(([group, groupTags]) => (
        <div key={group} className="space-y-2">
          <span className="text-xs font-medium text-stone-400 uppercase tracking-wider">{t(`group_${group}`)}</span>
          <div className="flex flex-wrap gap-2">
            {groupTags.map(tag => {
              const selected = selectedTags.includes(tag.id)
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => toggleTag(tag.id)}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    selected
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                  }`}
                >
                  {tag.label}
                </button>
              )
            })}
          </div>
        </div>
      ))}

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {!pending && (
        <>
          <CreateStorySubmit />
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={randomInspiration}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-500 hover:text-stone-700 transition-colors"
            >
              <Dices className="h-4 w-4" />
              {t('randomInspiration')}
            </button>
          </div>
        </>
      )}

      {pending && <p role="status" className="text-center text-sm text-stone-500">{t('creating')}</p>}
    </form>
  )
}
