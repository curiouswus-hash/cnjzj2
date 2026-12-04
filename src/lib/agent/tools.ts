import { z } from 'zod';
import type { ChatToolDefinition } from '@/lib/llm/client';
import { getStatuteId, searchStatutes } from '@/lib/rag/statutes';
import type { ContractType } from '@/lib/types';

export const tools: ChatToolDefinition[] = [{
  type: 'function',
  function: {
    name: 'searchStatutes',
    description: '检索与合同条款相关的法律条文。当需要判断某条款是否超出法律允许范围时调用。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索关键词，如「违约金 上限」' },
      },
      required: ['query'],
    },
  },
}];

const StatuteSearchArgsSchema = z.object({ query: z.string().trim().min(1) });

export function parseStatuteSearchArgs(args: unknown): { query: string } {
  return StatuteSearchArgsSchema.parse(args);
}

export async function runTool(name: string, args: { query: string; contractType: ContractType }): Promise<string> {
  if (name !== 'searchStatutes') throw new Error(`未知工具 ${name}`);

  const { query } = parseStatuteSearchArgs(args);
  const statutes = searchStatutes(query, args.contractType, 4)
    .map((statute) => ({ id: getStatuteId(statute), ...statute }));
  return JSON.stringify({ statutes });
}
