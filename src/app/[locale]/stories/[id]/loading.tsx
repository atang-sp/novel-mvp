import ProgressStatus from '@/components/ProgressStatus'
import { getTranslations } from 'next-intl/server'

export default async function LoadingStory() {
  const t = await getTranslations('StoryReaderPage')
  return <ProgressStatus label={t('loading')} hint={t('loadingHint')} />
}
