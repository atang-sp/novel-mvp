import 'server-only'

import { generateText } from 'ai'
import { z } from 'zod'
import { getAiModel } from '@/lib/ai-provider'
import { acquireAiSlot } from '@/lib/ai-throttle'
import type { WorldRule } from '@/lib/serial-continuity'

const WorldRulesResponseSchema = z.object({
  rules: z.array(z.object({
    id: z.string().min(1).max(80),
    rule: z.string().min(1).max(500),
  })).max(20),
})

const EXTRACTION_SYSTEM: Record<string, string> = {
  zh: '你是一个小说设定分析师。从作者提供的故事设定/背景中提取影响全书的世界观规则、人际约束和创作契约。仅输出 JSON，不要 Markdown。',
  'zh-TW': '你是一個小說設定分析師。從作者提供的故事設定/背景中提取影響全書的世界觀規則、人際約束和創作契約。僅輸出 JSON，不要 Markdown。',
  en: 'You are a story-setting analyst. Extract world rules, relationship constraints, and narrative contracts from the author\'s premise/background that apply throughout the entire novel. Output JSON only, no Markdown.',
  ja: 'あなたは小説設定アナリストです。著者が提供した設定/背景から、全編を通して適用される世界観ルール・人間関係の制約・物語上の契約を抽出してください。JSONのみ出力、Markdownは不要。',
}

const EXTRACTION_PROMPT: Record<string, string> = {
  zh: `分析以下故事设定，提取对全书持续生效的规则/约束/契约。
提取目标：
- 世界观核心规则（如"管教关系是契约性质的，非霸凌""家法不可违抗"）
- 人物关系约束（如"表面上下级，实际是私人管教关系""主角必须服从"）
- 明确的写作禁忌或要求（如"不能出现魔法""必须保持第一人称"）
- 场景/环境恒定规则（如"故事发生在封闭校园""只有夜间可以外出"）

不要提取：
- 单次事件描述
- 角色外貌/性格（这些放角色卡）
- 情节预告

输出 JSON 格式：{"rules": [{"id": "rule:简短英文标识", "rule": "规则描述"}]}
如果没有可提取的规则，输出 {"rules": []}`,
  'zh-TW': `分析以下故事設定，提取對全書持續生效的規則/約束/契約。
提取目標：
- 世界觀核心規則
- 人物關係約束
- 明確的寫作禁忌或要求
- 場景/環境恆定規則

不要提取：
- 單次事件描述
- 角色外貌/性格
- 情節預告

輸出 JSON 格式：{"rules": [{"id": "rule:簡短英文標識", "rule": "規則描述"}]}
如果沒有可提取的規則，輸出 {"rules": []}`,
  en: `Analyze the following story setting and extract rules/constraints/contracts that apply throughout the entire novel.
Extract:
- Core world rules
- Relationship constraints between characters
- Explicit writing prohibitions or requirements
- Persistent environmental/scene rules

Do NOT extract:
- One-time event descriptions
- Character appearance/personality
- Plot foreshadowing

Output JSON: {"rules": [{"id": "rule:short-english-id", "rule": "rule description"}]}
If no rules can be extracted, output {"rules": []}`,
  ja: `以下の物語設定を分析し、全編を通して有効なルール/制約/契約を抽出してください。
抽出対象：
- 世界観の核心ルール
- 人物関係の制約
- 明確な執筆禁忌または要件
- シーン/環境の恒常ルール

抽出しないもの：
- 一回限りのイベント
- キャラクターの外見/性格
- プロット予告

JSON形式で出力：{"rules": [{"id": "rule:短い英語ID", "rule": "ルール説明"}]}
抽出可能なルールがない場合は {"rules": []} を出力`,
}

function normalizeLocale(locale: string): string {
  if (locale === 'zh-TW') return 'zh-TW'
  if (locale === 'ja') return 'ja'
  if (locale === 'en') return 'en'
  return 'zh'
}

export async function extractWorldRules(
  premise: string,
  background: string,
  locale: string,
): Promise<WorldRule[]> {
  const text = [premise, background].filter(Boolean).join('\n\n').trim()
  if (text.length < 20) return []

  const loc = normalizeLocale(locale)
  const system = EXTRACTION_SYSTEM[loc]
  const userPrompt = `${EXTRACTION_PROMPT[loc]}\n\n[故事设定]\n${text.slice(0, 6000)}`

  let release: (() => void) | undefined
  try {
    release = await acquireAiSlot(8000)
    const { model } = await getAiModel({ purpose: 'summarize', reasoning: 'off' })
    const { text: responseText } = await generateText({
      model,
      system,
      prompt: userPrompt,
      temperature: 0.3,
      maxOutputTokens: 2000,
    })

    const cleaned = responseText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
    const match = cleaned.match(/\{[\s\S]*\}/)
    if (!match) return []

    const parsed = WorldRulesResponseSchema.safeParse(JSON.parse(match[0]))
    if (!parsed.success) return []

    return parsed.data.rules.map(r => ({
      id: r.id,
      rule: r.rule,
      source: 'premise' as const,
    }))
  } catch (error) {
    console.error('[world-rules-extraction] Failed to extract world rules', error instanceof Error ? error.message : error)
    return []
  } finally {
    release?.()
  }
}
