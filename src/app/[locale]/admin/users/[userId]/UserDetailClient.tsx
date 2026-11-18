'use client'

import { ArrowLeft, BookOpen, CreditCard, Zap } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Separator } from '@/components/ui/separator'
import { GrantCreditsButton } from '../GrantCreditsButton'
import { DeductCreditsButton } from '../DeductCreditsButton'
import { BanUserButton } from '../BanUserButton'
import { DeleteUserButton } from '../DeleteUserButton'

type UserData = {
  id: string
  email: string | null
  displayName: string
  created_at: string | null
  last_sign_in_at: string | null
  email_confirmed_at: string | null
  banned_until: string | null
  provider: string
  invite_code: string
  ban_reason: string
}

type Balance = { credits: number; total_consumed: number } | null
type Story = { id: string; title: string; is_public: boolean; created_at: string; updated_at: string }
type Transaction = { id: string; amount: number; source: string; reference_key: string | null; created_at: string }
type GenRequest = { id: string; story_id: string | null; kind: string; cost: number; status: string; error_code: string | null; reserved_at: string; settled_at: string | null }

const SOURCE_COLORS: Record<string, string> = {
  invite: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  generation_reserve: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
  generation_refund: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  admin_grant: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  sso_grant: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
  admin_deduct: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
}

function formatDate(value: string | null | undefined, locale: string) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

function getInitials(email: string | null, name: string): string {
  if (name) return name.charAt(0).toUpperCase()
  if (email) return email.charAt(0).toUpperCase()
  return '?'
}

export function UserDetailClient({
  user,
  balance,
  stories,
  transactions,
  txTotal,
  txPage,
  genRequests,
  genTotal,
  genPage,
  perPage,
}: {
  user: UserData
  balance: Balance
  stories: Story[]
  transactions: Transaction[]
  txTotal: number
  txPage: number
  genRequests: GenRequest[]
  genTotal: number
  genPage: number
  perPage: number
}) {
  const locale = useLocale()
  const t = useTranslations('AdminUserDetail')
  const tUsers = useTranslations('AdminUsers')

  const isBanned = !!user.banned_until && new Date(user.banned_until) > new Date()
  const txTotalPages = Math.max(1, Math.ceil(txTotal / perPage))
  const genTotalPages = Math.max(1, Math.ceil(genTotal / perPage))

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950 py-8 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Back link */}
        <Link href={`/${locale}/admin/users`} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors">
          <ArrowLeft className="w-4 h-4" /> {t('backToUsers')}
        </Link>

        {/* User Info Card */}
        <div className="bg-white dark:bg-stone-900 rounded-2xl border shadow-sm">
          <div className="p-6">
            <div className="flex items-start gap-4">
              {/* Avatar */}
              <Avatar size="lg">
                <AvatarFallback className="bg-primary/10 text-primary text-lg font-semibold">
                  {getInitials(user.email, user.displayName)}
                </AvatarFallback>
              </Avatar>

              {/* Info */}
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="min-w-0">
                    <h1 className="text-xl font-bold text-foreground truncate">{user.email || t('noEmail')}</h1>
                    {user.displayName && <p className="text-sm text-muted-foreground mt-0.5">{user.displayName}</p>}
                    <p className="text-xs text-muted-foreground/60 font-mono mt-1 truncate" title={user.id}>{user.id}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {isBanned && <Badge variant="destructive">{tUsers('banned')}</Badge>}
                    <Badge variant={user.email_confirmed_at ? 'secondary' : 'outline'}>
                      {user.email_confirmed_at ? t('emailVerified') : t('emailUnverified')}
                    </Badge>
                  </div>
                </div>
              </div>
            </div>

            {/* Metadata grid */}
            <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-4">
              <InfoCell label={t('registeredAt')} value={formatDate(user.created_at, locale)} />
              <InfoCell label={t('lastSignIn')} value={formatDate(user.last_sign_in_at, locale)} />
              <InfoCell label={t('provider')} value={user.provider} />
              <InfoCell label={t('inviteCode')} value={user.invite_code || '—'} mono />
            </div>

            {/* Balance */}
            <div className="mt-6 flex items-center gap-8 p-4 bg-muted/50 rounded-xl">
              <div>
                <p className="text-xs text-muted-foreground">{t('creditsRemaining')}</p>
                <p className="text-2xl font-bold text-foreground tabular-nums">{(balance?.credits ?? 0).toLocaleString(locale)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('totalConsumed')}</p>
                <p className="text-2xl font-bold text-foreground tabular-nums">{(balance?.total_consumed ?? 0).toLocaleString(locale)}</p>
              </div>
            </div>
          </div>

          <Separator />

          {/* Actions */}
          <div className="px-6 py-4 flex flex-wrap items-center gap-2">
            <GrantCreditsButton userId={user.id} userEmail={user.email || user.id} />
            <DeductCreditsButton userId={user.id} userEmail={user.email || user.id} />
            <BanUserButton userId={user.id} userEmail={user.email || user.id} isBanned={isBanned} />
            <DeleteUserButton userId={user.id} userEmail={user.email || user.id} redirectOnDelete />
          </div>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="stories">
          <TabsList variant="line" className="w-full justify-start border-b pb-0">
            <TabsTrigger value="stories" className="gap-1.5">
              <BookOpen className="w-4 h-4" /> {t('tabStories')} ({stories.length})
            </TabsTrigger>
            <TabsTrigger value="transactions" className="gap-1.5">
              <CreditCard className="w-4 h-4" /> {t('tabTransactions')} ({txTotal})
            </TabsTrigger>
            <TabsTrigger value="generations" className="gap-1.5">
              <Zap className="w-4 h-4" /> {t('tabGenerations')} ({genTotal})
            </TabsTrigger>
          </TabsList>

          {/* Stories Tab */}
          <TabsContent value="stories">
            <div className="bg-white dark:bg-stone-900 rounded-2xl border shadow-sm overflow-hidden mt-4">
              {stories.length === 0 ? (
                <div className="px-6 py-10 text-center text-sm text-muted-foreground">{t('noStories')}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-muted/50 text-xs font-medium text-muted-foreground border-b">
                      <tr>
                        <th className="px-5 py-3">{t('storyTitle')}</th>
                        <th className="px-5 py-3">{t('storyId')}</th>
                        <th className="px-5 py-3">{t('public')}</th>
                        <th className="px-5 py-3">{t('createdAt')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {stories.map(s => (
                        <tr key={s.id} className="hover:bg-muted/30 transition-colors">
                          <td className="px-5 py-3 font-medium text-foreground max-w-[200px] truncate">{s.title}</td>
                          <td className="px-5 py-3 font-mono text-xs text-muted-foreground">{s.id.slice(0, 8)}…</td>
                          <td className="px-5 py-3">
                            <Badge variant={s.is_public ? 'secondary' : 'outline'}>
                              {s.is_public ? t('yes') : t('no')}
                            </Badge>
                          </td>
                          <td className="px-5 py-3 text-xs text-muted-foreground">{formatDate(s.created_at, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </TabsContent>

          {/* Transactions Tab */}
          <TabsContent value="transactions">
            <div className="bg-white dark:bg-stone-900 rounded-2xl border shadow-sm overflow-hidden mt-4">
              {transactions.length === 0 ? (
                <div className="px-6 py-10 text-center text-sm text-muted-foreground">{t('noTransactions')}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-muted/50 text-xs font-medium text-muted-foreground border-b">
                      <tr>
                        <th className="px-5 py-3">{t('txTime')}</th>
                        <th className="px-5 py-3">{t('txAmount')}</th>
                        <th className="px-5 py-3">{t('txSource')}</th>
                        <th className="px-5 py-3">{t('txReference')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {transactions.map(tx => (
                        <tr key={tx.id} className="hover:bg-muted/30 transition-colors">
                          <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">{formatDate(tx.created_at, locale)}</td>
                          <td className="px-5 py-3">
                            <span className={`font-semibold tabular-nums ${tx.amount > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                              {tx.amount > 0 ? '+' : ''}{tx.amount}
                            </span>
                          </td>
                          <td className="px-5 py-3">
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${SOURCE_COLORS[tx.source] || 'bg-muted text-muted-foreground'}`}>
                              {tx.source}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-xs text-muted-foreground font-mono max-w-[200px] truncate">{tx.reference_key || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {txTotalPages > 1 && (
                <div className="px-6 py-3 border-t flex items-center justify-center gap-2">
                  {txPage > 1 && (
                    <Link href={`/${locale}/admin/users/${user.id}?txPage=${txPage - 1}&genPage=${genPage}`} className="px-3 py-1.5 border rounded-lg text-xs font-medium bg-background hover:bg-muted transition-colors">{t('prev')}</Link>
                  )}
                  <span className="text-xs text-muted-foreground">{t('pageInfo', { current: txPage, total: txTotalPages })}</span>
                  {txPage < txTotalPages && (
                    <Link href={`/${locale}/admin/users/${user.id}?txPage=${txPage + 1}&genPage=${genPage}`} className="px-3 py-1.5 border rounded-lg text-xs font-medium bg-background hover:bg-muted transition-colors">{t('next')}</Link>
                  )}
                </div>
              )}
            </div>
          </TabsContent>

          {/* Generations Tab */}
          <TabsContent value="generations">
            <div className="bg-white dark:bg-stone-900 rounded-2xl border shadow-sm overflow-hidden mt-4">
              {genRequests.length === 0 ? (
                <div className="px-6 py-10 text-center text-sm text-muted-foreground">{t('noGenerations')}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-muted/50 text-xs font-medium text-muted-foreground border-b">
                      <tr>
                        <th className="px-5 py-3">{t('genTime')}</th>
                        <th className="px-5 py-3">{t('genKind')}</th>
                        <th className="px-5 py-3">{t('genCost')}</th>
                        <th className="px-5 py-3">{t('genStatus')}</th>
                        <th className="px-5 py-3">{t('genStoryId')}</th>
                        <th className="px-5 py-3">{t('genSettled')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {genRequests.map(g => (
                        <tr key={g.id} className="hover:bg-muted/30 transition-colors">
                          <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">{formatDate(g.reserved_at, locale)}</td>
                          <td className="px-5 py-3 text-xs font-medium">{g.kind}</td>
                          <td className="px-5 py-3 text-xs tabular-nums">{g.cost}</td>
                          <td className="px-5 py-3">
                            <Badge variant={
                              g.status === 'succeeded' ? 'secondary'
                              : g.status === 'failed' ? 'destructive'
                              : 'outline'
                            }>
                              {g.status}
                            </Badge>
                            {g.error_code && <span className="ml-1 text-xs text-destructive">({g.error_code})</span>}
                          </td>
                          <td className="px-5 py-3 font-mono text-xs text-muted-foreground">{g.story_id ? g.story_id.slice(0, 8) + '…' : '—'}</td>
                          <td className="px-5 py-3 text-xs text-muted-foreground">{formatDate(g.settled_at, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {genTotalPages > 1 && (
                <div className="px-6 py-3 border-t flex items-center justify-center gap-2">
                  {genPage > 1 && (
                    <Link href={`/${locale}/admin/users/${user.id}?txPage=${txPage}&genPage=${genPage - 1}`} className="px-3 py-1.5 border rounded-lg text-xs font-medium bg-background hover:bg-muted transition-colors">{t('prev')}</Link>
                  )}
                  <span className="text-xs text-muted-foreground">{t('pageInfo', { current: genPage, total: genTotalPages })}</span>
                  {genPage < genTotalPages && (
                    <Link href={`/${locale}/admin/users/${user.id}?txPage=${txPage}&genPage=${genPage + 1}`} className="px-3 py-1.5 border rounded-lg text-xs font-medium bg-background hover:bg-muted transition-colors">{t('next')}</Link>
                  )}
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

function InfoCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-sm font-medium text-foreground mt-0.5 ${mono ? 'font-mono text-xs break-all' : ''}`} title={value}>{value}</p>
    </div>
  )
}
