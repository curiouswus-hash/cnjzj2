import 'server-only';

import OpenAI, { APIConnectionError, APIConnectionTimeoutError, APIError } from 'openai';

export class LLMError extends Error {
  constructor(
    message: string,
    public readonly kind: 'auth' | 'timeout' | 'network' | 'parse' | 'unknown',
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'LLMError';
  }
}

const MODEL = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash';
const VISION_MODEL = process.env.VISION_MODEL?.trim() || MODEL;
const TIMEOUT_MS = 30_000;
const VISION_TIMEOUT_MS = 55_000;
const RETRY_DELAYS_MS = [800, 1_600];

export type ChatMessage = OpenAI.Chat.ChatCompletionMessageParam;
export type ChatToolDefinition = OpenAI.Chat.ChatCompletionFunctionTool;

type Messages = ChatMessage[];
type CompletionMessage = OpenAI.Chat.ChatCompletionMessage;
type ChatOptions = { json?: boolean; model?: string };
type NonStreamingChatOptions = ChatOptions & {
  validateJson?: boolean;
  retryInvalidOutput?: boolean;
  maxRetries?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
};
type Usage = OpenAI.Completions.CompletionUsage;
type DeepSeekChatParams = OpenAI.Chat.ChatCompletionCreateParamsNonStreaming & {
  thinking?: { type: 'disabled' };
};

let client: OpenAI | undefined;

function getClient(): OpenAI {
  if (client) return client;

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey?.trim()) {
    throw new LLMError('未配置 DeepSeek API 密钥（DEEPSEEK_API_KEY）。', 'auth');
  }

  client = new OpenAI({
    apiKey,
    baseURL: process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com',
    timeout: TIMEOUT_MS,
    maxRetries: 0,
    fetchOptions: { cache: 'no-store' },
    logLevel: 'off',
  });
  return client;
}

function requestParams(messages: Messages, opts?: ChatOptions): DeepSeekChatParams {
  const base = process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com';
  return {
    messages,
    model: opts?.model ?? MODEL,
    temperature: 0,
    ...(/deepseek/i.test(base) ? { thinking: { type: 'disabled' as const } } : {}),
    ...(opts?.json ? { response_format: { type: 'json_object' } } : {}),
  };
}

function validateContent(content: string | null | undefined, opts?: ChatOptions): string {
  if (typeof content !== 'string' || !content.trim()) {
    throw new LLMError('模型返回的内容为空。', 'parse');
  }
  if (opts?.json) {
    try {
      JSON.parse(content);
    } catch (cause) {
      throw new LLMError('模型返回的内容无法解析为 JSON。', 'parse', cause);
    }
  }
  return content;
}

function mapError(cause: unknown, signal: AbortSignal): LLMError {
  if (cause instanceof LLMError) return cause;
  if (cause instanceof APIError && (cause.status === 401 || cause.status === 403)) {
    return new LLMError('DeepSeek 鉴权失败，请检查 API 密钥和访问权限。', 'auth', cause);
  }

  const transport = cause instanceof TypeError ? cause.cause : undefined;
  const code = transport && typeof transport === 'object' && 'code' in transport ? transport.code : undefined;
  if (cause instanceof APIConnectionTimeoutError || signal.aborted || code === 'UND_ERR_BODY_TIMEOUT') {
    return new LLMError('DeepSeek 请求超时，请稍后重试。', 'timeout', cause);
  }
  if (cause instanceof APIConnectionError || code === 'UND_ERR_SOCKET' || code === 'ECONNRESET') {
    return new LLMError('无法连接 DeepSeek，请检查网络连接。', 'network', cause);
  }
  return new LLMError('DeepSeek 请求失败，请稍后重试。', 'unknown', cause);
}

function logCall(model: string, startedAt: number, retries: number, usage?: Usage | null): void {
  if (process.env.DEBUG_LLM !== '1') return;

  const ms = Math.round(performance.now() - startedAt);
  console.info(`[llm] model=${model} tokens=${usage?.prompt_tokens ?? '?'}+${usage?.completion_tokens ?? '?'} ms=${ms} retries=${retries}`);
}

async function waitForRetry(model: string, error: LLMError, retries: number, startedAt: number, usage?: Usage | null): Promise<void> {
  const delay = RETRY_DELAYS_MS[retries];
  if (delay === undefined) {
    logCall(model, startedAt, retries, usage);
    throw error;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, delay));
}

async function requestChat<T>(
  params: DeepSeekChatParams,
  select: (message: CompletionMessage) => T,
  opts?: NonStreamingChatOptions,
  maxRetries = RETRY_DELAYS_MS.length,
): Promise<T> {
  const startedAt = performance.now();

  for (let retries = 0; ; retries += 1) {
    const timeoutMs = opts?.timeoutMs ?? TIMEOUT_MS;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = opts?.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
    let usage: Usage | null | undefined;
    try {
      const completion = await getClient().chat.completions.create(params, { signal, timeout: timeoutMs });
      usage = completion?.usage;
      const message = completion?.choices?.[0]?.message;
      if (!message) throw new LLMError('模型返回的内容为空。', 'parse');
      const result = select(message);
      logCall(params.model, startedAt, retries, usage);
      return result;
    } catch (cause) {
      const error = mapError(cause, signal);
      if (opts?.signal?.aborted
        || retries >= maxRetries || (error.kind === 'parse' && opts?.retryInvalidOutput === false)) {
        logCall(params.model, startedAt, retries, usage);
        throw error;
      }
      await waitForRetry(params.model, error, retries, startedAt, usage);
    }
  }
}

export function chat(messages: Messages, opts?: NonStreamingChatOptions): Promise<string> {
  // A caller can keep JSON response mode and handle malformed drafts itself.
  const validation = opts?.validateJson === false ? undefined : opts;
  return requestChat(requestParams(messages, opts), (message) => validateContent(message.content, validation), opts, opts?.maxRetries);
}

export function chatWithTools(
  messages: Messages,
  tools: ChatToolDefinition[],
  opts?: ChatOptions,
): Promise<CompletionMessage> {
  return requestChat({ ...requestParams(messages, opts), tools }, (message) => {
    if (!message.tool_calls?.length) validateContent(message.content, opts);
    return message;
  }, opts, 0);
}

export async function chatVision(
  messages: Messages,
  opts?: NonStreamingChatOptions,
): Promise<string> {
  if (messages.some(({ role, content }) =>
    Array.isArray(content) && content.some(({ type }) => type === 'image_url') && role !== 'user',
  )) {
    throw new LLMError('图片只能放在 user 消息中。', 'unknown');
  }
  return chat(messages, { ...opts, model: VISION_MODEL, timeoutMs: VISION_TIMEOUT_MS, maxRetries: opts?.maxRetries ?? 0 });
}

export async function* chatStream(messages: Messages, opts?: ChatOptions): AsyncIterable<string> {
  const params = requestParams(messages, opts);
  const startedAt = performance.now();
  let output = '';

  for (let retries = 0; ; retries += 1) {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let usage: Usage | null | undefined;
    try {
      const stream = await getClient().chat.completions.create({
        ...params,
        stream: true,
        stream_options: { include_usage: true },
      }, { signal });
      let offset = 0;
      let finished = false;

      for await (const chunk of stream) {
        const choice = chunk.choices?.[0];
        usage = chunk.usage ?? usage;
        finished ||= choice?.finish_reason != null;
        const delta = choice?.delta?.content;
        if (!delta) continue;

        // A retry must replay the emitted prefix before it can append new text.
        const overlap = output.slice(offset, offset + delta.length);
        if (!delta.startsWith(overlap)) {
          throw new LLMError('模型重试后的内容与已返回的内容不一致。', 'parse');
        }
        offset += delta.length;
        const suffix = delta.slice(overlap.length);
        if (suffix) {
          output += suffix;
          yield suffix;
        }
      }

      signal.throwIfAborted();
      if (!finished || offset < output.length) {
        throw new LLMError('DeepSeek 响应流提前结束，请稍后重试。', 'network');
      }
      validateContent(output, opts);
      logCall(params.model, startedAt, retries, usage);
      return;
    } catch (cause) {
      await waitForRetry(params.model, mapError(cause, signal), retries, startedAt, usage);
    }
  }
}
