import ProgressStatus from '@/components/ProgressStatus'
import { useTranslations } from 'next-intl'

export default function LoadingStories() {
  const t = useTranslations('StoriesPage')
  return <ProgressStatus label={t('loading') || 'Loading...'} hint={t('loadingHint') || 'Please wait while we fetch your library'} />
}
