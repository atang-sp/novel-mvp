import StorySetupForm from './StorySetupForm'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import Link from 'next/link'

export default function NewStoryPage() {
  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-6">
        <Link href="/stories" className="text-sm text-stone-500 hover:text-stone-800">
          ← 返回列表
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>新建小说</CardTitle>
          <CardDescription>选好角色组合、风格和开场，就能写出第一章。也可以进入进阶创作，定制你的人物。</CardDescription>
        </CardHeader>
        <CardContent>
          <StorySetupForm />
        </CardContent>
      </Card>
    </div>
  )
}
