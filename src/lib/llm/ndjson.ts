export type StreamEvent =
  | { type: 'plan'; data: unknown }
  | { type: 'risk'; data: unknown }
  | { type: 'done' }
  | { type: 'error'; message: string };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseEvent(value: unknown): StreamEvent | undefined {
  if (typeof value !== 'object' || value === null || !('type' in value)) return;

  switch (value.type) {
    case 'plan':
    case 'risk':
      if ('data' in value) return { type: value.type, data: value.data };
      break;
    case 'done':
      return { type: 'done' };
    case 'error':
      if ('message' in value && typeof value.message === 'string') {
        return { type: 'error', message: value.message };
      }
      break;
  }
}

export async function* parseNdjsonStream(
  source: AsyncIterable<string>,
): AsyncIterable<StreamEvent> {
  let buf = '';
  let isArray: boolean | undefined;
  let badLines = 0;

  function readLine(line: string): StreamEvent | undefined {
    if (!line.trim()) return;
    const event = parseEvent(parseJson(line));
    if (!event) badLines++;
    return event;
  }

  try {
    for await (const chunk of source) {
      buf += chunk;
      if (isArray === undefined) {
        buf = buf.trimStart();
        if (!buf) continue;
        isArray = buf.startsWith('[');
      }
      if (isArray) continue;

      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const event = readLine(line);
        if (!event) continue;
        const done = event.type === 'done';
        yield event;
        if (done) return;
      }
    }

    if (isArray) {
      const items = parseJson(buf);
      if (!Array.isArray(items)) {
        console.warn('[ndjson] 跳过无法解析的 JSON 数组');
        return;
      }
      for (const data of items) yield { type: 'risk', data };
      yield { type: 'done' };
      return;
    }

    const event = readLine(buf);
    if (event) yield event;
  } finally {
    if (badLines > 0) console.warn(`[ndjson] 跳过 ${badLines} 行无效数据`);
  }
}
