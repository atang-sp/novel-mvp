'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { X, Plus, Trash2, BookOpen, Pin, Pencil, Bot, User, Settings } from 'lucide-react'
import { useTranslations } from 'next-intl'

function cardSource(entityState?: Record<string, unknown>): 'user' | 'ai' | 'premise' | 'edited' {
  const src = entityState?.source
  if (src === 'memory-worker') return 'ai'
  if (src === 'premise-seed') return 'premise'
  if (src === 'user-edited') return 'edited'
  return 'user'
}

export type LoreCard = {
  id: string
  name: string
  aliases: string[]
  category: string
  content: string
  entity_state?: Record<string, unknown>
  pinned: boolean
  archived: boolean
}

export default function LorebookPanel({ storyId, onClose }: { storyId: string, onClose: () => void }) {
  const t = useTranslations('LorebookPanel')
  const [cards, setCards] = useState<LoreCard[]>([])
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [expanded, setExpanded] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [isAdding, setIsAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const supabase = createClient()

  // form state
  const [name, setName] = useState('')
  const [aliases, setAliases] = useState('')
  const [category, setCategory] = useState('character')
  const [content, setContent] = useState('')
  const [pinned, setPinned] = useState(false)
  const [pinPending, setPinPending] = useState<string | null>(null)
  const [reseedPending, setReseedPending] = useState(false)

  const handleReseed = async () => {
    setReseedPending(true)
    setErrorMessage('')
    try {
      const response = await fetch(`/api/stories/${storyId}/reseed-lore`, { method: 'POST' })
      if (response.status === 409) { setErrorMessage(t('reseedExists')); return }
      if (!response.ok) throw new Error('reseed failed')
      const { data } = await supabase.from('lore_cards').select('*').eq('story_id', storyId).order('created_at', { ascending: false })
      if (data) setCards((data as LoreCard[]).filter(card => card.name !== '全书连续性档案'))
      setErrorMessage(t('reseedSuccess'))
    } catch {
      setErrorMessage(t('reseedFailed'))
    } finally {
      setReseedPending(false)
    }
  }

  useEffect(() => {
    const fetchCards = async () => {
      setLoading(true)
      const { data, error } = await supabase.from('lore_cards').select('*').eq('story_id', storyId).order('created_at', { ascending: false })
      if (data) setCards((data as LoreCard[]).filter(card => card.name !== '全书连续性档案'))
      if (error) setErrorMessage(t('loadError'))
      setLoading(false)
    }
    fetchCards()
  }, [storyId, supabase, t])

  const handleSave = async () => {
    if (!name.trim() || !content.trim()) return
    if (name.trim() === '全书连续性档案') { setErrorMessage(t('reservedName')); return }
    setErrorMessage('')
    const newCard = {
      story_id: storyId,
      name,
      aliases: aliases.split(',').map(s => s.trim()).filter(Boolean),
      category,
      content,
      pinned,
    }
    const editedCard = editingId ? cards.find(c => c.id === editingId) : null
    const editedSource = cardSource(editedCard?.entity_state)
    const needsSourceUpdate = editedSource === 'ai' || editedSource === 'premise'
    const updatePayload = { name: newCard.name, aliases: newCard.aliases, category: newCard.category, content: newCard.content, pinned: newCard.pinned, updated_at: new Date().toISOString(), ...(needsSourceUpdate ? { entity_state: { source: 'user-edited' } } : {}) }
    const { data, error } = editingId
      ? await supabase.from('lore_cards').update(updatePayload).eq('id', editingId).eq('story_id', storyId).select().single()
      : await supabase.from('lore_cards').insert([newCard]).select().single()
    if (data) {
      setCards(editingId ? cards.map(card => card.id === editingId ? data as LoreCard : card) : [data as LoreCard, ...cards])
      setIsAdding(false)
      setEditingId(null)
      setName(''); setAliases(''); setContent(''); setCategory('character'); setPinned(false)
    } else {
      console.error(error)
      setErrorMessage(error?.code === '23505' ? t('duplicate') : t('saveError'))
    }
  }

  const startEditing = (card: LoreCard) => {
    setEditingId(card.id)
    setName(card.name)
    setAliases(card.aliases.join(', '))
    setCategory(card.category)
    setContent(card.content)
    setPinned(card.pinned)
    setIsAdding(true)
    setErrorMessage('')
  }

  const cancelEditing = () => {
    setIsAdding(false)
    setEditingId(null)
    setName(''); setAliases(''); setContent(''); setCategory('character'); setPinned(false)
  }

  const handleTogglePin = async (card: LoreCard) => {
    if (pinPending) return
    setPinPending(card.id)
    const next = !card.pinned
    setErrorMessage('')
    setCards(previous => previous.map(item => item.id === card.id ? { ...item, pinned: next } : item))
    try {
      const { data, error } = await supabase.from('lore_cards').update({ pinned: next, updated_at: new Date().toISOString() })
        .eq('id', card.id).eq('story_id', storyId).select('id, pinned').single()
      if (error || !data) throw new Error('pin update failed')
    } catch {
      setCards(previous => previous.map(item => item.id === card.id ? { ...item, pinned: card.pinned } : item))
      setErrorMessage(t('pinError'))
    } finally {
      setPinPending(null)
    }
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm(t('deleteConfirm'))) return
    const previous = cards
    setCards(cards.filter(c => c.id !== id))
    const { error } = await supabase.from('lore_cards').delete().eq('id', id)
    if (error) { setCards(previous); setErrorMessage(t('deleteError')) }
  }

  const toggleArchive = async (card: LoreCard) => {
    setErrorMessage('')
    const { error } = await supabase.from('lore_cards').update({ archived: !card.archived, ...(cardSource(card.entity_state) === 'ai' ? { entity_state: { ...card.entity_state, source: 'user-edited' } } : {}) }).eq('id', card.id).eq('story_id', storyId)
    if (error) { setErrorMessage(t('saveError')); return }
    setCards(items => items.map(item => item.id === card.id ? { ...item, archived: !item.archived, ...(cardSource(item.entity_state) === 'ai' ? { entity_state: { ...item.entity_state, source: 'user-edited' } } : {}) } : item))
  }
  const mergeCard = async (card: LoreCard, targetId: string) => {
    if (!targetId || !window.confirm(t('mergeConfirm'))) return
    const { error } = await supabase.rpc('merge_lore_cards', { p_source: card.id, p_target: targetId })
    if (error) { setErrorMessage(t('saveError')); return }
    const { data, error: loadError } = await supabase.from('lore_cards').select('*').eq('story_id', storyId).order('created_at', { ascending: false })
    if (loadError) setErrorMessage(t('loadError'))
    else setCards((data as LoreCard[]).filter(item => item.name !== '全书连续性档案'))
  }
  const visibleCards = cards.filter(card => !!card.archived === showArchived && (filter === 'all' || card.category === filter) && [card.name, card.content, ...(card.aliases || [])].join(' ').toLocaleLowerCase().includes(search.toLocaleLowerCase())).sort ( (a, b) => Number(b.pinned) - Number(a.pinned))

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white shadow-2xl border-l flex flex-col">
      <div className="flex items-center justify-between p-4 border-b">
        <h2 className="text-lg font-bold flex items-center gap-2"><BookOpen className="w-5 h-5"/> {t('title')}</h2>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('close')}><X className="w-5 h-5"/></Button>
      </div>
      
      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-stone-50">
        {errorMessage && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorMessage}</p>}
        {!isAdding && (
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => setIsAdding(true)}>
              <Plus className="w-4 h-4 mr-2" /> {t('add')}
            </Button>
            {!cards.some(c => cardSource(c.entity_state) === 'premise') && (
              <Button variant="outline" className="flex-1" disabled={reseedPending} onClick={handleReseed}>
                <Settings className="w-4 h-4 mr-2" /> {reseedPending ? t('reseedLoading') : t('reseedLore')}
              </Button>
            )}
          </div>
        )}

        {isAdding && (
          <div className="bg-white p-4 rounded-lg border shadow-sm space-y-4">
            <h3 className="font-semibold text-sm">{editingId ? t('edit') : t('newCard')}</h3>
            <div className="space-y-2">
              <Label>{t('name')}</Label>
              <Input placeholder={t('namePlaceholder')} value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>{t('aliases')}</Label>
              <Input placeholder={t('aliasesPlaceholder')} value={aliases} onChange={e => setAliases(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>{t('category')}</Label>
              <select className="flex h-10 w-full items-center justify-between rounded-md border border-stone-200 bg-white px-3 py-2 text-sm" value={category} onChange={e => setCategory(e.target.value)}>
                <option value="character">{t('categoryCharacter')}</option>
                <option value="location">{t('categoryLocation')}</option>
                <option value="item">{t('categoryItem')}</option>
                <option value="rule">{t('categoryRule')}</option>
                <option value="voice">{t('categoryVoice')}</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label>{t('description')}</Label>
              <Textarea placeholder={t('descriptionPlaceholder')} className="h-24" value={content} onChange={e => setContent(e.target.value)} />
            </div>
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input type="checkbox" checked={pinned} onChange={event => setPinned(event.target.checked)} />
              {t('pinnedHint')}
            </label>
            <div className="flex gap-2 justify-end">
              <Button variant="ghost" size="sm" onClick={cancelEditing}>{t('cancel')}</Button>
              <Button size="sm" onClick={handleSave} disabled={!name || !content}>{t('save')}</Button>
            </div>
          </div>
        )}

        <Input aria-label={t('search')} placeholder={t('search')} value={search} onChange={e => setSearch(e.target.value)} />
        <div className="flex gap-2">
          <select aria-label={t('category')} className="flex-1 rounded border p-2 text-sm" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="all">{t('allCategories')}</option><option value="character">{t('categoryCharacter')}</option><option value="location">{t('categoryLocation')}</option><option value="item">{t('categoryItem')}</option><option value="rule">{t('categoryRule')}</option><option value="voice">{t('categoryVoice')}</option>
          </select>
          <Button variant="outline" onClick={() => setShowArchived(!showArchived)}>{showArchived ? t('showActive') : t('showArchived')}</Button>
        </div>
        {loading ? (
          <div className="text-center text-sm text-stone-500 py-8">{t('loading')}</div>
        ) : cards.length === 0 && !isAdding ? (
          <div className="text-center text-sm text-stone-500 py-8">{t('empty')}<br/>{t('emptyHint')}</div>
        ) : (
          <div className="space-y-3">
            {visibleCards.length === 0 && <p className="text-center text-sm text-stone-500 py-8">{t('noResults')}</p>}
            {visibleCards.map(card => (
              <div key={card.id} className="bg-white p-3 rounded-lg border shadow-sm relative group">
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <h4 className="font-bold text-stone-800 flex items-center gap-2 flex-wrap">
                      {card.name}
                      <span className="text-[10px] px-1.5 py-0.5 bg-stone-100 rounded text-stone-500">
                        {card.category === 'character' ? t('categoryCharacter') : card.category === 'location' ? t('categoryLocation') : card.category === 'item' ? t('categoryItem') : card.category === 'rule' ? t('categoryRule') : card.category === 'voice' ? t('categoryVoice') : t('categorySetting')}
                      </span>
                      {(() => {
                        const src = cardSource(card.entity_state)
                        if (src === 'ai') return <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 bg-blue-50 text-blue-600 rounded"><Bot className="h-2.5 w-2.5" />{t('sourceAI')}</span>
                        if (src === 'premise') return <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 bg-violet-50 text-violet-600 rounded"><Settings className="h-2.5 w-2.5" />{t('sourcePremise')}</span>
                        if (src === 'edited') return <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded"><User className="h-2.5 w-2.5" />{t('sourceEdited')}</span>
                        return <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 bg-green-50 text-green-700 rounded"><User className="h-2.5 w-2.5" />{t('sourceUser')}</span>
                      })()}
                    </h4>
                    {card.aliases && card.aliases.length > 0 && (
                      <p className="text-xs text-stone-400 mt-0.5">{t('aliasPrefix')} {card.aliases.join(', ')}</p>
                    )}
                    <button type="button" aria-pressed={!!card.pinned}
                      aria-label={t(card.pinned ? 'unpinCard' : 'pinCard', { name: card.name })}
                      disabled={pinPending === card.id}
                      onClick={() => void handleTogglePin(card)}
                      className={`mt-2 inline-flex items-center gap-1 rounded px-2 py-1 text-xs ${card.pinned ? 'bg-amber-100 text-amber-900' : 'bg-stone-100 text-stone-600'}`}>
                      <Pin className="h-3 w-3" />{card.pinned ? t('pinned') : t('pin')}
                    </button>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="icon" aria-label={t('editCard', { name: card.name })} className="h-9 w-9 text-stone-700" onClick={() => startEditing(card)}><Pencil className="w-3.5 h-3.5" /></Button>
                    <Button variant="ghost" size="icon" aria-label={t('deleteCard', { name: card.name })} className="h-9 w-9 text-red-600" onClick={() => handleDelete(card.id)}><Trash2 className="w-3.5 h-3.5" /></Button>
                  </div>
                </div>
                <p className={`text-sm text-stone-600 whitespace-pre-wrap ${expanded.includes(card.id) ? '' : 'line-clamp-2'}`}>{card.content}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button variant="ghost" size="sm" aria-expanded={expanded.includes(card.id)} onClick={() => setExpanded(items => items.includes(card.id) ? items.filter(id => id !== card.id) : [...items, card.id])}>{expanded.includes(card.id) ? t('collapse') : t('expand')}</Button>
                  <Button variant="ghost" size="sm" onClick={() => void toggleArchive(card)}>{card.archived ? t('restore') : t('archive')}</Button>
                  <select aria-label={t('mergeInto')} value="" onChange={e => void mergeCard(card, e.target.value)} className="max-w-40 rounded border text-xs">
                    <option value="">{t('mergeInto')}</option>
                    {cards.filter(other => other.id !== card.id && !other.archived).map(other => <option key={other.id} value={other.id}>{other.name}</option>)}
                  </select>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
