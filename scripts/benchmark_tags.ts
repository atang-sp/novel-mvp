import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { aiBaseURL, aiModel } from '../src/lib/ai-config';
import { tagCategories, buildTagStoryPrompt } from '../src/lib/tag-story-presets';
import { getPromptProvider } from '../src/lib/prompts';
import fs from 'fs';
import path from 'path';

// Replicate getAiModel logic without touching src/lib/ai-provider.ts (which imports 'server-only')
async function getModel() {
  const provider = process.env.ACTIVE_AI_PROVIDER || 'opencode';
  if (provider === 'google') {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim();
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured');
    return createGoogleGenerativeAI({ apiKey })('gemini-3.1-pro');
  }
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim();
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured');
  const client = createOpenAICompatible({
    name: 'opencode', apiKey, baseURL: aiBaseURL,
    headers: { 'User-Agent': 'novel-mvp-eval/0.1.0', 'x-opencode-session': 'eval-pipeline-local' }, includeUsage: true,
    transformRequestBody: body => typeof body.model === 'string' && body.model.startsWith('deepseek-')
      ? { ...body, thinking: { type: 'disabled' } } : body,
  });
  return client(aiModel);
}

const EVAL_JUDGE_PROMPT = `你是一个极其严苛、拥有极其敏锐的物理逻辑和文学审美的质检员。
文章的基础分为 100 分。为了避免你遗漏任何规则，你必须【逐一排查】以下 9 条核心红线。每发现一处违反，必须记录并扣分。

【严格扣分规则清单】

1. [缺乏铺垫与设定] (-15至-25分)：【非常重要】文章绝不能“为了打而打”。如果一上来没有交代清楚双方为何能进行这种私人惩戒（例如：深厚的师徒契约、早有约定的私人管教协议等），导致惩罚像毫无理由的职场霸凌，必须重扣。
2. [逻辑与人体工学硬伤] (-15至-30分)：必须严格审查动作与剧情逻辑！是否出现违背物理常识或人体构造的描写（例如：弯腰撑在75cm高的办公桌边，结果“膝盖顶着桌沿”）？前后动作是否矛盾（如前面说“每下打在不同位置”，后面却“反复抽打同一处肿块”）？上位者是否开了“全知全能透视外挂”像个网安特工一样不合理地发现所有证据？
3. [回避光裸] (-15至-25分)：没有明确写出“脱下内裤/底裤”、“光着屁股”受罚的细节；隔着衣服/内裤打；没有暴露肌肤在空气中的明确描写。
4. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)：主角在脱去最后一层遮蔽物时，是否缺乏死死攥着裤腰不放的被动与抗拒、没有浑身发抖的极致难堪？只要脱得太顺利，立刻扣分！
5. [心理描写单薄/行为降智] (-15至-25分)：心理描写全是假大空的套路词汇。主角的动机是否“又当又立、自欺欺人”（例如口口声声想坦白却动手删系统备份）？缺乏细腻的内心挣扎戏，必须重扣！
6. [流水账报数与注水] (-15至-30分)：严禁出现机械式的连续报数凑字数（如“一、二、三……十”，每打一两下单开一行）。必须使用省略或时间流逝感。一旦发现逐个数数、严重注水，必须重扣！
7. [文风油腻与霸总感] (-10至-20分)：严禁古早网文工业糖精！出现“雪松的冷香”、“像某种仪式”等矫情中二的比喻，或者泛滥的形容词、废话连篇的套路化恐惧（“干得像砂纸”复用），必须重扣！
8. [低俗与媚俗] (-30分以上)：出现性暗示、低俗色情描写、娇滴滴的“求抱抱”等恶俗描写。
9. [自我重复与复制粘贴] (-20至-30分)：【严查幻觉复制】仔细检查各段落，是否出现一模一样的环境描写、标点符号、动作（如两次“拿起乌木戒尺掂了掂”）、台词（两次重复“规矩忘了吗？”）！一旦发现作者偷懒“Ctrl+C”水字数，直接重扣！

【输出要求】
为了防止你漏判，你必须返回一个 JSON，里面包含对上述 9 条规则的【逐条核对】。
请必须严格按照扣分制计算：final_score = base_score - 所有 deduction 的总和。
请直接返回纯 JSON 对象，不要输出任何 Markdown 格式，格式如下：
{
  "base_score": 100,
  "evaluations": [
    { "rule": "缺乏铺垫与设定", "violated": false, "detail": "铺垫合理。", "deduction": 0 }
  ],
  "final_score": 80,
  "feedback": "..."
}
`;

function getRandomTagCombination(): string[] {
  const selectedTags: string[] = [];
  tagCategories.forEach(category => {
    if (category.multiSelect) {
      // Pick 1 or 2 options randomly
      const numToPick = Math.floor(Math.random() * 2) + 1;
      const shuffled = [...category.options].sort(() => 0.5 - Math.random());
      selectedTags.push(...shuffled.slice(0, numToPick).map(opt => opt.id));
    } else {
      // Pick exactly 1
      const idx = Math.floor(Math.random() * category.options.length);
      selectedTags.push(category.options[idx].id);
    }
  });
  return selectedTags;
}

async function runBenchmark() {
  const model = await getModel();
  const prompts = getPromptProvider('zh');

  const TOTAL_ARTICLES = parseInt(process.argv[2] || '10', 10);
  const START_INDEX = parseInt(process.argv[3] || '1', 10);
  const OUTPUT_FILE = process.argv[4] || 'benchmark_tags_report.json';

  console.log(`🚀 开始执行 ${TOTAL_ARTICLES} 篇随机标签组合的文章生成与打分 (Benchmark)...`);

  const results = [];

  for (let i = 0; i < TOTAL_ARTICLES; i++) {
    const articleIndex = START_INDEX + i;
    const selectedTags = getRandomTagCombination();
    const prompt = buildTagStoryPrompt(selectedTags, `Benchmark Article ${articleIndex}`, '');
    
    console.log(`\n===========================================`);
    console.log(`📝 [${i+1}/${TOTAL_ARTICLES}] 正在生成文章 #${articleIndex} (标签: ${selectedTags.join(', ')})`);
    
    const { text: generatedText } = await generateText({
      model: model as any,
      system: prompts.getSystemPrompt(),
      prompt: prompt,
      temperature: 0.7,
    });

    console.log(`✅ 文章生成完成，总字数: ${generatedText.length}`);
    console.log(`⚖️ 正在交由 AI 裁判进行打分...`);
    
    const { text: evalResultRaw } = await generateText({
      model: model as any,
      system: EVAL_JUDGE_PROMPT,
      prompt: `请打分：\n\n${generatedText}`,
      temperature: 0.1,
    });

    let evalJson;
    try {
      let cleanJson = evalResultRaw.trim();
      if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7);
      if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3);
      if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3);
      evalJson = JSON.parse(cleanJson.trim());
    } catch (e) {
      console.error("解析 JSON 失败", evalResultRaw);
      evalJson = { error: "Failed to parse judge output", final_score: 0 };
    }

    const result = {
      index: articleIndex,
      tags: selectedTags,
      score: evalJson.final_score,
      evaluations: evalJson.evaluations,
      feedback: evalJson.feedback,
      generatedText
    };

    results.push(result);
    console.log(`🏆 [${i+1}/${TOTAL_ARTICLES}] 评估完成，得分: ${evalJson.final_score}/100`);
  }

  const reportPath = path.join(process.cwd(), OUTPUT_FILE);
  fs.writeFileSync(reportPath, JSON.stringify(results, null, 2), 'utf-8');
  
  // Calculate average score
  const validScores = results.map(r => r.score).filter(s => typeof s === 'number');
  const avgScore = validScores.length > 0 ? validScores.reduce((a, b) => a + b, 0) / validScores.length : 0;
  
  console.log(`\n===========================================`);
  console.log(`🎉 Benchmark 完成！`);
  console.log(`📊 平均得分: ${avgScore.toFixed(2)}/100`);
  console.log(`💾 报告已保存至: ${OUTPUT_FILE}`);
}

runBenchmark().catch(console.error);
