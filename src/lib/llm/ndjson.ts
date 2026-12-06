import type { StatuteSearchTrace } from '@/lib/types';

export const NDJSON_CONTENT_TYPE = 'application/x-ndjson';

export type ReviewAuditEvent = {
  type: 'review-audit';
  message: string;
  dimensionId?: string;
  warning?: true;
};

export type StreamEvent =
  | { type: 'plan'; data: unknown }
  | { type: 'risk'; data: unknown }
  | { type: 'challenge'; data: unknown }
  | ({ type: 'statute-search' } & StatuteSearchTrace)
  | ReviewAuditEvent
  | { type: 'reviewed'; checkedKeywords: string[]; dimensionId?: string; error?: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isSearchCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseEvent(value: unknown): StreamEvent | undefined {
  if (typeof value !== 'object' || value === null || !('type' in value)) return;

  switch (value.type) {
    case 'plan':
    case 'risk':
    case 'challenge':
      if ('data' in value) return { type: value.type, data: value.data };
      break;
    case 'statute-search':
      if ('query' in value && typeof value.query === 'string' && 'count' in value
        && isSearchCount(value.count)) {
        return {
          type: 'statute-search', query: value.query, count: value.count,
          ...('ruleCount' in value && isSearchCount(value.ruleCount) ? { ruleCount: value.ruleCount } : {}),
          ...('retrievalCount' in value && isSearchCount(value.retrievalCount) ? { retrievalCount: value.retrievalCount } : {}),
          ...('toolName' in value && typeof value.toolName === 'string' ? { toolName: value.toolName } : {}),
          ...('presearch' in value && value.presearch === true ? { presearch: true } : {}),
          ...('fallback' in value && value.fallback === true ? { fallback: true } : {}),
          ...('failed' in value && value.failed === true ? { failed: true } : {}),
        };
      }
      break;
    case 'review-audit':
      if ('message' in value && typeof value.message === 'string') {
        return {
          type: 'review-audit', message: value.message,
          ...('dimensionId' in value && typeof value.dimensionId === 'string' ? { dimensionId: value.dimensionId } : {}),
          ...('warning' in value && value.warning === true ? { warning: true } : {}),
        };
      }
      break;
    case 'reviewed':
      if ('checkedKeywords' in value && Array.isArray(value.checkedKeywords)
        && value.checkedKeywords.every((keyword) => typeof keyword === 'string')) {
        const dimensionId = 'dimensionId' in value && typeof value.dimensionId === 'string' ? value.dimensionId : undefined;
        return dimensionId === undefined
          ? { type: 'reviewed', checkedKeywords: value.checkedKeywords }
          : {
            type: 'reviewed', checkedKeywords: value.checkedKeywords, dimensionId,
            ...('error' in value && typeof value.error === 'string' && value.error ? { error: value.error } : {}),
          };
      }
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

export function streamNdjson(
  produce: (write: (event: StreamEvent) => boolean) => Promise<void>,
  { status = 200, getErrorMessage }: { status?: number; getErrorMessage: (error: unknown) => string },
): Response {
  const encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      function write(event: StreamEvent) {
        if (cancelled) return false;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        return true;
      }

      try {
        await produce(write);
      } catch (error) {
        write({ type: 'error', message: getErrorMessage(error) });
      } finally {
        write({ type: 'done' });
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
    },
  });

  return new Response(body, {
    status,
    headers: {
      'Content-Type': `${NDJSON_CONTENT_TYPE}; charset=utf-8`,
      'Cache-Control': 'no-store',
    },
  });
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
