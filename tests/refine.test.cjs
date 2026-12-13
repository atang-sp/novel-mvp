const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { refineParagraphSpan, resolveRefinePatch, applyRefinePatch } = loadTS('src/lib/refine-patch.ts')
const { reviewParagraphs } = loadTS('src/lib/eval-judge.ts')

function setup(results) {
  const calls = []
  let releases = 0
  const route = loadTS('src/app/api/refine/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'fixture', modelName: 'fixture' }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => { releases++ } }) },
    '@/lib/operation-diagnostics': { operationDiagnostics: () => null },
    '@/lib/latency-metrics': { recordLatencyMetric: async () => {} },
    ai: { generateText: async input => {
      calls.push(input)
      const result = results[Math.min(calls.length - 1, results.length - 1)]
      if (result instanceof Error) throw result
      return { text: JSON.stringify(result), finishReason: 'stop' }
    } },
  })
  return { calls, releases: () => releases, post: input => route.POST(new Request('http://localhost/api/refine', {
    method: 'POST', body: JSON.stringify({ feedback: '修复这段的动作逻辑。', ...input }),
  })) }
}

test('paragraph anchors preserve raw offsets and match review numbering', () => {
  for (const source of ['  第一段。\n\n第二段。\n\n', '\r\n  第一段。\r\n\t\r\n第二段。\r\n第三行。  ', '第一段。\n\n\n\n第二段。', '第一段。\r\r第二段。']) {
    const paragraphs = reviewParagraphs(source)
    paragraphs.forEach((text, index) => {
      const span = refineParagraphSpan(source, index + 1)
      assert.equal(source.slice(span.start, span.end).replace(/\r\n?/g, '\n'), text)
    })
    assert.equal(refineParagraphSpan(source, paragraphs.length + 1), null)
  }
})

test('refine canonicalizes copied whitespace to the exact raw source', async () => {
  const originalText = '前情事实需要保持原样。\n\n她核对了凭证，\r\n  然后打开文件夹。\n\n结尾的时间和人物没有改变。'
  const modelFix = { old: '她核对了凭证， 然后打开文件夹。', replacement: '她先打开文件夹，再核对其中的凭证。' }
  const fixture = setup([modelFix])
  const response = await fixture.post({ originalText })
  assert.equal(response.status, 200)
  const fix = await response.json()
  assert.equal(fix.old, '她核对了凭证，\r\n  然后打开文件夹。')
  assert.equal(applyRefinePatch(originalText, fix), originalText.replace(fix.old, () => modelFix.replacement))
  assert.equal(fixture.calls.length, 1)
  assert.equal(fixture.releases(), 1)
})

test('repeated text is replaced only inside the reviewed paragraph', async () => {
  const old = '她拿起文件夹。'
  const originalText = `第一天的记录。${old}\n\n第二天的记录。${old}`
  const fixture = setup([{ old, replacement: '她放下文件夹。' }])
  const response = await fixture.post({ originalText, paragraph: 2 })
  assert.equal(response.status, 200)
  const fix = await response.json()
  assert.equal(fix.start, originalText.lastIndexOf(old))
  assert.equal(applyRefinePatch(originalText, fix), `第一天的记录。${old}\n\n第二天的记录。她放下文件夹。`)
  assert.match(fixture.calls[0].prompt, /只能修改第2段/)
})

test('missing and ambiguous targets get one correction within the same deadline', async () => {
  const originalText = '第一天她走进办公室，核对文件夹中的凭证。第二天她再次来到办公室。'
  const fixture = setup([{ old: '她去了办公室。', replacement: '她离开办公室。' }, { old: '她走进办公室', replacement: '她走出办公室' }])
  const response = await fixture.post({ originalText })
  assert.equal(response.status, 200)
  assert.equal(fixture.calls.length, 2)
  assert.match(fixture.calls[1].prompt, /定位校验未通过/)
  assert.equal(fixture.calls[0].abortSignal, fixture.calls[1].abortSignal)
  assert.equal(fixture.releases(), 1)
})

test('unresolved ambiguity and overlapping occurrences remain blocked', async () => {
  for (const old of ['她拿起文件夹。', 'aaa']) {
    const originalText = `需要保留的背景事实。${old}${old}aaaa结尾的其他事实。`
    const fixture = setup([{ old, replacement: '替换正文。' }])
    const response = await fixture.post({ originalText })
    assert.equal(response.status, 422)
    assert.deepEqual(await response.json(), { error: 'TARGET_NOT_UNIQUE' })
    assert.equal(fixture.calls.length, 2)
    assert.equal(fixture.releases(), 1)
  }
  assert.equal(resolveRefinePatch('aaaa', { old: 'aaa', replacement: 'b' }), null)
})

test('a patch outside the requested paragraph cannot change a different paragraph', async () => {
  const originalText = '第一段她打开文件夹并开始核对凭证。\n\n第二段她确认了日期并归档文件。'
  const fixture = setup([{ old: '她打开文件夹', replacement: '她关闭文件夹' }])
  assert.equal((await fixture.post({ originalText, paragraph: 2 })).status, 422)
  assert.equal((await fixture.post({ originalText, paragraph: 3 })).status, 400)
  assert.equal(fixture.calls.length, 1, 'invalid paragraph does not call the model')
})

test('short chapters can replace a normal fragment larger than 45 percent', async () => {
  const old = '她关上文件夹，随后从里面取出凭证并核对了每一个数字。'
  const originalText = `${old}事实没有改变。`
  assert.ok(old.length > originalText.length * 0.45)
  const fixture = setup([{ old, replacement: '她打开文件夹，取出凭证并逐一核对数字，然后合上文件夹。' }])
  assert.equal((await fixture.post({ originalText })).status, 200)
})

test('unchanged context does not count as a large rewrite; large actual edits have their own error', async () => {
  const originalText = '前情和背景。'.repeat(300) + '她打开文件夹。' + '后续事实。'.repeat(200)
  const localFix = { old: originalText, replacement: originalText.replace('她打开文件夹。', '她关闭文件夹。') }
  assert.equal((await setup([localFix]).post({ originalText })).status, 200)
  const broad = setup([{ old: originalText, replacement: '整章都被重写。' }])
  const response = await broad.post({ originalText })
  assert.equal(response.status, 422)
  assert.deepEqual(await response.json(), { error: 'PATCH_TOO_LARGE' })
  assert.equal(broad.releases(), 1)
  assert.equal((await setup([{ old: originalText, replacement: '整章人称被修正。' }]).post({ originalText, issueCode: 'POV_SWITCH' })).status, 200)
})

test('no-op output and model failures release the request guard', async () => {
  const originalText = '她打开文件夹并核对所有凭证，确认日期和金额都正确。'
  for (const [result, status, error] of [[{ old: '她打开文件夹', replacement: '她打开文件夹' }, 422, 'NO_CHANGE'], [new Error('fixture model failure'), 503, 'REFINE_INCOMPLETE']]) {
    const fixture = setup([result])
    const response = await fixture.post({ originalText })
    assert.equal(response.status, status)
    assert.deepEqual(await response.json(), { error })
    assert.equal(fixture.releases(), 1)
  }
})

test('applying a patch preserves literal dollar text and validates source offsets', () => {
  const source = '开头。待修改。结尾。'
  const replacement = "$& $` $' $$"
  const fix = resolveRefinePatch(source, { old: '待修改。', replacement })
  assert.equal(applyRefinePatch(source, fix), `开头。${replacement}结尾。`)
  assert.equal(applyRefinePatch(source, { old: '待修改。', replacement }), `开头。${replacement}结尾。`)
  assert.throws(() => applyRefinePatch(source, { ...fix, start: 0 }), /TARGET_NOT_UNIQUE/)
  assert.throws(() => applyRefinePatch(source, { ...fix, start: undefined }), /TARGET_NOT_UNIQUE/)
  assert.throws(() => applyRefinePatch('aaaa', { old: 'aaa', replacement: 'b' }), /TARGET_NOT_UNIQUE/)
})

test('refine injects consensual adult non-sexual and direct vernacular preservation rules across passage and chapter scopes', async () => {
  const originalText = '林晚被迫脱裤子，光着屁股站在木尺前不敢抬头。\n\n她盯着地砖，呼吸发颤。'
  const passageFixture = setup([{ old: '她盯着地砖，呼吸发颤。', replacement: '她死死咬住下唇，指尖凉得发麻。' }])
  assert.equal((await passageFixture.post({ originalText, paragraph: 2 })).status, 200)
  assert.match(passageFixture.calls[0].system, /成年人虚构.*光屁股挨打.*绝不将已有直白描写篡改为/)

  let chapterCall
  const route = loadTS('src/app/api/refine/route.ts', {
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
        from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
      }),
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'fixture', modelName: 'fixture' }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
    '@/lib/operation-diagnostics': { operationDiagnostics: () => null },
    '@/lib/latency-metrics': { recordLatencyMetric: async () => {} },
    '@/lib/ai-throttle': {
      throttledGenerateText: async input => {
        chapterCall = input
        return { text: '完整修订后的一章足够长正文，她依旧脱了裤子光着屁股站在木尺前忍耐着冷意，直到听见木尺落下的响动。', finishReason: 'stop' }
      },
      AiThrottleTimeoutError: class extends Error {},
      recordCircuitSuccess: () => {},
      recordCircuitFailure: () => {},
      isProviderFailure: () => false,
      CircuitBreakerOpenError: class extends Error {},
    },
  })
  const res = await route.POST(new Request('http://localhost/api/refine', {
    method: 'POST',
    body: JSON.stringify({ scope: 'chapter', originalText, feedback: '把第二段心理再收紧一些。' }),
  }))
  assert.equal(res.status, 200)
  assert.match(chapterCall.system, /成年人虚构.*绝不将已有直白描写篡改为/)
})
