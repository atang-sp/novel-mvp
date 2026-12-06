import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Users, Zap, MessageSquare, Settings, ArrowRight, FileText, BarChart3 } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { InviteCodeManager } from './InviteCodeManager'
import { isAdminUser } from '@/lib/admin-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { unpublishReportedStory, retryFailedMemoryJob } from './actions'
import { getLocale, getTranslations } from 'next-intl/server'

export const dynamic = 'force-dynamic'

export default async function AdminDashboard() {
  const locale = await getLocale()
  const t = await getTranslations('AdminDashboard')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    redirect('/')
  }

  // Use Service Role to bypass RLS and get auth users
  const adminSupabase = getSupabaseAdmin()

  // 1. Total registered users
  let totalUsers = 0
  try {
    const { data: usersData, error: usersError } = await adminSupabase.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    })
    if (!usersError && usersData?.users) {
      totalUsers = usersData.total || usersData.users.length
    }
  } catch (e) {
    console.error('Failed to get users', e)
  }

  const { data: reports } = await adminSupabase.from('public_story_reports').select('id, story_id, reason, details, status, created_at').eq('status', 'open').order('created_at', { ascending: false }).limit(50)
  const { data: failedMemoryJobs } = await adminSupabase.from('memory_jobs').select('id, story_id, segment_id, status, attempts, last_error, updated_at').in('status', ['failed', 'permanently_failed']).order('updated_at', { ascending: false }).limit(20)

  // 2. Total API consumed
  let totalConsumed = 0
  try {
    const { data: balances } = await adminSupabase.from('user_balances').select('total_consumed')
    if (balances) {
      totalConsumed = balances.reduce((sum, b) => sum + (b.total_consumed || 0), 0)
    }
  } catch (e) {
    console.error('Failed to get balances', e)
  }

  // 3. Latest 10 feedbacks
  let feedbacks: { id: string, user_id: string, story_id: string, feedback_type: string, content: string, created_at: string }[] = []
  try {
    const { data: fbData } = await adminSupabase
      .from('user_feedbacks')
      .select('id, user_id, story_id, feedback_type, content, created_at')
      .order('created_at', { ascending: false })
      .limit(10)
    if (fbData) feedbacks = fbData
  } catch (e) {
    console.error('Failed to get feedbacks', e)
  }

  return (
    <div className="min-h-screen bg-stone-50 py-12 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex justify-between items-center">
          <div>
            <h1 className="text-3xl font-bold text-stone-900 tracking-tight">{t('title')}</h1>
            <p className="mt-2 text-stone-500">{t('subtitle')}</p>
          </div>
          <Link 
            href="/admin/settings" 
            className="flex items-center gap-2 px-4 py-2 bg-white border border-stone-200 rounded-lg text-sm font-medium text-stone-700 hover:bg-stone-50 shadow-sm"
          >
            <Settings className="w-4 h-4" />
            {t('configureModel')}
          </Link>
        </div>

        <Link href="/admin/generation-diagnostics"
          className="inline-flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50">
          <FileText aria-hidden="true" className="h-4 w-4" />{t('generationDiagnostics')}
        </Link>

        {/* Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Link
            href="/admin/users"
            className="group bg-white rounded-2xl border border-stone-200 p-6 shadow-sm flex items-center gap-4 hover:border-blue-300 hover:shadow-md transition-all"
            aria-label={t('usersAria', { count: totalUsers.toLocaleString(locale) })}
          >
            <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
              <Users className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-stone-500">{t('totalUsers')}</p>
              <p className="text-2xl font-bold text-stone-900">{totalUsers.toLocaleString(locale)}</p>
            </div>
            <ArrowRight className="w-5 h-5 text-stone-300 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all" />
          </Link>
          <div className="bg-white rounded-2xl border border-stone-200 p-6 shadow-sm flex items-center gap-4">
            <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
              <Zap className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-stone-500">{t('totalApiUsage')}</p>
              <p className="text-2xl font-bold text-stone-900">{t('usageCount', { count: totalConsumed.toLocaleString(locale) })}</p>
            </div>
          </div>
        </div>

        {/* Quick Links */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Link
            href="/admin/analytics"
            className="group bg-white rounded-2xl border border-stone-200 p-6 shadow-sm flex items-center gap-4 hover:border-violet-300 hover:shadow-md transition-all"
          >
            <div className="p-3 bg-violet-50 text-violet-600 rounded-xl">
              <BarChart3 className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-stone-500">{t('analytics')}</p>
              <p className="text-sm text-stone-700">{t('analyticsDesc')}</p>
            </div>
            <ArrowRight className="w-5 h-5 text-stone-300 group-hover:text-violet-600 group-hover:translate-x-0.5 transition-all" />
          </Link>
          <Link
            href="/admin/audit"
            className="group bg-white rounded-2xl border border-stone-200 p-6 shadow-sm flex items-center gap-4 hover:border-stone-400 hover:shadow-md transition-all"
          >
            <div className="p-3 bg-stone-100 text-stone-600 rounded-xl">
              <FileText className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-stone-500">{t('auditLog')}</p>
              <p className="text-sm text-stone-700">{t('auditLogDesc')}</p>
            </div>
            <ArrowRight className="w-5 h-5 text-stone-300 group-hover:text-stone-600 group-hover:translate-x-0.5 transition-all" />
          </Link>
        </div>

        {/* Invite Codes */}
        <InviteCodeManager />

        <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm"><h2 className="mb-4 text-lg font-medium">{t('reports')}</h2>{!reports?.length ? <p className="text-sm text-stone-500">{t('noReports')}</p> : <div className="space-y-3">{reports.map(report => <div key={report.id} className="flex items-start justify-between gap-4 rounded-lg border p-3 text-sm"><div><p className="font-medium">{report.reason}</p><p className="text-stone-600">{report.details || t('reportDetailsMissing')}</p><p className="text-xs text-stone-400">{t('storyLabel')} {report.story_id}</p></div><form action={unpublishReportedStory.bind(null, report.story_id, report.id, locale)}><button className="rounded bg-red-700 px-3 py-1.5 text-white">{t('unpublish')}</button></form></div>)}</div>}</section>
        <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm"><h2 className="mb-4 text-lg font-medium">{t('failedMemoryJobs')}</h2>{!failedMemoryJobs?.length ? <p className="text-sm text-stone-500">{t('noFailedMemoryJobs')}</p> : <div className="space-y-2">{failedMemoryJobs.map(job => <div key={job.id} className="rounded-lg border p-3 text-xs"><div className="flex items-start justify-between gap-2"><div><p>{t('storyLabel')} {job.story_id} · {t('segmentLabel')} {job.segment_id} · {t('attemptCount', { count: job.attempts.toLocaleString(locale) })}{job.status === 'permanently_failed' ? <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-red-800 font-medium">dead letter</span> : null}</p><p className="mt-1 text-red-700">{job.last_error}</p></div><form action={retryFailedMemoryJob.bind(null, job.id, locale)}><button className="rounded bg-stone-700 px-2.5 py-1 text-white text-xs hover:bg-stone-600">Retry</button></form></div></div>)}</div>}</section>

        {/* Feedbacks */}
        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200 flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-stone-400" />
            <h2 className="text-lg font-medium text-stone-900">{t('latestFeedback')}</h2>
          </div>
          
          <div className="divide-y divide-stone-200">
            {feedbacks.length === 0 ? (
              <div className="px-6 py-8 text-center text-stone-500 text-sm">{t('noFeedback')}</div>
            ) : (
              feedbacks.map((fb) => (
                <div key={fb.id} className="px-6 py-4 hover:bg-stone-50 transition-colors">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
                        fb.feedback_type === 'thumbs_up' ? 'bg-emerald-100 text-emerald-800' :
                        fb.feedback_type === 'thumbs_down' ? 'bg-rose-100 text-rose-800' :
                        'bg-stone-100 text-stone-800'
                      }`}>
                        {fb.feedback_type === 'thumbs_up' ? t('positive') :
                         fb.feedback_type === 'thumbs_down' ? t('negative') : t('suggestion')}
                      </span>
                      <span className="text-sm text-stone-500 text-xs">
                        {new Date(fb.created_at).toLocaleString(locale)}
                      </span>
                    </div>
                    <span className="text-xs text-stone-400 font-mono" title={t('userId')}>
                      {fb.user_id.slice(0, 8)}...
                    </span>
                  </div>
                  {fb.content && (
                    <p className="mt-2 text-sm text-stone-700 bg-stone-50 p-3 rounded-lg border border-stone-100">
                      {fb.content}
                    </p>
                  )}
                  <div className="mt-2 text-xs text-stone-400">
                    {t('storyId')}: {fb.story_id}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
