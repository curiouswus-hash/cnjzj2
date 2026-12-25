import type { ContractType, ReviewPlan } from '@/lib/types';
import { toReviewPlan } from '@/lib/llm/schema';
import { detectContractTypeDetailed, reviewDimensionNames, type ReviewDimensionName } from './plan-rules';

const reviewReasons = {
  主体与签署效力: '核对签约各方的身份、签章要求和协议生效条件。',
  服务期与违约金: '核对服务期限、提前离职的限制和应付违约金。',
  岗位薪酬与试用期: '核对约定岗位、薪酬标准和试用期安排。',
  户口档案与报到: '核对户口档案的办理责任和报到要求。',
  解除权与条件: '核对各方解除协议的条件、通知期限和后果。',
  竞业限制与保密: '核对竞业限制和保密义务的范围与期限。',
  违约救济与争议: '核对违约后的救济途径和争议处理方式。',
  实习性质与三方主体: '核对实习性质与学生、学校、实习单位的责任。',
  报酬与工时: '核对报酬、支付安排、工作时间和休息。',
  安全与保险: '核对安全保护、保险保障和意外责任。',
  成果与知识产权归属: '核对实习成果归属和授权使用范围。',
  保密与竞业: '核对实习期间及结束后的保密与竞业义务。',
  解除与终止: '核对实习协议的解除条件、通知和终止手续。',
  违约责任与争议解决: '核对违约责任、处理方式和争议解决途径。',
  主体与房屋权属: '核对签约主体、出租资格和房屋权属约定。',
  租期与续租: '核对租赁起止时间、续租条件和通知要求。',
  租金与调整机制: '核对租金金额、支付方式和调价规则。',
  押金与退还: '核对押金金额、扣款条件和退还期限。',
  维修与费用分担: '核对维修责任和房屋相关费用如何分担。',
  转租与使用限制: '核对住房用途、转租和使用限制。',
  提前解约与违约责任: '核对提前解约的条件和各方违约责任。',
} satisfies Record<ReviewDimensionName, string>;

export function generatePlan(fullText: string, hint?: ContractType, fileName?: string): ReviewPlan | null {
  return generatePlanDetailed(fullText, hint, fileName).data;
}

export function generatePlanDetailed(fullText: string, hint?: ContractType, fileName?: string) {
  const detection = hint ? undefined : detectContractTypeDetailed(fullText, fileName);
  const contractType = hint ?? detection?.type;
  if (!contractType) return { data: null, detection };

  const dimensions = reviewDimensionNames[contractType].map((name) => ({ name, reason: reviewReasons[name] }));
  return { data: toReviewPlan({ contractType, dimensions }), detection };
}
