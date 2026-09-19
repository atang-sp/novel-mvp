import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ArrowRight, Download, Feather, Flame, ShieldCheck, Sparkles, Wand2, Zap } from 'lucide-react'

export default async function Home() {
  const supabase = createClient()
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
          <span>2026 新一代小说创作工坊 · 基于 DeepSeek-V4</span>
        </div>

        {/* 主标语 */}
        <div className="space-y-4 max-w-3xl mx-auto">
          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight text-stone-900 leading-[1.15]">
            让心中的灵感，<br className="hidden sm:inline" />
            流淌成万字长篇小说
          </h1>
          <p className="text-base sm:text-xl text-stone-600 leading-relaxed max-w-2xl mx-auto">
            设定角色羁绊、掌控故事走向，AI 毫秒级流式续写。原子级草稿守护与额度护航，助你无拘无束完成专属长篇著作。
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
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-stone-200 bg-white/80 px-6 py-3.5 text-sm font-medium text-stone-700 hover:bg-stone-100 transition-colors"
          >
            探索创作特性
          </a>
        </div>

        <p className="text-xs text-stone-400">
          内测阶段注册即送 20 次创作额度 · 支持导出 TXT 与 Markdown
        </p>

        {/* 交互式创作体验效果预览 Mockup */}
        <div className="pt-6 max-w-4xl mx-auto">
          <div className="rounded-2xl border border-stone-200/80 bg-white shadow-xl shadow-stone-900/5 p-4 sm:p-6 text-left space-y-4 backdrop-blur-xs">
            {/* 拟物浏览器标题栏 */}
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full bg-rose-400" />
                <span className="h-3 w-3 rounded-full bg-amber-400" />
                <span className="h-3 w-3 rounded-full bg-emerald-400" />
                <span className="ml-2 text-xs font-medium text-stone-500">《长夜微光》· 第 1 章</span>
              </div>
              <span className="text-[11px] rounded-full bg-emerald-50 text-emerald-700 px-2.5 py-0.5 border border-emerald-200 font-medium">
                ● 正在流式生成中
              </span>
            </div>

            {/* 演示正文 */}
            <div className="space-y-3 font-serif leading-relaxed text-stone-800 text-sm sm:text-base py-2">
              <p className="indent-8 text-stone-700">
                雨水顺着黑色屋檐断断续续地滴落，在青石阶上碎成微光。林巡按了按腰间的残剑，深吸了一口带着铁锈味的夜风。他知道，今夜这扇朱红的大门一旦推开，便再也没有回头路。
              </p>
              <p className="indent-8 text-stone-700">
                屋内的油灯晃动了一下，窗纸上映出一个修长挺拔的剪影。“你终究还是来了。”屏风后传来的声音平静无澜，却如寒玉相击，在空旷的厅堂里泛起回响……
                <span className="inline-block w-1.5 h-4 ml-1 bg-amber-600 animate-pulse align-middle" />
              </p>
            </div>

            {/* 底部模拟工具条 */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-100 text-xs text-stone-400">
              <span className="flex items-center gap-1.5">
                <Feather className="h-3.5 w-3.5 text-stone-500" /> 篇幅：标准章 (1200–1800 字)
              </span>
              <span className="text-amber-700 font-medium bg-amber-50 px-2 py-0.5 rounded">
                生成完成自动保存草稿
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Bento Grid 特性矩阵 */}
      <section id="features" className="mx-auto max-w-5xl px-4 py-20 border-t border-stone-200/60">
        <div className="text-center space-y-3 mb-12">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">
            专为长篇创作者量身定制
          </h2>
          <p className="text-sm sm:text-base text-stone-500 max-w-lg mx-auto">
            告别单次短对话模型。每一个功能，都围绕小说连贯创作、灵感激发与资产安全打造。
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
          {/* Bento 1: 极速流式 (跨 2 列) */}
          <div className="md:col-span-2 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs hover:shadow-md transition-shadow space-y-4">
            <div className="h-10 w-10 rounded-xl bg-amber-100 flex items-center justify-center text-amber-800">
              <Zap className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-stone-900">极速流式续写 · 拒绝漫长等待</h3>
            <p className="text-sm text-stone-600 leading-relaxed">
              底层搭载 DeepSeek-V4 高速推理引擎。点击创作后首段文字毫秒级到达屏幕，逐段沉浸呈现。可随时暂停、调整方向并接着写，不浪费每一个转瞬即逝的灵感。
            </p>
          </div>

          {/* Bento 2: 48 种灵感组合 */}
          <div className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs hover:shadow-md transition-shadow space-y-4">
            <div className="h-10 w-10 rounded-xl bg-purple-100 flex items-center justify-center text-purple-800">
              <Flame className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-stone-900">48 种灵感预设</h3>
            <p className="text-sm text-stone-600 leading-relaxed">
              涵盖修仙悬疑、都市职场、赛博科幻等主流题材，搭配鲜明人物性格组合，一键生成抓人眼球的开局第一章。
            </p>
          </div>

          {/* Bento 3: 资产护航与退款 */}
          <div className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs hover:shadow-md transition-shadow space-y-4">
            <div className="h-10 w-10 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-800">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-stone-900">原子级资产护航</h3>
            <p className="text-sm text-stone-600 leading-relaxed">
              若因网络波动或服务超时导致未产生文字，系统自动原路全额补还创作额度；本地多端容灾草稿防丢失。
            </p>
          </div>

          {/* Bento 4: 读者分享与导出 (跨 2 列) */}
          <div className="md:col-span-2 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs hover:shadow-md transition-shadow space-y-4">
            <div className="h-10 w-10 rounded-xl bg-blue-100 flex items-center justify-center text-blue-800">
              <Download className="h-5 w-5" />
            </div>
            <h3 className="text-lg font-bold text-stone-900">专属公开读者链接 & 多格式导出</h3>
            <p className="text-sm text-stone-600 leading-relaxed">
              支持一键开启公开分享，给朋友或书迷一个无广告、沉浸式的网页阅读页面；随时导出排版整齐的 TXT 或 Markdown 本地存档。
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
              现在开启你的第一部小说
            </h3>
            <p className="text-sm sm:text-base text-stone-600">
              零门槛体验，输入邀请码即可获得专属创作额度。
            </p>
          </div>
          <div className="pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-8 py-3.5 text-sm font-semibold text-white shadow-md hover:bg-stone-800 transition-all hover:scale-105"
            >
              <Sparkles className="h-4 w-4 text-amber-400" />
              立即注册创作
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
