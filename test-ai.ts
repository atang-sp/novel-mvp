import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { getAiModel } from './src/lib/ai-provider';

async function main() {
  console.log(process.env.ACTIVE_AI_PROVIDER)
  try {
    const { model } = await getAiModel()
    console.log("Model loaded successfully")
  } catch (e) {
    console.error(e)
  }
}
main()
