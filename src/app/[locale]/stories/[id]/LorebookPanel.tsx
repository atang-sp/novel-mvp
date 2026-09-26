'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/utils/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { X, Plus, Trash2, BookOpen, Pin, Pencil } from 'lucide-react'

export type LoreCard = {
  id: string
  name: string
  aliases: string[]
  category: string
  content: string
  entity_state?: Record<string, unknown>
  pinned: boolean
}

export default function LorebookPanel({ storyId, onClose }: { storyId: string, onClose: () => void }) {
  const [cards, setCards] = useState<LoreCard[]>([])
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

  useEffect(() => {
    const fetchCards = async () => {
      setLoading(true)
      const { data, error } = await supabase.from('lore_cards').select('*').eq('story_id', storyId).order('created_at', { ascending: false })
      if (data) setCards((data as LoreCard[]).filter(card => card.name !== '全书连续性档案'))
      if (error) setErrorMessage('设定集加载失败，请稍后重试。')
      setLoading(false)
    }
    fetchCards()
  }, [storyId, supabase])

  const handleSave = async () => {
    if (!name.trim() || !content.trim()) return
    if (name.trim() === '全书连续性档案') { setErrorMessage('该名称由全书连续性复核使用，请换一个名称。'); return }
    setErrorMessage('')
    const newCard = {
      story_id: storyId,
      name,
      aliases: aliases.split(',').map(s => s.trim()).filter(Boolean),
      category,
      content,
      pinned: category === 'character' && pinned,
    }
    const { data, error } = editingId
      ? await supabase.from('lore_cards').update({ name: newCard.name, aliases: newCard.aliases, category: newCard.category, content: newCard.content, pinned: newCard.pinned, updated_at: new Date().toISOString() }).eq('id', editingId).eq('story_id', storyId).select().single()
      : await supabase.from('lore_cards').insert([newCard]).select().single()
    if (data) {
      setCards(editingId ? cards.map(card => card.id === editingId ? data as LoreCard : card) : [data as LoreCard, ...cards])
      setIsAdding(false)
      setEditingId(null)
      setName(''); setAliases(''); setContent(''); setCategory('character'); setPinned(false)
    } else {
      console.error(error)
      setErrorMessage(error?.code === '23505' ? '同名设定已存在。' : '保存失败，未修改当前列表。')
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
      setErrorMessage('常驻设置保存失败，已恢复原状态。')
    } finally {
      setPinPending(null)
    }
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm('确定要删除这个设定吗？')) return
    const previous = cards
    setCards(cards.filter(c => c.id !== id))
    const { error } = await supabase.from('lore_cards').delete().eq('id', id)
    if (error) { setCards(previous); setErrorMessage('删除失败，列表已恢复。') }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white shadow-2xl border-l flex flex-col">
      <div className="flex items-center justify-between p-4 border-b">
        <h2 className="text-lg font-bold flex items-center gap-2"><BookOpen className="w-5 h-5"/> 设定集 (Lorebook)</h2>
        <Button variant="ghost" size="icon" onClick={onClose}><X className="w-5 h-5"/></Button>
      </div>
      
      <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-stone-50">
        {errorMessage && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorMessage}</p>}
        {!isAdding && (
          <Button className="w-full" onClick={() => setIsAdding(true)}>
            <Plus className="w-4 h-4 mr-2" /> 新增设定卡片
          </Button>
        )}

        {isAdding && (
          <div className="bg-white p-4 rounded-lg border shadow-sm space-y-4">
            <h3 className="font-semibold text-sm">{editingId ? '修改设定卡片' : '新增卡片'}</h3>
            <div className="space-y-2">
              <Label>名称</Label>
              <Input placeholder="如：张三" value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>别名 (逗号分隔)</Label>
              <Input placeholder="如：张大仙,三哥" value={aliases} onChange={e => setAliases(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>分类</Label>
              <select className="flex h-10 w-full items-center justify-between rounded-md border border-stone-200 bg-white px-3 py-2 text-sm" value={category} onChange={e => setCategory(e.target.value)}>
                <option value="character">角色</option>
                <option value="location">地点</option>
                <option value="item">物品</option>
                <option value="rule">设定/规则</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label>设定描述</Label>
              <Textarea placeholder="描述具体设定，越具体越好..." className="h-24" value={content} onChange={e => setContent(e.target.value)} />
            </div>
            {category === 'character' && <label className="flex items-center gap-2 text-sm text-stone-700">
              <input type="checkbox" checked={pinned} onChange={event => setPinned(event.target.checked)} />
              全局常驻：每次生成章节都注入此角色设定
            </label>}
            <div className="flex gap-2 justify-end">
              <Button variant="ghost" size="sm" onClick={cancelEditing}>取消</Button>
              <Button size="sm" onClick={handleSave} disabled={!name || !content}>保存</Button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="text-center text-sm text-stone-500 py-8">加载中...</div>
        ) : cards.length === 0 && !isAdding ? (
          <div className="text-center text-sm text-stone-500 py-8">暂无设定卡片。<br/>AI 会在每次生成时扫描文本，自动套用这里的设定。</div>
        ) : (
          <div className="space-y-3">
            {cards.map(card => (
              <div key={card.id} className="bg-white p-3 rounded-lg border shadow-sm relative group">
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <h4 className="font-bold text-stone-800 flex items-center gap-2">
                      {card.name}
                      <span className="text-[10px] px-1.5 py-0.5 bg-stone-100 rounded text-stone-500">
                        {card.category === 'character' ? '角色' : card.category === 'location' ? '地点' : card.category === 'item' ? '物品' : '设定'}
                      </span>
                    </h4>
                    {card.aliases && card.aliases.length > 0 && (
                      <p className="text-xs text-stone-400 mt-0.5">别名: {card.aliases.join(', ')}</p>
                    )}
                    {card.category === 'character' && <button type="button" aria-pressed={!!card.pinned}
                      aria-label={`${card.pinned ? '取消常驻' : '全局常驻'}：${card.name}`}
                      disabled={pinPending === card.id}
                      onClick={() => void handleTogglePin(card)}
                      className={`mt-2 inline-flex items-center gap-1 rounded px-2 py-1 text-xs ${card.pinned ? 'bg-amber-100 text-amber-900' : 'bg-stone-100 text-stone-600'}`}>
                      <Pin className="h-3 w-3" />{card.pinned ? '已全局常驻' : '全局常驻'}
                    </button>}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="icon" aria-label={`编辑设定卡：${card.name}`} className="h-9 w-9 text-stone-700" onClick={() => startEditing(card)}><Pencil className="w-3.5 h-3.5" /></Button>
                    <Button variant="ghost" size="icon" aria-label={`删除设定卡：${card.name}`} className="h-9 w-9 text-red-600" onClick={() => handleDelete(card.id)}><Trash2 className="w-3.5 h-3.5" /></Button>
                  </div>
                </div>
                <p className="text-sm text-stone-600 whitespace-pre-wrap">{card.content}</p>
                
                {card.entity_state && Object.keys(card.entity_state).length > 0 && (
                  <div className="mt-3 pt-3 border-t border-stone-100">
                    <h5 className="text-[11px] font-semibold text-stone-400 mb-2 uppercase tracking-wider">精准状态机</h5>
                    <div className="grid grid-cols-1 gap-1.5">
                      {Object.entries(card.entity_state).map(([key, value]) => (
                        <div key={key} className="flex flex-col bg-stone-50 rounded px-2 py-1.5">
                          <span className="text-[10px] text-stone-400 font-mono mb-0.5">{key}</span>
                          <span className="text-xs text-stone-700">{typeof value === 'string' ? value : JSON.stringify(value)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
