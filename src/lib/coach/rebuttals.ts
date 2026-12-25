import type { ContractType, RiskItem } from '@/lib/types';

export type Rebuttal = { objection: string; response: string; basis?: string };

const rules: (Rebuttal & { pattern: RegExp; tool?: string })[] = [
  {
    pattern: /试用期/, tool: 'calcProbationLimit',
    objection: '试用期是公司统一规定的。',
    response: '三方/实习协议阶段不是劳动合同，试用期应在建立劳动关系后依法约定，期限取决于劳动合同期限。',
  },
  {
    pattern: /服务期|违约金/, tool: 'calcServicePeriodPenalty',
    objection: '违约金是公司规定，签了就要遵守。',
    response: '服务期违约金需要有专项培训费用和实际培训，并按未履行期限分摊；请写清计算依据和上限。',
  },
  {
    pattern: /加班|工时|补休|报酬/,
    objection: '加班是工作安排，大家都这样。',
    response: '加班是补休还是支付报酬、按什么标准算，应在协议里写清楚。',
  },
  {
    pattern: /押金|退租|租金|保证金/,
    objection: '押金都是押二付一，退租时再算。',
    response: '押金退还应写清时间、可扣项目和凭据；退租条件也应明确。',
  },
  {
    pattern: /成果|知识产权|作品/,
    objection: '实习/工作成果当然归公司。',
    response: '与岗位任务无关、独立完成的作品应归我，至少应明确授权范围。',
  },
  {
    pattern: /解除|终止/,
    objection: '公司有权根据经营需要调整或解除。',
    response: '解除条件应对等，提前通知期限和交接安排应写清楚。',
  },
  {
    pattern: /保险|安全/,
    objection: '实习/试用期不买保险很常见。',
    response: '实习期间的人身意外保险和费用承担应写清楚。',
  },
  {
    pattern: /户口|落户|报到/,
    objection: '户口/报到时间之后另行通知。',
    response: '请把落户安排和报到时间写进合同或书面确认。',
  },
];

function getBasis({ tools, statute }: RiskItem, preferred?: string) {
  const tool = tools?.find(({ name, summary }) => name === preferred && summary) ?? tools?.[0];
  if (tool?.summary) {
    const summary = tool.summary.replace(/^【仅参照】\s*/u, '');
    return { basis: (tool.result?.referenceOnly === true ? '仅参照：' : '') + summary };
  }
  return statute ? { basis: `${statute.code} ${statute.article}` } : {};
}

function shortAsk(advice: string) {
  const text = advice.trim();
  if (/^(待协商。|需要双方确认)/u.test(text)) return '请把这条改成双方对等的写法';
  const fallback = '请把这条的触发条件和后果写清楚';
  if (/^(该条建议未通过试改复核|修改建议待核对)/u.test(text)) return fallback;
  const [first = ''] = text.split(/[。！？!?\n]/u, 1);
  return Array.from(first).slice(0, 60).join('').replace(/[\s，、。！？：；,.!?:;…]+$/u, '') || fallback;
}

export function buildRebuttals(risk: RiskItem): Rebuttal[] {
  const text = [risk.title, risk.issue, risk.advice].join(' ');
  const match = rules.find(({ pattern }) => pattern.test(text));
  const basis = getBasis(risk);
  const template = {
    objection: '这是公司/房东的统一模板，改不了。',
    response: `模板不是不能协商。我只改这一条：${shortAsk(risk.advice)}。其他条款不变。`,
    ...basis,
  };
  const common = {
    objection: '别人都这么签，也没出什么问题。',
    response: '每个人情况不同，我只对这条有疑问；写清楚对双方都省事。',
    ...basis,
  };
  if (match) {
    const { objection, response, tool } = match;
    return [template, { objection, response, ...getBasis(risk, tool) }, common];
  }
  return [template, common, {
    objection: '这条没什么问题。',
    response: `我只希望把触发条件和后果写清楚：${risk.issue.trim().split(/[。！？!?]/, 1)[0]}。`,
    ...basis,
  }];
}

const commonChecks = [
  '空白处已填写或划斜杠', '金额大小写一致', '修改处双方签字/盖章确认', '每页拍照留存',
  '双方签字盖章和日期齐全', '附件齐全并签字', '口头承诺已书面确认',
];
const extraChecks: Record<ContractType, string[]> = {
  tripartite: ['服务期/违约金/试用期/户口/报到时间备注已核对', '单位名称与公章一致', '学校就业部门盖章/备案要求已确认'],
  internship: ['报酬支付日与金额', '保险/安全培训', '加班/夜班与补休', '解除通知与交接'],
  lease: ['押金金额与退还期限', '租金支付日与方式', '水电物业费用承担', '维修责任附件', '退租通知期', '房屋交接清单/水电表读数/钥匙'],
};

export function buildSigningChecklist(contractType: ContractType | undefined): { id: string; text: string }[] {
  const common = commonChecks.map((text, i) => ({ id: `common-${i + 1}`, text }));
  if (!contractType) return common;
  return common.concat(extraChecks[contractType].map((text, i) => ({ id: `${contractType}-${i + 1}`, text })));
}

export function formatCoachFinishMessage(checked: number, total: number): string {
  const remaining = total - checked;
  return `已完成签前 3 分钟核对（已核对 ${checked} / ${total} 项${remaining > 0 ? `，未核对 ${remaining} 项` : ''}）`;
}

export function formatCountdown(seconds: number): string {
  const left = Math.max(0, Math.floor(seconds));
  return [Math.floor(left / 60), left % 60].map((part) => String(part).padStart(2, '0')).join(':');
}
