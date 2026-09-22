import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { getTranslations } from 'next-intl/server'
import { ArrowRight, Download, Feather, ShieldCheck, Sparkles, Wand2, Zap, Dices, Lightbulb } from 'lucide-react'

export default async function Home() {
  const t = await getTranslations('HomePage');
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (user) {
    redirect('/stories')
  }

  return (
    <div className="relative overflow-hidden">
      {/* 顶部环境渐变微光 */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[1000px] h-[450px] bg-gradient-to-b from-amber-200/25 via-amber-100/10 to-transparent blur-3xl pointer-events-none -z-10" />

      {/* Hero Section */}
      <section className="mx-auto max-w-5xl px-4 pt-16 sm:pt-24 pb-16 text-center space-y-8">
        {/* 顶部微章 */}
        <div className="inline-flex items-center gap-2 rounded-full border border-amber-300/60 bg-amber-50/80 px-4 py-1.5 text-xs font-medium text-amber-900 shadow-xs backdrop-blur-xs">
          <Sparkles className="h-3.5 w-3.5 text-amber-600 animate-pulse" />
          <span>{t('badge')}</span>
        </div>

        {/* 主标语 */}
        <div className="space-y-4 max-w-3xl mx-auto">
          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight text-stone-900 leading-[1.15]">
            深谙题材审美，<br className="hidden sm:inline" />
            让灵感化为惊艳长文
          </h1>
          <p className="text-base sm:text-xl text-stone-600 leading-relaxed max-w-2xl mx-auto">
            拒绝无脑和谐与套路化“AI 味”。深谙小众题材的权力张力与情感拉扯，从严厉的规矩管教到隐秘的特殊羁绊。在你的私域空间里，随心推演那些只可意会的故事，掌控真正高质量的剧情脉络。
          </p>
        </div>

        {/* 行为召唤按钮群 */}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 pt-2">
          <Link
            href="/login"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-stone-900 px-7 py-3.5 text-sm font-semibold text-white shadow-md shadow-stone-900/10 hover:bg-stone-800 transition-all hover:scale-[1.02]"
          >
            <Sparkles className="h-4 w-4 text-amber-400" />
            免费开始创作
            <ArrowRight className="h-4 w-4" />
          </Link>
          <a
            href="#features"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-stone-200 bg-white/80 px-6 py-3.5 text-sm font-medium text-stone-700 hover:bg-stone-100 transition-colors backdrop-blur-xs"
          >
            探索核心特性
          </a>
        </div>

        <p className="text-xs text-stone-400">
          内测阶段注册即送创作额度 · 懂你的题材痛点
        </p>

      </section>

      {/* 范文展示区 - 拟物化书页 */}
      <section className="mx-auto max-w-4xl px-4 py-8 relative">
        <div className="absolute inset-0 bg-amber-50/30 blur-3xl rounded-full -z-10" />
        <div className="rounded-2xl border border-stone-200/80 bg-[#faf9f5] shadow-xl shadow-stone-900/5 p-6 sm:p-10 text-left space-y-6 backdrop-blur-md relative overflow-hidden">
          {/* 装饰线 */}
          <div className="absolute left-0 top-0 bottom-0 w-1 bg-gradient-to-b from-amber-300 via-amber-500 to-amber-700 opacity-20"></div>
          
          <div className="flex items-center justify-between border-b border-stone-200/60 pb-4">
             <div className="flex flex-col">
               <span className="text-xs font-medium text-amber-800/70 tracking-widest uppercase">{t('excerptTitle')}</span>
               <span className="text-lg font-serif font-bold text-stone-800 mt-1">{t('excerptNovel')}</span>
             </div>
             <div className="hidden sm:flex gap-1">
               <span className="h-2 w-2 rounded-full bg-stone-300"></span>
               <span className="h-2 w-2 rounded-full bg-stone-300"></span>
               <span className="h-2 w-2 rounded-full bg-amber-400"></span>
             </div>
          </div>

          <div className="space-y-4 font-serif leading-loose text-stone-800 text-[15px] sm:text-[17px] py-2 relative">
            <p className="indent-8">
              {t('excerptP1')}
            </p>
            <p className="indent-8">
              {t('excerptP2')}
            </p>
            <p className="indent-8">
              {t('excerptP3')}
            </p>
            <div className="absolute -right-4 -bottom-4 opacity-10 pointer-events-none">
              <Feather className="w-32 h-32 text-amber-900 transform rotate-12" />
            </div>
          </div>
          
          <div className="flex items-center justify-between pt-4 border-t border-stone-200/60 text-xs text-stone-500 font-medium">
             <span>{t('excerptFooter1')}</span>
             <span className="bg-amber-100 text-amber-800 px-2.5 py-1 rounded-sm shadow-sm">{t('excerptFooter2')}</span>
          </div>
        </div>
      </section>

      {/* Bento Grid 特性矩阵 */}
      <section id="features" className="mx-auto max-w-5xl px-4 py-20 border-t border-stone-200/60 mt-12">
        <div className="text-center space-y-3 mb-12">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">
            {t('featuresTitle')}
          </h2>
          <p className="text-sm sm:text-base text-stone-500 max-w-lg mx-auto">
            {t('featuresDescription')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {/* Bento 1: 抽卡多走向 (强推) */}
          <div className="lg:col-span-2 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs hover:shadow-md transition-shadow space-y-4 overflow-hidden relative">
            <div className="absolute -right-8 -top-8 w-32 h-32 bg-amber-100 rounded-full blur-3xl opacity-50"></div>
            <div className="h-12 w-12 rounded-xl bg-amber-100 flex items-center justify-center text-amber-600 border border-amber-200 shadow-sm relative z-10">
              <Dices className="h-6 w-6" />
            </div>
            <h3 className="text-xl font-bold text-stone-900 relative z-10">{t('feature1Title')}</h3>
            <p className="text-[15px] text-stone-600 leading-relaxed relative z-10">
              {t('feature1Desc')}
            </p>
          </div>

          {/* Bento 2: 智能剧情提示 (强推) */}
          <div className="rounded-2xl border border-stone-200 bg-gradient-to-br from-white to-stone-50 p-6 sm:p-8 shadow-xs hover:shadow-md transition-shadow space-y-4">
            <div className="h-12 w-12 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-600 border border-emerald-200 shadow-sm">
              <Lightbulb className="h-6 w-6" />
            </div>
            <h3 className="text-lg font-bold text-stone-900">{t('feature2Title')}</h3>
            <p className="text-sm text-stone-600 leading-relaxed">
              {t('feature2Desc')}
            </p>
          </div>

          {/* Bento 3: 沉浸流式 */}
          <div className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs hover:shadow-md transition-shadow space-y-4">
            <div className="h-10 w-10 rounded-xl bg-stone-100 flex items-center justify-center text-stone-800">
              <Zap className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-stone-900">{t('feature3Title')}</h3>
            <p className="text-sm text-stone-600 leading-relaxed">
              {t('feature3Desc')}
            </p>
          </div>

          {/* Bento 4: 资产与分享 (跨 2 列) */}
          <div className="lg:col-span-2 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs hover:shadow-md transition-shadow space-y-4">
            <div className="flex gap-4 mb-2">
              <div className="h-10 w-10 rounded-xl bg-blue-100 flex items-center justify-center text-blue-800">
                <Download className="h-5 w-5" />
              </div>
              <div className="h-10 w-10 rounded-xl bg-purple-100 flex items-center justify-center text-purple-800">
                <ShieldCheck className="h-5 w-5" />
              </div>
            </div>
            <h3 className="text-lg font-bold text-stone-900">{t('feature4Title')}</h3>
            <p className="text-sm text-stone-600 leading-relaxed">
              {t('feature4Desc')}
            </p>
          </div>
        </div>
      </section>

      {/* 底部转化 CTA Section */}
      <section className="mx-auto max-w-4xl px-4 py-16 text-center">
        <div className="rounded-3xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-amber-100/40 p-8 sm:p-12 shadow-sm space-y-6">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-600 text-white shadow-sm">
            <Wand2 className="h-6 w-6" />
          </div>
          <div className="space-y-2 max-w-lg mx-auto">
            <h3 className="text-2xl sm:text-3xl font-bold text-stone-900">
              {t('ctaTitle')}
            </h3>
            <p className="text-sm sm:text-base text-stone-600">
              {t('ctaDescription')}
            </p>
          </div>
          <div className="pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-8 py-3.5 text-sm font-semibold text-white shadow-md hover:bg-stone-800 transition-all hover:scale-105"
            >
              <Sparkles className="h-4 w-4 text-amber-400" />
              {t('ctaButton')}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
