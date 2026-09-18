import { createStory } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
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
          <CardDescription>设定核心背景和人物，让 AI 为你开始创作。</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={createStory} className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="title">小说标题</Label>
              <Input id="title" name="title" placeholder="例如：月下禁区" required />
            </div>

            <div className="space-y-2">
              <Label htmlFor="premise">设定与大纲</Label>
              <Textarea
                id="premise"
                name="premise"
                placeholder="描述人物性格、关系、故事背景和你想看到的情节..."
                rows={6}
                required
              />
              <p className="text-xs text-stone-500">
                越详细的设定，AI 越能准确地把握人物关系和心理拉扯。
              </p>
            </div>

            <CreateStorySubmit />
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
