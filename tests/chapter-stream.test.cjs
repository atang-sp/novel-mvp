const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chapterStreamResponse } = require('./load-ts.cjs')('src/lib/chapter-stream.ts');
const parts = async function* (events) { yield* events; };
const events = async response => (await response.text()).split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));

test('first paragraph reaches the reader before the provider finishes', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let upstreamFinished = false;
  async function* source() {
    yield { type: 'text-delta', text: '第一段。\n\n' };
    await gate;
    yield { type: 'text-delta', text: '第二段。' };
    upstreamFinished = true;
    yield { type: 'finish', finishReason: 'stop' };
  }
  const response = chapterStreamResponse(source());
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  const reader = response.body.getReader();
  let received = '';
  while (!received.includes('第一段')) received += new TextDecoder().decode((await reader.read()).value);
  assert.equal(upstreamFinished, false);
  release();
  while (true) { const chunk = await reader.read(); if (chunk.done) break; received += new TextDecoder().decode(chunk.value); }
  assert.match(received, /第二段/);
  assert.match(received, /"finishReason":"stop"/);
});

test('reasoning-only or empty responses produce a visible error, never a saved empty chapter', async () => {
  const output = await events(chapterStreamResponse(parts([{ type: 'reasoning-delta', text: 'private reasoning' }, { type: 'finish', finishReason: 'length' }])));
  assert.ok(output.some(event => event.type === 'error'));
  assert.ok(!output.some(event => event.type === 'finish'));
  assert.ok(!JSON.stringify(output).includes('private reasoning'));
});

test('length limits and provider failures retain earlier text but do not signal success', async () => {
  for (const last of [{ type: 'finish', finishReason: 'length' }, { type: 'error', error: new Error('secret upstream details') }, { type: 'abort' }]) {
    const output = await events(chapterStreamResponse(parts([{ type: 'text-delta', text: '已经写出的正文' }, last])));
    assert.ok(output.some(event => event.type === 'text-delta' && event.delta === '已经写出的正文'));
    assert.ok(output.some(event => event.type === 'error'));
    assert.ok(!output.some(event => event.type === 'finish'));
    assert.ok(!JSON.stringify(output).includes('secret upstream details'));
  }
});
