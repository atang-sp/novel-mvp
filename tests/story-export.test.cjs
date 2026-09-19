const test = require('node:test');
const assert = require('node:assert/strict');
const loadTS = require('./load-ts.cjs');

const { formatAsPlainText, formatAsMarkdown } = loadTS('src/lib/story-export.ts');

test('formatAsPlainText sorts chapters and formats title & premise', () => {
  const segments = [
    { sequence: 2, content: '这是第二章正文。' },
    { sequence: 1, content: '这是第一章正文。' },
  ];
  const output = formatAsPlainText('星际旅人', '关于一位孤独宇航员的故事。', segments);

  assert.ok(output.includes('《星际旅人》'));
  assert.ok(output.includes('【故事梗概】\n关于一位孤独宇航员的故事。'));
  assert.ok(output.indexOf('第 1 章') < output.indexOf('第 2 章'));
  assert.ok(output.includes('这是第一章正文。'));
  assert.ok(output.includes('这是第二章正文。'));
});

test('formatAsMarkdown generates valid markdown with blockquote and chapter headers', () => {
  const segments = [
    { sequence: 1, content: '初入江湖，少年仗剑而行。' },
  ];
  const output = formatAsMarkdown('剑雨', '一段江湖恩怨。', segments);

  assert.ok(output.startsWith('# 《剑雨》'));
  assert.ok(output.includes('> **故事梗概**：一段江湖恩怨。'));
  assert.ok(output.includes('## 第 1 章'));
  assert.ok(output.includes('初入江湖，少年仗剑而行。'));
});
