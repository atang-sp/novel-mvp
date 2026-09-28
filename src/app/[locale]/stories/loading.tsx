import ProgressStatus from '@/components/ProgressStatus'
import { getTranslations } from 'next-intl/server'

export default async function LoadingStories() {
  const t = await getTranslations('StoriesPage')
  return <ProgressStatus label={t('loading') || 'Loading...'} hint={t('loadingHint') || 'Please wait while we fetch your library'} />
}
