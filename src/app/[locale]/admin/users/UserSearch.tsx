'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useState, useCallback } from 'react'
import { Search, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

export function UserSearch() {
  const t = useTranslations('AdminUsers')
  const router = useRouter()
  const searchParams = useSearchParams()
  const [query, setQuery] = useState(searchParams.get('q') || '')

  const handleSearch = useCallback(() => {
    const params = new URLSearchParams(searchParams.toString())
    if (query.trim()) {
      params.set('q', query.trim())
    } else {
      params.delete('q')
    }
    params.delete('page')
    router.push(`?${params.toString()}`)
  }, [query, searchParams, router])

  const handleClear = useCallback(() => {
    setQuery('')
    const params = new URLSearchParams(searchParams.toString())
    params.delete('q')
    params.delete('page')
    router.push(`?${params.toString()}`)
  }, [searchParams, router])

  const handleStatusChange = useCallback((value: string | null) => {
    if (!value) return
    const params = new URLSearchParams(searchParams.toString())
    if (value === 'all') {
      params.delete('status')
    } else {
      params.set('status', value)
    }
    params.delete('page')
    router.push(`?${params.toString()}`)
  }, [searchParams, router])

  const currentStatus = searchParams.get('status') || 'all'

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="relative flex-1 min-w-[200px] max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleSearch() }}
          placeholder={t('searchPlaceholder')}
          className="pl-9 pr-9"
        />
        {query && (
          <button onClick={handleClear} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      <Button onClick={handleSearch} size="default">
        <Search className="w-4 h-4" />
      </Button>
      <Select value={currentStatus} onValueChange={handleStatusChange}>
        <SelectTrigger className="w-[140px]">
          <SelectValue placeholder={t('filterStatus')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t('filterAll')}</SelectItem>
          <SelectItem value="verified">{t('filterVerified')}</SelectItem>
          <SelectItem value="banned">{t('filterBanned')}</SelectItem>
          <SelectItem value="unverified">{t('filterUnverified')}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}
