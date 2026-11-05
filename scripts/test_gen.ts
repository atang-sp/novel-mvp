import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());
import { generateText } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { aiBaseURL, aiModel } from '../src/lib/ai-config';
import { getPromptProvider } from '../src/lib/prompts';
import { getStoryStarters, composeStoryPremise } from '../src/lib/story-starters';
import fs from 'fs';

async function run() {
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim();
  const client = createOpenAICompatible({
    name: 'opencode', apiKey, baseURL: aiBaseURL,
    headers: { 'User-Agent': 'novel-mvp-eval/0.1.0', 'x-opencode-session': 'test-gen-local' },
    transformRequestBody: body => typeof body.model === 'string' && body.model.startsWith('deepseek-')
      ? { ...body, thinking: { type: 'disabled' } } : body,
  });
  const model = client(aiModel);
  const prompts = getPromptProvider('zh');
  const starters = getStoryStarters('zh');
  
  // Pick the second starter: 家规森严
  const starter = starters[1];
  const premise = composeStoryPremise(starter.background, '', starter.opening, 'zh');
  
  let generatedText = "";
  console.log(`开始模拟 novel-mvp 生成: [${starter.title}]`);
  
  for (let stage = 1; stage <= 3; stage++) {
    console.log(`生成阶段 ${stage}...`);
    const stagePrompt = prompts.buildMultiStagePrompt({
      stage: stage as 1 | 2 | 3,
      premise,
      instruction: '重点描写拿出戒尺后的压迫感，谎言被拆穿的过程，以及主角心理防线的彻底崩溃。必须按照阶段核心红线执行。',
      context: generatedText,
      storyLength: 'short'
    });

    const { text: stageText } = await generateText({
      model: model as any,
      system: prompts.getSystemPrompt(),
      prompt: stagePrompt,
      temperature: 0.7,
    });
    
    generatedText += stageText + "\n\n";
  }
  
  fs.writeFileSync('test_output.md', generatedText, 'utf-8');
  console.log("完成! 已保存至 test_output.md");
}
run().catch(console.error);
