import { z } from 'zod';
import type { ContractType, ReviewPlan } from '@/lib/types';
import { chat, LLMError } from '@/lib/llm/client';
import { ContractTypeSchema, PlanSchema, toReviewPlan } from '@/lib/llm/schema';
import { detectContractType } from './plan-rules';
import { CONTRACT_TYPE_PROMPT, PLANNER_PROMPT } from './prompts';

const REQUIRED_DIMENSIONS = {
  tripartite: ['主体资格', '协议生效与备案', '违约金与服务期', '户口档案与报到', '解除与争议'],
  internship: ['实习性质与主体', '报酬与工时', '安全与保险', '成果归属与保密', '解除与违约'],
  lease: ['房屋权属与转租', '押金与退还', '租金与调整', '维修责任', '提前解约与违约'],
} satisfies Record<ContractType, string[]>;

const ClassificationSchema = z.object({ contractType: ContractTypeSchema.nullable() });

async function requestJson(system: string, fullText: string): Promise<unknown> {
  try {
    const raw = await chat([
      { role: 'system', content: system },
      { role: 'user', content: JSON.stringify({ contractText: fullText }) },
    ], { json: true, retryInvalidOutput: false });
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof LLMError && error.kind === 'parse') return undefined;
    throw error;
  }
}

async function classifyContract(fullText: string): Promise<ContractType> {
  const result = ClassificationSchema.safeParse(await requestJson(CONTRACT_TYPE_PROMPT, fullText));
  if (result.success && result.data.contractType) return result.data.contractType;
  throw new LLMError('无法判断合同类型，请通过 contractType 指定合同类型。', 'parse');
}

export async function generatePlan(fullText: string, hint?: ContractType): Promise<ReviewPlan> {
  const contractType = hint ?? detectContractType(fullText) ?? await classifyContract(fullText);
  const required = REQUIRED_DIMENSIONS[contractType];
  let prompt = `${PLANNER_PROMPT}\n合同类型为 ${contractType}。\n必查维度如下。\n${required.join('\n')}`;
  if (contractType === 'lease') prompt += '\n租赁合同的审查计划不得出现「试用期」或「户口」。';

  for (let attempt = 0; attempt < 2; attempt++) {
    const output = await requestJson(prompt, fullText);
    const result = PlanSchema.safeParse(
      typeof output === 'object' && output !== null ? { ...output, contractType } : undefined,
    );
    if (result.success) {
      const { dimensions } = result.data;
      const coversChecklist = dimensions.length === required.length
        && required.every((name) => dimensions.some((dimension) => dimension.name === name));
      const hasUnrelatedTopics = contractType === 'lease'
        && dimensions.some(({ reason }) => /试用期|户口/.test(reason));
      if (coversChecklist && !hasUnrelatedTopics) return toReviewPlan(result.data);
    }

    prompt += '\n上一次输出未通过校验。请按清单完整输出，每项恰好一次，并为每项填写有效的 reason。';
  }

  throw new LLMError('审查计划未通过校验，请稍后重试。', 'parse');
}
