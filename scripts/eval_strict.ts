import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { evaluationRun } from './eval-run';
import { checkedEvaluationScore } from './eval-score';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { aiBaseURL, aiModel } from '../src/lib/ai-config';
import fs from 'fs';
import path from 'path';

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
文章的基础分为 100 分。你要根据以下红线规则进行严格审查，每发现一处违反，必须记录并扣分，违反得越多，扣分越重。大模型生成的文章几乎必定会踩雷，千万不要心慈手软！必须拿着放大镜找问题！

【严格扣分规则清单】

1. [逻辑硬伤] (-15至-30分)：出现违背物理常识、人体构造、或前后矛盾的描写。例如：“攥着拳头打手心”？“膝盖顶着桌沿”（怎么可能）？
2. [回避光裸] (-15至-30分)：没有明确写出“脱下内裤/底裤”、“光着屁股”受罚的细节；隔着衣服/内裤打；或者直接跳过了脱裤的过程，只要没写光裸暴露在空气中，就重扣！
3. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)：【极其重要，绝大部分AI都会在此翻车】主角在被要求脱去最后一层遮蔽物（内裤）时，绝不能只用“咬牙脱下”、“闭眼脱下”一笔带过！如果缺乏长时间的心理拉锯、没有死死攥着裤腰不放的被动与抗拒、没有指尖发白/浑身发抖的极致难堪，只要你觉得“脱得太容易、羞耻感没被逼到绝境”，就必须立刻扣 20 分以上！
4. [心理套路化] (-15至-25分)：人物一上来就痛哭流涕、毫无尊严地顺从认罚；全是“我错了”的套路词汇，缺乏“隐瞒 -> 嘴硬 -> 错愕 -> 妥协”的层次。
5. [文风油腻与注水] (-15至-25分)：霸总式发话、网文套路化、机械式数数（一、二、三...）、大段废话。

【输出要求】
请必须严格按照扣分制计算：final_score = base_score - 所有 deduction 的总和。
请直接返回纯 JSON 对象（不要用 Markdown \`\`\`json 格式包裹，只返回 JSON 本身），格式如下：
{
  "base_score": 100,
  "violations": [
    {
      "rule": "逻辑硬伤",
      "detail": "...",
      "deduction": 20
    }
  ],
  "final_score": 55,
  "feedback": "文章存在严重物理硬伤，且主角脱裤子时太痛快，羞耻感完全不到位，严重偏离训诫文核心，合计扣除 45 分，最终 55 分。"
}
`;

async function runEval() {
  const inputArg = process.argv.indexOf('--input');
  const reportPath = path.resolve(inputArg < 0 ? 'eval_report.json' : process.argv[inputArg + 1]);
  const data = JSON.parse(fs.readFileSync(reportPath, 'utf-8'));
  
  console.log("🚀 开始用极其严苛的新标准重新评估现有的 30 篇文章...");
  
  const run = evaluationRun('strict', data.length);
  const strictResults: unknown[] = [];
  try {
  const model = await getModel();
  
  for (const i of run.indices) {
    const text = data[i].generatedText;
    console.log(`\n⏳ 正在重新评估第 ${i+1}/${data.length} 篇...`);
    
    let evalJson: any;
    try {
      const { text: evalResultRaw } = await run.generate(i, 'strict-review', {
        model,
        system: EVAL_JUDGE_PROMPT,
        prompt: `请用最严厉的眼光打分，挑出它的毛病：\n\n${text}`,
        temperature: 0.1,
      });
      let cleanJson = evalResultRaw.trim();
      if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7);
      if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3);
      if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3);
      evalJson = checkedEvaluationScore(JSON.parse(cleanJson.trim()), 'strict');
    } catch (e) {
      console.error("Strict review failed; the selected sample is retained.");
      evalJson = { error: "Failed to parse judge output", final_score: 0, violations: [] };
    }
    
    console.log(`原最终得分: ${data[i].finalScores.final_score} -> 严苛版得分: ${evalJson.final_score}`);
    
    strictResults.push({
      sampleIndex: i,
      contentSha256: run.hash(text),
      testCase: data[i].testCase,
      original_final_score: data[i].finalScores.final_score,
      strict_score: evalJson.final_score,
      violations: evalJson.violations,
      feedback: evalJson.feedback,
      error: evalJson.error
    });
    run.write(strictResults);
  }
  
  run.finish(true);
  } catch { run.write(strictResults); run.finish(false); process.exitCode = 1; }
  console.log("\n✅ 严苛评估完成！");
}

runEval().catch(() => { console.error("Strict evaluation preflight failed. Check arguments and private provider configuration."); process.exitCode = 1; });
