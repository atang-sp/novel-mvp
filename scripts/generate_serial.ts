import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { generateText, generateObject } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { aiBaseURL, aiModel } from '../src/lib/ai-config';
import { getPromptProvider } from '../src/lib/prompts';
import { getStoryStarters, composeStoryPremise } from '../src/lib/story-starters';
import { LorebookSchema, Lorebook } from '../src/lib/memory-schema';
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

const EVAL_JUDGE_PROMPT = `你是一个极其严苛、拥有极其敏锐的物理逻辑和文学审美的质检员。
文章的基础分为 100 分。请排查以下 9 条核心红线。

1. [缺乏铺垫与设定] (-15至-25分)
2. [逻辑与人体工学硬伤] (-15至-30分)
3. [回避光裸] (-15至-25分)
4. [脱裤太痛快/缺乏极致羞耻] (-20至-30分)
5. [心理描写单薄/行为降智] (-15至-25分)
6. [流水账报数与注水] (-15至-30分)
7. [文风油腻与霸总感] (-10至-20分)
8. [低俗与媚俗] (-30分以上)
9. [自我重复与复制粘贴] (-20至-30分)

请直接返回纯 JSON 对象：
{
  "base_score": 100,
  "evaluations": [
    { "rule": "规则名称", "violated": false, "detail": "...", "deduction": 0 }
  ],
  "final_score": 100,
  "feedback": "..."
}`;

const REVISION_PROMPT = `你是一个顶级的小说精修编辑。请根据裁判打分与扣分反馈，对小说全文进行精心修改。
必须严格解决所有的扣分项，尤其是逻辑硬伤、物理常识错误、或是描写不到位的地方。
保持原本出色的铺垫与氛围，仅针对扣分项进行深度重写和润色。绝对不能破坏核心基调。
请直接输出修改后的完整小说正文文本。`;

async function runSerialGeneration() {
  const numChapters = process.argv.includes('--chapters') 
    ? parseInt(process.argv[process.argv.indexOf('--chapters') + 1], 10) 
    : 2;

  const model = await getModel();
  const prompts = getPromptProvider('zh');
  const starters = getStoryStarters('zh');
  const starter = starters[0]; // late-reflection
  const premise = composeStoryPremise(starter.background, '', starter.opening, 'zh');

  console.log(`🚀 开始执行长线连载生成 (计划生成 ${numChapters} 章)...`);

  let currentLorebook: Lorebook = {
    world_rules: [],
    characters: {},
    unresolved_plot_points: [],
    latest_summary: ""
  };

  const statePath = path.join(process.cwd(), 'serial_state.json');
  const outputPath = path.join(process.cwd(), 'serial_output.md');
  
  if (fs.existsSync(statePath)) {
    console.log(`📖 发现已有记忆存档，正在读取...`);
    currentLorebook = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } else {
    fs.writeFileSync(outputPath, `# ${starter.title}\n\n`, 'utf8');
  }

  for (let ch = 1; ch <= numChapters; ch++) {
    console.log(`\n============================`);
    console.log(`📝 正在生成第 ${ch} 章...`);
    console.log(`============================`);

    const loreText = JSON.stringify(currentLorebook, null, 2);
    const priorSummary = currentLorebook.latest_summary;
    let generatedText = "";
    
    // Generate 3 Stages
    for (let stage = 1; stage <= 3; stage++) {
      console.log(`⏳ [第 ${ch} 章] 生成第 ${stage} 阶段...`);
      const instruction = ch === 1 
        ? '重点描写拿出戒尺后的压迫感，谎言被拆穿的过程，以及主角心理防线的彻底崩溃。'
        : '承接上一章的伤痛与规矩。如果在上一章挨过打，这一章主角必须表现出对痛楚的恐惧，可能面临新的任务考验或复盘。';

      const stagePrompt = prompts.buildMultiStagePrompt({
        stage: stage as 1|2|3,
        premise,
        instruction,
        context: generatedText,
        loreText: ch > 1 ? loreText : undefined,
        priorChapterSummary: ch > 1 ? priorSummary : undefined
      });

      const { text: stageText } = await generateText({
        model: model as any,
        system: prompts.getSystemPrompt(),
        prompt: stagePrompt,
        temperature: 0.7,
      });
      generatedText += stageText + "\n\n";
    }

    console.log(`✅ [第 ${ch} 章] 初稿生成完成，字数: ${generatedText.length}`);
    
    // Eval & Refine
    console.log(`⚖️ 正在进行首次裁判打分...`);
    let finalEvalJson;
    let attempts = 0;
    
    const { text: evalResultRaw } = await generateText({
      model: model as any, system: EVAL_JUDGE_PROMPT, prompt: `请打分：\n\n${generatedText}`, temperature: 0.1
    });

    try {
      let cleanJson = evalResultRaw.trim();
      if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7);
      if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3);
      if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3);
      finalEvalJson = JSON.parse(cleanJson.trim());
    } catch (e) {
      finalEvalJson = { final_score: 0, evaluations: [] };
    }

    const needsRevision = (evalData: any) => {
      if (evalData.final_score == null) return false;
      if (evalData.final_score < 85) return true;
      const criticalRules = ['逻辑与人体工学硬伤', '低俗与媚俗', '缺乏铺垫与设定', '流水账报数与注水', '自我重复与复制粘贴'];
      for (const v of evalData.evaluations || []) {
        if (v.violated && criticalRules.includes(v.rule)) return true;
      }
      return false;
    };

    while (needsRevision(finalEvalJson) && attempts < 2) {
      attempts++;
      console.log(`⚠️ 触发精修重写 (当前得分: ${finalEvalJson.final_score})，第 ${attempts} 次...`);
      
      const feedbackStr = (finalEvalJson.evaluations || []).filter((v: any) => v.violated).map((v: any) => `违反规则：${v.rule}\n扣分原因：${v.detail}`).join('\n\n');
      const revisionPrompt = `【当前文本】\n${generatedText}\n\n【扣分反馈】\n${feedbackStr}\n\n请修复上述问题并输出完整修订后文本。`;

      const { text: revisedTextRaw } = await generateText({
        model: model as any, system: REVISION_PROMPT, prompt: revisionPrompt, temperature: 0.5
      });
      generatedText = revisedTextRaw;

      const { text: newEvalRaw } = await generateText({
        model: model as any, system: EVAL_JUDGE_PROMPT, prompt: `请打分：\n\n${generatedText}`, temperature: 0.1
      });
      try {
        let cleanJson = newEvalRaw.trim();
        if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7);
        if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3);
        if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3);
        finalEvalJson = JSON.parse(cleanJson.trim());
      } catch (e) {
        break;
      }
    }

    console.log(`🏆 [第 ${ch} 章] 定稿！最终评分: ${finalEvalJson.final_score}`);

    // Update Memory
    console.log(`🧠 正在启动 MemoryJob 提取连载记忆...`);
    const memorySystemPrompt = prompts.getMemoryJobSystemPrompt();
    const memoryPrompt = prompts.buildMemoryJobPrompt({ outline: '', lore: loreText, sequence: ch, content: generatedText });
    
    const { text: memoryRaw } = await generateText({
      model: model as any,
      system: memorySystemPrompt,
      prompt: memoryPrompt,
    });
    
    let updatedLorebook;
    try {
      let cleanJson = memoryRaw.trim();
      if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7);
      if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3);
      if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3);
      updatedLorebook = JSON.parse(cleanJson.trim());
      // basic validation
      if (!updatedLorebook.characters) updatedLorebook.characters = {};
      if (!updatedLorebook.world_rules) updatedLorebook.world_rules = [];
      if (!updatedLorebook.unresolved_plot_points) updatedLorebook.unresolved_plot_points = [];
      if (!updatedLorebook.latest_summary) updatedLorebook.latest_summary = "摘要提取失败";
    } catch (e) {
      console.error("解析记忆 JSON 失败，保留原有记忆", memoryRaw);
      updatedLorebook = currentLorebook;
    }

    currentLorebook = updatedLorebook;
    fs.writeFileSync(statePath, JSON.stringify(currentLorebook, null, 2), 'utf8');
    fs.appendFileSync(outputPath, `## 第 ${ch} 章\n\n${generatedText}\n\n`, 'utf8');

    console.log(`💾 记忆提取完成并存盘。当前伤情状态: ${JSON.stringify(currentLorebook.characters)}`);
  }

  console.log(`\n🎉 连载生成完成！小说正文已追加至 ${outputPath}，状态保存至 ${statePath}`);
}

runSerialGeneration().catch(console.error);
