import { z } from 'zod';
import type { ChatToolDefinition } from '@/lib/llm/client';
import { searchStatutes } from '@/lib/rag/statutes';
import type { ContractType } from '@/lib/types';
import { calculators } from '@/lib/tools/calculators';

export const tools: ChatToolDefinition[] = [{
  type: 'function',
  function: {
    name: 'searchStatutes',
    description: '检索与合同条款相关的法律条文。预检索候选不足以核对具体法律问题时，可补查一次。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索关键词，如「违约金 上限」' },
      },
      required: ['query'],
    },
  },
}, ...Object.entries(calculators).map(([name, { description, schema }]) => {
  const { $schema, ...parameters } = z.toJSONSchema(schema, { target: 'draft-7', io: 'input' });
  return { type: 'function' as const, function: { name, description, parameters } };
})];

const StatuteSearchArgsSchema = z.object({ query: z.string().trim().min(1) });

export function parseStatuteSearchArgs(args: unknown): { query: string } {
  return StatuteSearchArgsSchema.parse(args);
}

export async function runTool(name: string, args: unknown, contractType: ContractType): Promise<string> {
  if (name === 'searchStatutes') {
    const { query } = parseStatuteSearchArgs(args);
    return JSON.stringify({ statutes: searchStatutes(query, contractType, 4) });
  }
  if (!Object.hasOwn(calculators, name)) throw new Error(`未知工具 ${name}`);
  const calculator = calculators[name as keyof typeof calculators];
  // The current review determines applicability, even if the model supplied a different type.
  const input = args && typeof args === 'object' && !Array.isArray(args)
    ? { ...args, contractType } : args;
  return JSON.stringify(calculator.run(input));
}
