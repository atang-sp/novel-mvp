import ProgressStatus from '@/components/ProgressStatus'
import { useTranslations } from 'next-intl'

export default function LoadingStory() {
  const t = useTranslations('StoryReaderPage')
  return <ProgressStatus label={t('loading')} hint={t('loadingHint')} />
}
