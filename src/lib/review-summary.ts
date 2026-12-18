import { getReviewDecision } from '@/lib/challenge';
import type { RiskItem } from '@/lib/types';

export type DecisionLevel = 'revise' | 'care' | 'low';

export type DecisionSummary = {
  level: DecisionLevel;
  label: string;
  summary: string;
  high: number;
  medium: number;
  info: number;
  topFixes: RiskItem[];
  questions: string[];
};

const questionRules: [RegExp, string][] = [
  [/试用期/, '劳动合同期限多久？试用期工资和转正条件怎么定？'],
  [/违约金|服务期/, '违约金按什么基数、什么比例算？上限是多少？'],
  [/加班|工时|报酬/, '加班是补休还是付报酬？按什么标准算？'],
  [/押金|退租|租金/, '押金什么时候退？可以扣哪些费用？'],
  [/成果|知识产权/, '哪些成果归单位？与岗位无关的作品归谁？'],
  [/保险|安全/, '保险险种、保额、受益人是谁？费用谁出？'],
  [/解除|终止/, '提前结束要提前几天说？怎么交接？'],
  [/转租|使用/, '能否转租/合租？需要谁书面同意？'],
  [/保密|竞业/, '保密范围有哪些？竞业限制有没有补偿？'],
  [/争议/, '协商不成去哪里解决？'],
];

const generalQuestions = [
  '空白处是否都已填写并确认？',
  '签字盖章后我能否拿到一份原件？',
  '金额大小写是否一致？',
];

function questionsFor(risks: RiskItem[]) {
  const questions = new Set<string>();
  for (const { title, issue, quote } of risks) {
    const text = [title, issue, quote].join(' ');
    for (const [pattern, question] of questionRules) {
      if (pattern.test(text)) questions.add(question);
      if (questions.size === 3) return [...questions];
    }
  }
  return [...questions, ...generalQuestions].slice(0, 3);
}

const evidenceRank = { high: 3, medium: 2, low: 1 };

function byLocation(a: RiskItem, b: RiskItem) {
  return (a.quoteRange?.start ?? Infinity) - (b.quoteRange?.start ?? Infinity);
}

export function getFixesTitle({ high, level, topFixes }: DecisionSummary) {
  if (high > 0) return `必须先改的 ${topFixes.length} 条`;
  return level === 'revise' ? `建议先改的 ${topFixes.length} 条` : '建议先确认';
}

export function getDecisionSummary(risks: RiskItem[]): DecisionSummary {
  const current = risks.filter((risk) => getReviewDecision(risk) !== 'retract');
  const urgent = current.filter(({ level }) => level === 'high');
  const reminders = current.filter(({ level }) => level === 'medium');
  const high = urgent.length;
  const medium = reminders.length;
  const counts = { high, medium, info: current.length - high - medium, questions: questionsFor(current) };

  if (high) {
    return {
      ...counts, level: 'revise', label: '改完再签',
      summary: `有 ${high + medium} 处可能让你多承担费用或失去选择权，建议先改再签。`,
      topFixes: urgent.sort((a, b) => evidenceRank[b.confidence] - evidenceRank[a.confidence]
        || Number(!!b.requiredKeyword) - Number(!!a.requiredKeyword)
        || byLocation(a, b)).slice(0, 3),
    };
  }
  if (medium >= 3) {
    return {
      ...counts, level: 'revise', label: '改完再签',
      summary: `有 ${medium} 处建议先改再签，改完再落笔更稳妥。`,
      topFixes: reminders.sort(byLocation).slice(0, 3),
    };
  }
  if (medium) {
    return {
      ...counts, level: 'care', label: '可以签，注意留证',
      summary: `没有必须先改的高危条款；有 ${medium} 处建议签字前确认并留证。`,
      topFixes: reminders.sort(byLocation).slice(0, 2),
    };
  }
  return {
    ...counts, level: 'low', label: '暂无明显风险',
    summary: '未发现明显不利条款；签字前仍建议核对空白处、金额和签章。',
    topFixes: [],
  };
}
