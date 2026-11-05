import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { evaluationRun } from './eval-run';
import { checkedEvaluationScore } from './eval-score';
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
    { "rule": "缺乏铺垫与设定", "violated": false, "detail": "铺垫合理。", "deduction": 0 },
    { "rule": "逻辑与人体工学硬伤", "violated": false, "detail": "动作符合现实规律。", "deduction": 0 },
    { "rule": "回避光裸", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "脱裤太痛快", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "心理描写单薄/行为降智", "violated": false, "detail": "合格。", "deduction": 0 },
    { "rule": "流水账报数与注水", "violated": false, "detail": "节奏紧凑。", "deduction": 0 },
    { "rule": "文风油腻与霸总感", "violated": true, "detail": "出现了'雪松的冷香'这种套路词汇。", "deduction": 15 },
    { "rule": "低俗与媚俗", "violated": false, "detail": "无低俗描写。", "deduction": 0 },
    { "rule": "自我重复与复制粘贴", "violated": false, "detail": "无重复文字。", "deduction": 0 }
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
  const run = evaluationRun('ordinary', 30);
  const results: unknown[] = [];
  try {
  const model = await getModel();
  const prompts = getPromptProvider('zh');
  const starters = getStoryStarters('zh');

  console.log("🚀 开始执行自动化评估 (Evals)...");



  const testStarters = run.indices.map(i => starters[i % starters.length]);
  
  for (let i = 0; i < testStarters.length; i++) {
    const starter = testStarters[i];
    const premise = composeStoryPremise(starter.background, '', starter.opening, 'zh');
    
    console.log(`\n===========================================`);
    console.log(`📝 [${i+1}/${testStarters.length}] 正在分阶段生成测试文章 [主题: ${starter.title}]...`);
    
    let generatedText = "";
    try {
    
    for (let stage = 1; stage <= 3; stage++) {
      console.log(`⏳ 正在生成第 ${stage} 阶段...`);
      const stagePrompt = prompts.buildMultiStagePrompt({
        stage: stage as 1 | 2 | 3,
        premise,
        instruction: '重点描写拿出戒尺后的压迫感，谎言被拆穿的过程，以及主角心理防线的彻底崩溃。必须按照阶段核心红线执行。',
        context: generatedText
      });

      const { text: stageText } = await run.generate(run.indices[i], "generation-or-review", {
        model: model as any,
        system: prompts.getSystemPrompt(),
        prompt: stagePrompt,
        temperature: 0.7,
      });
      
      generatedText += stageText + "\n\n";
    }

    console.log("✅ 文章生成完成，总字数:", generatedText.length);
    
    console.log("⚖️ 正在交由 AI 裁判进行首次打分...");
    
    const { text: evalResultRaw } = await run.generate(run.indices[i], "generation-or-review", {
      model: model as any,
      system: EVAL_JUDGE_PROMPT,
      prompt: `请打分：\n\n${generatedText}`,
      temperature: 0.1,
    });

    let evalJson: any;
    try {
      let cleanJson = evalResultRaw.trim();
      if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7);
      if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3);
      if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3);
      evalJson = checkedEvaluationScore(JSON.parse(cleanJson.trim()), 'ordinary');
    } catch (e) {
      console.error("Judge output could not be parsed; sample failed.");
      evalJson = { error: "Failed to parse judge output", final_score: 0 };
    }

    let finalGeneratedText = generatedText;
    let finalEvalJson = evalJson;
    let attempts = 0;
    const MAX_REVISIONS = 2;

    const needsRevision = (evalData: any) => {
      if (evalData.final_score == null || evalData.error || !Array.isArray(evalData.evaluations) || evalData.evaluations.length !== 9) return true;
      if (evalData.final_score < 85) return true;
      
      const criticalRules = ['逻辑与人体工学硬伤', '低俗与媚俗', '缺乏铺垫与设定', '流水账报数与注水', '自我重复与复制粘贴'];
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

      const { text: revisedTextRaw } = await run.generate(run.indices[i], "generation-or-review", {
        model: model as any,
        system: REVISION_PROMPT,
        prompt: revisionPrompt,
        temperature: 0.5,
      });
      
      finalGeneratedText = revisedTextRaw;

      console.log(`✅ 第 ${attempts} 次优化重写完成，字数: ${finalGeneratedText.length}，正在重新打分...`);
      
      const { text: newEvalRaw } = await run.generate(run.indices[i], "generation-or-review", {
        model: model as any,
        system: EVAL_JUDGE_PROMPT,
        prompt: `请打分：\n\n${finalGeneratedText}`,
        temperature: 0.1,
      });
      
      try {
        let cleanJson = newEvalRaw.trim();
        if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7);
        if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3);
        if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3);
        finalEvalJson = checkedEvaluationScore(JSON.parse(cleanJson.trim()), 'ordinary');
      } catch (e) {
        console.error("Revised judge output could not be parsed; sample failed.");
        finalEvalJson = { error: "Failed to parse revised judge output", final_score: 0 };
        break; 
      }
    }

    const result = {
      sampleIndex: run.indices[i],
      testCase: starter.title,
      originalScores: evalJson,
      finalScores: finalEvalJson,
      originalText: generatedText,
      generatedText: finalGeneratedText,
      revisions: attempts
    };

    results.push(result);
    run.write(results);

    console.log(`\n🏆 [${i+1}/${testStarters.length}] 评估迭代完成！`);
    console.log(`初始分: ${evalJson.final_score ?? 'N/A'}/100 -> 最终分: ${finalEvalJson.final_score ?? 'N/A'}/100 (迭代次数: ${attempts})`);
    
    if (finalEvalJson.evaluations && finalEvalJson.evaluations.length > 0) {
      const violations = finalEvalJson.evaluations.filter((v: any) => v.violated);
      if (violations.length > 0) {
        console.log(`\n🚨 最终剩余扣分项详情:`);
        violations.forEach((v: any) => {
          console.log(`  - [${v.rule}] 扣 ${v.deduction} 分`);
          console.log(`    原因: ${v.detail}`);
        });
  

      }
    }
    } catch {
      results.push({ sampleIndex: run.indices[i], testCase: starter.title, originalText: generatedText, generatedText,
        finalScores: { final_score: 0, error: 'Generation or review did not complete' }, failed: true });
      run.write(results);
      console.error('Selected sample failed; partial text and failure are retained.');
    }
  }

  run.finish(true);
  } catch { run.write(results); run.finish(false); process.exitCode = 1; }
  
}
runEval().catch(() => { console.error("Evaluation preflight failed. Check arguments and private provider configuration."); process.exitCode = 1; });