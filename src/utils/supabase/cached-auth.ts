import * as React from 'react'
import { createClient } from '@/utils/supabase/server'

type CacheFn = <T extends (...args: never[]) => unknown>(fn: T) => T

const reactCache: CacheFn =
  typeof (React as unknown as { cache?: CacheFn }).cache === 'function'
    ? (React as unknown as { cache: CacheFn }).cache
    : <T extends (...args: never[]) => unknown>(fn: T) => fn

export const getRequestSupabase = reactCache(async () => {
  return await createClient()
})

export const getRequestUser = reactCache(async () => {
  const supabase = await getRequestSupabase()
  const { data: { user } } = await supabase.auth.getUser()
  return { supabase, user }
})
