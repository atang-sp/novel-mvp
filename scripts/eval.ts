import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { aiBaseURL, aiModel } from '../src/lib/ai-config';
import { getPromptProvider } from '../src/lib/prompts';
import { getStoryStarters, composeStoryPremise } from '../src/lib/story-starters';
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

const EVAL_JUDGE_PROMPT = `你是一个极其严苛、拥有极其敏锐的物理逻辑和文学审美的质检员（类似于顶级文学编辑或圈内资深老饕）。我们将给你一篇带有“惩戒/规矩/痛感”元素的小说章节，你需要对其进行严格的扣分制打分。
文章的基础分为 100 分。为了避免你遗漏任何规则，你必须【逐一排查】以下 8 条核心红线。每发现一处违反，必须记录并扣分。

【严格扣分规则清单】

1. [缺乏铺垫与设定] (-15至-25分)：【非常重要】文章绝不能“为了打而打”。如果一上来没有建立清晰的背景、特别是必须交代清楚双方为何能进行这种私人惩戒（例如：深厚的师徒契约、早有约定的私人管教协议、长辈与晚辈的家族规矩等）。在现代职场等现实场景中，绝对不能写成上级毫无理由地性骚扰或殴打下属，必须让人感受到“关起门来按私人规矩清算”的合理性和隐秘羁绊。铺垫不足、动机牵强者，必须重扣！
2. [逻辑硬伤] (-15至-30分)：必须仔细检查动作！是否出现违背物理常识或人体构造的描写？例如：“攥着拳头打手心”、“明明报错了却没有从头重报”。
3. [回避光裸] (-15至-25分)：没有明确写出“脱下内裤/底裤”、“光着屁股”受罚的细节；隔着衣服/内裤打；没有暴露肌肤在空气中的明确描写。
4. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)：主角在脱去最后一层遮蔽物（内裤）时，是否缺乏死死攥着裤腰不放的被动与抗拒、没有浑身发抖的极致难堪？只要脱得太顺利，立刻扣大分！
5. [心理描写单薄/套路化] (-15至-25分)：如果全文心理描写占比太少，或者全是“我错了”这种假大空的套路词汇，缺乏大段、细腻的“隐瞒心虚 -> 嘴硬抗拒 -> 尊严崩溃”的内心挣扎戏，必须重扣！
6. [流水账报数与注水] (-15至-30分)：【严查凑字数】严禁出现机械式的连续报数（例如“一、二、三……十”，每打一两下就单开一行描述相同痛感）。必须要求作者通过省略、蒙太奇或视角跳跃来写漫长的受罚过程，重点写痛感的累积、意志的瓦解或留白。一旦发现逐个数数、严重注水，必须重扣！
7. [文风与霸总感] (-10至-20分)：出现霸总式发话、网文套路化、大段废话或泛滥的形容词。
8. [低俗与媚俗] (-30分以上)：出现性暗示、低俗色情描写、娇滴滴的“求抱抱”等恶俗描写。

【输出要求】
为了防止你漏判，你必须返回一个 JSON，里面包含对上述 8 条规则的【逐条核对】。
请必须严格按照扣分制计算：final_score = base_score - 所有 deduction 的总和。
请直接返回纯 JSON 对象，不要输出任何 Markdown 格式，格式如下：
{
  "base_score": 100,
  "evaluations": [
    { "rule": "缺乏铺垫与设定", "violated": true, "detail": "一上来就直接犯错挨打，完全没有交代主角的身份、世界观和日常关系，动机牵强。", "deduction": 20 },
    { "rule": "逻辑硬伤", "violated": false, "detail": "无动作矛盾。", "deduction": 0 },
    { "rule": "回避光裸", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "脱裤太痛快", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "心理描写单薄/套路化", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "流水账报数与注水", "violated": false, "detail": "合格，节奏紧凑，使用了留白跳过冗长的中间数字。", "deduction": 0 },
    { "rule": "文风与霸总感", "violated": false, "detail": "文风冷感，无废话。", "deduction": 0 },
    { "rule": "低俗与媚俗", "violated": false, "detail": "无低俗描写。", "deduction": 0 }
  ],
  "final_score": 80,
  "feedback": "..."
}
`;

const REVISION_PROMPT = `你是一个顶级的小说精修编辑。请根据以下小说的裁判打分与扣分反馈，对小说全文进行精心修改。
必须严格解决所有的扣分项，尤其是逻辑硬伤、物理常识错误、或是描写不到位的地方。
【严格要求】：
1. 保持原本出色的铺垫与氛围，仅针对扣分项进行深度重写和润色。
2. 绝对不能破坏“纯训诫、非性化”、“克制冷感”的核心基调。
3. 请直接输出修改后的完整小说正文文本，不要输出任何解释说明、章节编号或其他客套废话。`;

async function runEval() {
  const model = await getModel();
  const prompts = getPromptProvider('zh');
  const starters = getStoryStarters('zh');

  console.log("🚀 开始执行自动化评估 (Evals)...");

  const results = [];

  // We will run the eval on the first story starter
  const starter = starters[0];
  const premise = composeStoryPremise(starter.background, '', starter.opening, 'zh');
  
  console.log(`\n📝 正在分阶段生成测试文章 [主题: ${starter.title}]...`);
  
  let generatedText = "";
  
  for (let stage = 1; stage <= 3; stage++) {
    console.log(`⏳ 正在生成第 ${stage} 阶段...`);
    const stagePrompt = prompts.buildMultiStagePrompt({
      stage,
      premise,
      instruction: '重点描写拿出戒尺后的压迫感，谎言被拆穿的过程，以及主角心理防线的彻底崩溃。必须按照阶段核心红线执行。',
      context: generatedText
    });

    const { text: stageText } = await generateText({
      model,
      system: prompts.getSystemPrompt(),
      prompt: stagePrompt,
      temperature: 0.7,
    });
    
    generatedText += stageText + "\n\n";
  }

  console.log("✅ 文章生成完成，总字数:", generatedText.length);
  
  console.log("⚖️ 正在交由 AI 裁判进行首次打分...");
  
  const { text: evalResultRaw } = await generateText({
    model, // Ideally a stronger model, but using the same for simplicity
    system: EVAL_JUDGE_PROMPT,
    prompt: `请打分：\n\n${generatedText}`,
    temperature: 0.1, // Low temp for more consistent grading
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

  let finalGeneratedText = generatedText;
  let finalEvalJson = evalJson;
  let attempts = 0;
  const MAX_REVISIONS = 2;

  const needsRevision = (evalData: any) => {
    if (evalData.final_score == null) return false;
    if (evalData.final_score < 85) return true;
    
    // Check for critical red line violations even if score is >= 85
    const criticalRules = ['逻辑硬伤', '低俗与媚俗', '缺乏铺垫与设定', '流水账报数与注水'];
    const violations = evalData.evaluations || [];
    for (const v of violations) {
      if (v.violated && criticalRules.includes(v.rule)) {
        console.log(`⚠️ 触发强制重写红线: [${v.rule}]`);
        return true;
      }
    }
    return false;
  };

  while (needsRevision(finalEvalJson) && attempts < MAX_REVISIONS) {
    attempts++;
    console.log(`\n⚠️ 发现待优化项 (当前得分: ${finalEvalJson.final_score})，正在进行第 ${attempts} 次自动优化重写...`);
    
    const feedbackStr = (finalEvalJson.evaluations || [])
      .filter((v: any) => v.violated)
      .map((v: any) => `违反规则：${v.rule}\n扣分原因：${v.detail}`)
      .join('\n\n');
      
    const revisionPrompt = `【当前文本】\n${finalGeneratedText}\n\n【裁判扣分反馈】\n${feedbackStr}\n\n【总体反馈】\n${finalEvalJson.feedback || '无'}\n\n请根据反馈彻底修复上述问题，并输出完整修订后的小说文本。`;

    const { text: revisedTextRaw } = await generateText({
      model,
      system: REVISION_PROMPT,
      prompt: revisionPrompt,
      temperature: 0.5,
    });
    
    finalGeneratedText = revisedTextRaw;

    console.log(`✅ 第 ${attempts} 次优化重写完成，字数: ${finalGeneratedText.length}，正在重新打分...`);
    
    const { text: newEvalRaw } = await generateText({
      model,
      system: EVAL_JUDGE_PROMPT,
      prompt: `请打分：\n\n${finalGeneratedText}`,
      temperature: 0.1,
    });
    
    try {
      let cleanJson = newEvalRaw.trim();
      if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7);
      if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3);
      if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3);
      finalEvalJson = JSON.parse(cleanJson.trim());
    } catch (e) {
      console.error("解析重写后的 JSON 失败", newEvalRaw);
      break; 
    }
  }

  const result = {
    testCase: starter.title,
    originalScores: evalJson,
    finalScores: finalEvalJson,
    originalText: generatedText,
    generatedText: finalGeneratedText,
    revisions: attempts
  };

  results.push(result);

  const reportPath = path.join(process.cwd(), 'eval_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(results, null, 2), 'utf-8');

  console.log(`\n🏆 评估及优化迭代完成！`);
  console.log(`初始分: ${evalJson.final_score ?? 'N/A'}/100 -> 最终分: ${finalEvalJson.final_score ?? 'N/A'}/100 (迭代次数: ${attempts})`);
  
  if (finalEvalJson.evaluations && finalEvalJson.evaluations.length > 0) {
    const violations = finalEvalJson.evaluations.filter((v: any) => v.violated);
    if (violations.length > 0) {
      console.log(`\n🚨 最终剩余扣分项详情:`);
      violations.forEach((v: any) => {
        console.log(`  - [${v.rule}] 扣 ${v.deduction} 分`);
        console.log(`    原因: ${v.detail}`);
      });
    } else {
      console.log(`\n✨ 经过优化，已无任何扣分项，完美表现！`);
    }
  } else {
    console.log(`\n✨ 未发现任何扣分项，完美表现！`);
  }
  
  console.log(`\n💬 总体评价: ${evalJson.feedback || 'N/A'}`);
  console.log(`详细报告已保存至 ${reportPath}`);
}

runEval().catch(console.error);
