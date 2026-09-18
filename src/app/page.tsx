import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

export default async function Home() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (user) {
    redirect('/stories')
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-24 bg-stone-50">
      <div className="max-w-xl text-center space-y-6">
        <h1 className="text-4xl font-bold tracking-tight text-stone-900">
          AI 小说生成器
        </h1>
        <p className="text-lg text-stone-600">
          极简、私密、流式续写的个人创作空间。
        </p>
        <div className="pt-4">
          <Link href="/login">
            <Button size="lg" className="w-full sm:w-auto">开始创作</Button>
          </Link>
        </div>
      </div>
    </main>
  )
}
