'use client'

import { useEffect } from 'react'
import { flushGenerationEvents } from '@/lib/generation-events-client'

export default function GenerationEventSync() {
  useEffect(() => {
    flushGenerationEvents()
    window.addEventListener('online', flushGenerationEvents)
    return () => window.removeEventListener('online', flushGenerationEvents)
  }, [])
  return null
}
