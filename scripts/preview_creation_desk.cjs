const esbuild = require('esbuild');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

(async () => {
  console.log('Bundling ReaderClient with esbuild...');
  const bundle = await esbuild.build({
    stdin: {
      contents: `
        import React, { useEffect } from 'react';
        import { createRoot } from 'react-dom/client';
        import Reader from './src/app/[locale]/stories/[id]/ReaderClient';

        const initial = [
          { id: "ch-1", sequence: 1, title: "第1章：迟到的规矩", content: "乌木戒尺在掌心轻击三下。林晚咬着唇，双手死死攥紧衣角，指节发白。'规矩你很清楚。'低沉的声音在书房里响起，不容置疑。" },
          { id: "ch-2", sequence: 2, title: "第2章：书房复盘", content: "臀腿交界处的钝痛还在隐隐发作。他站在书桌前，连站立都不敢完全将重心后移，生怕牵扯到下午留下的红肿伤情。" }
        ];

        const initialDraft = {
          id: "draft-3",
          sequence: 3,
          prompt: "承接第2章伤情，进入书房接受责打前的复盘与训诫",
          content: "书房里的静寂像凝固的铅水。林晚低着头，双膝微微颤抖，下午被戒尺抽责处因裤料的摩擦而火辣辣地刺痛。他伸手试图解开皮带，手指却抖得连卡扣都拨不开。那双冷冽的眼眸正居高临下地注视着他，乌木戒尺在指尖轻转，发出沉闷的破空微响。",
          cloudRevision: 1,
          deviceId: "preview-device",
          localDirty: true
        };

        localStorage.setItem('novel-draft:demo-story-id', JSON.stringify(initialDraft));

        function PreviewApp() {
          useEffect(() => {
            // Auto trigger critic panel
            const timer = setTimeout(() => {
              const btn = document.getElementById('critic-toggle-btn');
              if (btn) btn.click();
            }, 600);
            return () => clearTimeout(timer);
          }, []);

          return (
            <div className="max-w-3xl mx-auto pt-6 px-4">
              <h1 className="text-3xl font-bold text-center mb-8 text-stone-900">
                《迟来的惩戒与长线规矩》
              </h1>
              <Reader
                storyId="demo-story-id"
                title="《迟来的惩戒与长线规矩》"
                initialSegments={initial}
                initialCloudDraft={initialDraft}
                premise="严厉的家族规矩契约，主角因犯错在书房接受分阶段的私人惩戒与心理复盘。"
                initAutoStart={false}
                initialChapter={3}
              />
            </div>
          );
        }

        const container = document.getElementById('root');
        const rootElem = createRoot(container);
        rootElem.render(<PreviewApp />);
      `,
      loader: 'tsx',
      resolveDir: root,
    },
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    alias: { '@': root + '/src' },
    define: {
      'process.env.NEXT_PUBLIC_SUPABASE_URL': '"http://127.0.0.1:54321"',
      'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"mock-key"'
    },
    plugins: [{
      name: 'mock-actions',
      setup(build) {
        build.onResolve({ filter: /actions$/ }, () => ({ path: 'mock-actions', namespace: 'mock' }));
        build.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
          loader: 'js',
          contents: `
            export async function saveSegment(storyId, content, prompt, sequence, id) {
              return { id: id || "saved-id", content, sequence, title: "第" + sequence + "章" };
            }
            export async function saveDraftToCloud() { return { success: true, conflict: false, revision: 1 }; }
            export async function deleteCloudDraft() {}
            export async function submitFeedback() { return { success: true }; }
            export async function toggleStoryPublic() { return { success: true, isPublic: false }; }
          `
        }));
      }
    }]
  });

  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(bundle.outputFiles[0].text);
      return;
    }
    if (req.url === '/api/evaluate') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        base_score: 100,
        evaluations: [
          { rule: "缺乏铺垫与设定", violated: false, detail: "师徒惩戒契约与日常背景交代充分。", deduction: 0 },
          { rule: "逻辑与人体工学硬伤", violated: false, detail: "站姿与动作符合物理常识与重心受力。", deduction: 0 },
          { rule: "回避光裸", violated: false, detail: "下装脱卸受罚细节明确。", deduction: 0 },
          { rule: "脱裤太痛快/缺乏极致羞耻", violated: true, detail: "解开皮带过于主动顺利，未体现死死攥住裤腰不放的被动与强烈难堪羞耻感。", deduction: 20 },
          { rule: "心理描写单薄/行为降智", violated: false, detail: "内心挣扎戏份占比充足。", deduction: 0 },
          { rule: "流水账报数与注水", violated: false, detail: "节奏紧凑无机械报数。", deduction: 0 },
          { rule: "文风油腻与霸总感", violated: false, detail: "克制冷感，无霸总工业糖精。", deduction: 0 },
          { rule: "低俗与媚俗", violated: false, detail: "纯正规矩惩戒，无性暗示。", deduction: 0 },
          { rule: "自我重复与复制粘贴", violated: false, detail: "无重复词汇与幻觉堆砌。", deduction: 0 }
        ],
        final_score: 80,
        feedback: "文笔冷峻克制，继承了前两章的伤痛记忆。但脱裤受罚环节主角缺乏难堪发抖的极致被动感，建议一键精修。",
        needsRevision: true
      }));
      return;
    }
    if (req.url === '/api/memory') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        success: true,
        lorebook: {
          characters: {
            "林晚": {
              role: "受罚弟子",
              physical_state: "臀腿交界处红肿灼痛，皮肉充血，站立坐下极为困难",
              mental_state: "极度畏惧规矩戒尺，心理防线彻底瓦解"
            }
          },
          world_rules: ["书房复盘前必须解净衣物受审", "受罚时双手严禁挡挡戒尺"],
          latest_summary: "第3章：林晚在书房接受二次训诫与伤情复盘"
        }
      }));
      return;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>沉浸式 Web 创作台 - 毒舌主编面板</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;600;700&display=swap');
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .font-serif { font-family: 'Noto Serif SC', serif; }
  </style>
</head>
<body class="bg-[#faf9f6] text-stone-900 min-h-screen">
  <header class="border-b border-stone-200/80 bg-white/80 backdrop-blur-md px-6 py-3 flex items-center justify-between">
    <div class="flex items-center gap-2 font-bold text-stone-900">
      <span class="p-1.5 rounded-lg bg-amber-600 text-white">羽</span>
      <span>窈歌AI · 沉浸式创作台</span>
    </div>
    <div class="text-xs text-stone-500">
      连载模式 · 毒舌主编质检已就绪
    </div>
  </header>
  <main id="root"></main>
  <script src="/bundle.js"></script>
</body>
</html>`);
  });

  server.listen(3006, '0.0.0.0', () => {
    console.log('Preview creation desk server running on http://localhost:3006');
  });
})();
