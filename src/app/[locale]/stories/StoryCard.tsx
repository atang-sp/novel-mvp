'use client'

import { useState } from 'react'
import { Link, useRouter } from '@/i18n/routing'
import { Globe, Lock, Sparkles, ArrowRight, ExternalLink, Trash2, Download, FileText, X, AlertTriangle, BookOpen } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import StoryExportModal from '@/components/StoryExportModal'
import { deleteStory } from './actions'

export interface StoryCardItem {
  id: string
  title: string
  premise: string | null
  long_term_outline: string | null
  is_public: boolean
  updated_at: string
  story_segments: { sequence: number }[]
}

export default function StoryCard({ story }: { story: StoryCardItem }) {
  const t = useTranslations('StoriesPage')
  const locale = useLocale()
  const router = useRouter()

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showExportModal, setShowExportModal] = useState(false)
  const [showSettingsModal, setShowSettingsModal] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [isDeleted, setIsDeleted] = useState(false)

  if (isDeleted) {
    return null
  }

  const handleDelete = async () => {
    setIsDeleting(true)
    setDeleteError('')
    try {
      const res = await deleteStory(story.id)
      if (!res.success) {
        setDeleteError(res.error || t('deleteFailed'))
        setIsDeleting(false)
        return
      }
      setIsDeleted(true)
      setShowDeleteConfirm(false)
      router.refresh()
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : t('deleteFailed'))
      setIsDeleting(false)
    }
  }

  const chapterCount = story.story_segments.length

  return (
    <>
      <div
        className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-stone-200/80 bg-white p-6 shadow-xs hover:shadow-lg hover:-translate-y-0.5 transition-all"
      >
        {/* 拟物书脊微渐变彩边 */}
        <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-gradient-to-b from-amber-600 via-stone-800 to-amber-900 group-hover:w-2 transition-all" />

        <div className="space-y-3.5 pl-2">
          {/* 状态徽标与章节数、顶部操作区 */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {story.is_public ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 border border-emerald-200">
                  <Globe className="h-3 w-3" /> {t('public')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] text-stone-500">
                  <Lock className="h-3 w-3" /> {t('private')}
                </span>
              )}
              <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs text-stone-600 font-medium">
                {chapterCount > 0 ? `${chapterCount.toLocaleString(locale)} ${t('chapterUnit')}` : t('waitingFirst')}
              </span>
            </div>

            {/* 快捷管理按钮组 */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                title={t('viewSettings')}
                aria-label={t('viewSettings')}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors"
              >
                <FileText className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setShowExportModal(true)}
                title={chapterCount > 0 ? t('exportStory') : t('noChaptersToExport')}
                aria-label={t('exportStory')}
                disabled={chapterCount === 0}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100 disabled:opacity-40 disabled:hover:bg-transparent transition-colors"
              >
                <Download className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setShowDeleteConfirm(true)}
                title={t('deleteStory')}
                aria-label={t('deleteStory')}
                className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 transition-colors"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 标题 */}
          <h3 className="text-xl font-bold tracking-tight text-stone-900 group-hover:text-amber-900 transition-colors line-clamp-1">
            <Link href={`/stories/${story.id}`}>
              {story.title}
            </Link>
          </h3>

          {/* 简介 */}
          <p className="text-xs sm:text-sm text-stone-500 line-clamp-2 leading-relaxed">
            {story.premise || t('noPremise')}
          </p>
        </div>

        {/* 底部时间与操作按钮群 */}
        <div className="pt-5 mt-4 border-t border-stone-100 pl-2 space-y-3">
          <div className="flex items-center justify-between text-[11px] text-stone-400">
            <span>{t('updated', { date: new Intl.DateTimeFormat(locale).format(new Date(story.updated_at)) })}</span>
            {story.is_public && (
              <Link
                href={`/share/${story.id}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-amber-800 hover:underline"
              >
                {t('readerPage')} <ExternalLink className="h-3 w-3" />
              </Link>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href={`/stories/${story.id}${chapterCount === 0 ? '?init=multi' : ''}`}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 transition-colors"
            >
              {chapterCount > 0 ? (
                <>{t('continue')} <ArrowRight className="h-3.5 w-3.5" /></>
              ) : (
                <><Sparkles className="h-3.5 w-3.5 text-amber-400" /> {t('startFirst')}</>
              )}
            </Link>

            {chapterCount > 0 && (
              <Link
                href={`/stories/${story.id}?chapter=${Math.min(...story.story_segments.map(s => s.sequence))}`}
                className="inline-flex items-center justify-center rounded-xl border border-stone-200 px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 transition-colors"
              >
                {t('readFromStart')}
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* 删除确认对话框 */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl space-y-5 animate-in zoom-in-95 duration-200">
            <div className="flex items-start gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-stone-900">{t('deleteConfirmTitle')}</h3>
                <p className="text-sm font-semibold text-amber-950">《{story.title}》</p>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-stone-600 leading-relaxed bg-stone-50 border border-stone-200/80 rounded-xl p-3.5">
              {t('deleteWarning', { count: chapterCount.toLocaleString(locale) })}
            </p>

            {deleteError && (
              <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2.5 font-medium">
                {deleteError}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={isDeleting}
                onClick={() => {
                  setShowDeleteConfirm(false)
                  setDeleteError('')
                }}
              >
                {t('deleteCancel')}
              </Button>
              <Button
                type="button"
                disabled={isDeleting}
                onClick={handleDelete}
                className="bg-red-600 hover:bg-red-700 text-white font-medium"
              >
                {isDeleting ? t('deleting') : t('deleteConfirm')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 查看设定对话框 */}
      {showSettingsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-200"
          onMouseDown={e => { if (e.target === e.currentTarget) setShowSettingsModal(false) }}
        >
          <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[85vh] flex flex-col shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b px-6 py-4">
              <div className="flex items-center gap-2 text-stone-900 font-bold">
                <BookOpen className="h-5 w-5 text-amber-800" />
                <h3 className="text-base sm:text-lg">{story.title} · {t('settingsTitle')}</h3>
              </div>
              <button
                type="button"
                aria-label={t('close')}
                onClick={() => setShowSettingsModal(false)}
                className="rounded-lg p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-6 space-y-6 text-sm leading-relaxed text-stone-700">
              <section className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                  {t('settingsPremise')}
                </h4>
                <div className="whitespace-pre-wrap break-words rounded-xl border border-stone-200/80 bg-stone-50 p-4 text-xs sm:text-sm">
                  {story.premise || t('noPremise')}
                </div>
              </section>

              {story.long_term_outline && (
                <section className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-600" />
                    {t('settingsOutline')}
                  </h4>
                  <div className="whitespace-pre-wrap break-words rounded-xl border border-stone-200/80 bg-stone-50 p-4 text-xs sm:text-sm">
                    {story.long_term_outline}
                  </div>
                </section>
              )}
            </div>

            <div className="border-t px-6 py-3.5 flex items-center justify-between bg-stone-50/50 rounded-b-2xl">
              <Link
                href={`/stories/${story.id}`}
                className="text-xs font-semibold text-amber-800 hover:underline flex items-center gap-1"
              >
                {t('openInEditor')} <ArrowRight className="h-3 w-3" />
              </Link>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowSettingsModal(false)}
                className="text-xs"
              >
                {t('close')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 导出小说模态框 */}
      {showExportModal && (
        <StoryExportModal
          isOpen={showExportModal}
          onClose={() => setShowExportModal(false)}
          title={story.title}
          premise={story.premise || undefined}
          segments={[]}
          chaptersEndpoint={`/api/stories/${story.id}/chapters`}
          expectedCount={chapterCount}
        />
      )}
    </>
  )
}
