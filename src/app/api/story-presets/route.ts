import { getTagCategories } from '@/lib/tag-story-presets'
import { getQuickStoryPresets } from '@/lib/quick-story-presets'

export async function GET(request: Request) {
  const locale = new URL(request.url).searchParams.get('locale') || 'zh'
  if (!['zh', 'zh-TW', 'en', 'ja'].includes(locale)) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const presets = getQuickStoryPresets(locale)
  const labels = (items: { id: string; label: string }[]) => items.map(({ id, label }) => ({ id, label }))
  return Response.json({ pairings: labels(presets.pairings), styles: labels(presets.styles), elements: labels(presets.elements), tags: getTagCategories(locale).map(category => ({ ...category, options: labels(category.options) })) })
}
