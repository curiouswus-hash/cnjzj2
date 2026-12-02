import { chat, LLMError } from '@/lib/llm/client';

export const dynamic = 'force-dynamic';

const ERROR_STATUS: Record<LLMError['kind'], number> = {
  auth: 401,
  timeout: 504,
  network: 502,
  parse: 502,
  unknown: 502,
};

export async function GET(): Promise<Response> {
  try {
    const content = await chat([
      { role: 'user', content: '只输出这个 JSON 对象，保留原样，不加空格或换行：{"ok":true}' },
    ], { json: true });

    return new Response(content, {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  } catch (error) {
    if (!(error instanceof LLMError)) throw error;

    return Response.json({ error: error.kind, message: error.message }, {
      status: ERROR_STATUS[error.kind],
    });
  }
}
