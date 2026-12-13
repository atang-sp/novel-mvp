import { TrialOpen } from './TrialTracking'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { trialStory } from '@/lib/trial-story'
import AgeGate from '../../share/[id]/AgeGate'
import TrialReaderClient from './TrialReaderClient'

export const metadata = { robots: { index: false, follow: false } }

export default async function TrialPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { id, locale } = await params
  if (!z.string().uuid().safeParse(id).success) notFound()
  const story = await trialStory(id)
  if (!story) notFound()
  if ((await cookies()).get('age_confirmed')?.value !== '1') {
    return <div className="trial-reader px-6"><TrialOpen id={id} gate /><AgeGate id={id} locale={locale} trial /></div>
  }
  const { data: { user } } = await (await createClient()).auth.getUser()
  return <><TrialOpen id={id} /><TrialReaderClient key={id} id={id} title={story.title} writeHref={`/${locale}/${user ? 'stories/new' : `login?next=${encodeURIComponent(`/${locale}/stories/new`)}`}`} /></>
}
