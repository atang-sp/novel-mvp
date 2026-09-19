import { login, signup } from './actions'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export default function LoginPage({ searchParams }: { searchParams: { error?: string; message?: string } }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-50 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">欢迎</CardTitle>
          <CardDescription>使用邮箱登录或注册账号</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">邮箱</Label>
              <Input id="email" name="email" type="email" placeholder="m@example.com" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">密码</Label>
              <Input id="password" name="password" type="password" required />
            </div>

            {/* 邀请码仅注册时需要填写 */}
            <div className="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3">
              <Label htmlFor="invite_code" className="text-sm font-medium text-stone-700">
                邀请码
                <span className="ml-1 text-xs font-normal text-stone-400">（仅注册时需要）</span>
              </Label>
              <Input
                id="invite_code"
                name="invite_code"
                type="text"
                placeholder="NOVEL-2026-XXXX"
                className="font-mono uppercase tracking-wider"
                autoComplete="off"
              />
            </div>

            {searchParams?.error && (
              <p role="alert" className="text-sm text-red-500">{searchParams.error}</p>
            )}
            {searchParams?.message && (
              <p role="status" className="text-sm text-stone-600">{searchParams.message}</p>
            )}
            <div className="flex flex-col gap-2 pt-2">
              <button formAction={login} className="inline-flex h-9 items-center justify-center rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-stone-50 shadow transition-colors hover:bg-stone-900/90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-950">
                登录
              </button>
              <button formAction={signup} className="inline-flex h-9 items-center justify-center rounded-md border border-stone-200 bg-white px-4 py-2 text-sm font-medium shadow-sm transition-colors hover:bg-stone-100 hover:text-stone-900 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-950">
                注册（需要邀请码）
              </button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
