'use client'

import { usePathname } from '@/i18n/routing'
import { useEffect } from 'react'
import { flushGenerationEvents } from '@/lib/generation-events-client'

export default function GenerationEventSync() {
  const trial = usePathname().startsWith('/read/')
  useEffect(() => {
    if (trial) return
    flushGenerationEvents()
    window.addEventListener('online', flushGenerationEvents)
    return () => window.removeEventListener('online', flushGenerationEvents)
  }, [trial])
  return null
}
