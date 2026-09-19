export default function Footer() {
  return (
    <footer className="w-full border-t border-stone-200/60 bg-[#faf9f6] py-8 text-stone-500 text-xs mt-auto">
      <div className="mx-auto flex max-w-5xl flex-col sm:flex-row items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-2">
          <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="font-medium text-stone-700">DeepSeek-V4 模型服务运行中</span>
          <span className="text-stone-300">·</span>
          <span>长篇多章连贯创作</span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-stone-400">
          <span>原子级防丢稿</span>
          <span>·</span>
          <span>余额失败自动退还</span>
          <span>·</span>
          <span>© 2026 墨韵 AI</span>
        </div>
      </div>
    </footer>
  )
}
