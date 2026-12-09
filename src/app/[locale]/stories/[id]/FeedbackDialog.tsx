'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Loader2, ThumbsUp, ThumbsDown, Check } from 'lucide-react'
import { submitFeedback } from './actions'
import { useTranslations } from 'next-intl'

export default function FeedbackDialog({ storyId, chapterId, onClose }: { storyId: string; chapterId: string | null; onClose: () => void }) {
  const t = useTranslations('Reader')
  const [feedbackType, setFeedbackType] = useState<'thumbs_up' | 'thumbs_down' | 'text'>('text')
  const [feedbackContent, setFeedbackContent] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async () => {
    setIsSubmitting(true)
    setError('')
    try {
      const payload = feedbackType === 'text' ? feedbackContent.trim() : feedbackType === 'thumbs_up' ? '👍' : '👎'
      await submitFeedback(storyId, chapterId || storyId, payload)
      setSuccess(true)
    } catch {
      setError(t('feedbackFailed'))
    } finally { setIsSubmitting(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-stone-800">{t('feedbackTitle')}</h3>
          <a href="https://atang-sp.run.place" target="_blank" rel="noopener noreferrer"
            className="text-xs text-amber-700 hover:text-amber-900 hover:underline">{t('forum')}</a>
        </div>
        {!success ? (
          <>
            <div className="flex gap-2">
              <Button variant={feedbackType === 'thumbs_up' ? 'default' : 'outline'} size="sm"
                className={feedbackType === 'thumbs_up' ? 'bg-amber-600 hover:bg-amber-700' : ''}
                onClick={() => setFeedbackType('thumbs_up')}>
                <ThumbsUp className="w-4 h-4 mr-1.5" /> {t('good')}
              </Button>
              <Button variant={feedbackType === 'thumbs_down' ? 'default' : 'outline'} size="sm"
                className={feedbackType === 'thumbs_down' ? 'bg-stone-800 hover:bg-stone-900' : ''}
                onClick={() => setFeedbackType('thumbs_down')}>
                <ThumbsDown className="w-4 h-4 mr-1.5" /> {t('poor')}
              </Button>
              <Button variant={feedbackType === 'text' ? 'default' : 'outline'} size="sm"
                onClick={() => setFeedbackType('text')}>{t('otherFeedback')}</Button>
            </div>
            <Textarea placeholder={t('feedbackPlaceholder')} value={feedbackContent}
              onChange={e => setFeedbackContent(e.target.value)} className="resize-none h-24" />
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
              <Button onClick={handleSubmit} disabled={isSubmitting || (feedbackType === 'text' && !feedbackContent.trim())}
                className="bg-stone-900 text-white hover:bg-stone-800">
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : t('submitFeedback')}
              </Button>
            </div>
          </>
        ) : (
          <div className="py-8 text-center text-emerald-600 flex flex-col items-center gap-2">
            <Check className="w-8 h-8" />
            <p>{t('thanks')}</p>
          </div>
        )}
      </div>
    </div>
  )
}
