// AI SDK v6 UIMessage SSE, shared by the existing Web generation route.
// Transport completion alone is never treated as a successful chapter.
export function chapterProtocol(onText: (text: string) => void) {
  let buffer = '';
  let finished = false;
  let ended = false;
  let hasText = false;
  const frame = (value: string) => {
    const data = value.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (ended) throw new Error('STREAM_PROTOCOL_ERROR');
    if (data === '[DONE]') { ended = true; return; }
    const part = JSON.parse(data) as { type: string; delta?: string; finishReason?: string; errorText?: string };
    if (part.type === 'error' || part.type === 'abort') throw new Error('STREAM_INTERRUPTED');
    if (part.type === 'text-delta') {
      if (finished || typeof part.delta !== 'string') throw new Error('STREAM_PROTOCOL_ERROR');
      hasText ||= !!part.delta.trim();
      onText(part.delta);
    }
    if (part.type === 'finish') {
      if (part.finishReason !== 'stop') throw new Error('STREAM_INTERRUPTED');
      finished = true;
    }
  };
  return {
    push(text: string) {
      buffer += text;
      buffer = buffer.replace(/\r\n/g, '\n');
      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const next = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        frame(next);
      }
    },
    finish() {
      if (buffer.trim()) frame(buffer);
      if (!finished || !ended || !hasText) throw new Error('STREAM_INTERRUPTED');
    },
  };
}
