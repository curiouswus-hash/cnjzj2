import { getReviewDecision } from '@/lib/challenge';
import type { ContractType, RiskItem } from '@/lib/types';

export type ReviewCoverage = {
  reviewedPages: number;
  totalPages: number;
  missingPages: number;
  incomplete?: boolean;
  issues?: string[];
};

export function formatIssuesNote(issues: readonly string[]) {
  const missing = issues.filter(issue => issue !== '签章信息不完整');
  return [
    missing.length ? '未看到' + missing.join('、') : '',
    missing.length < issues.length ? '签章信息不完整' : '',
  ].filter(Boolean).join('；');
}

export function isPartialReview(coverage?: ReviewCoverage) {
  return !!coverage && (coverage.missingPages > 0 || !!coverage.incomplete || !!coverage.issues?.length);
}

export function noSafetyAlerts(coverage?: ReviewCoverage, traps = '常见陷阱') {
  if (!coverage || !isPartialReview(coverage)) return `安全体检：未发现${traps}`;
  const { reviewedPages, totalPages, missingPages, issues } = coverage;
  const issueNote = issues?.length ? `材料可能不完整（${formatIssuesNote(issues)}），未覆盖部分无法判断。` : '';
  if (issueNote && missingPages === 0) {
    return `安全体检：已检查识别到的 ${reviewedPages} 页，未发现${traps}；但${issueNote}`;
  }
  const note = missingPages > 0 ? `未覆盖的 ${missingPages} 页未检查` : '部分检查未完成，不能据此判断整份合同安全';
  return `安全体检：仅检查了已覆盖的 ${reviewedPages} / ${totalPages} 页，未发现${traps}；${note}${issueNote ? '。' + issueNote : ''}`;
}

export type DecisionLevel = 'revise' | 'care' | 'low';

export type DecisionSummary = {
  level: DecisionLevel;
  label: string;
  summary: string;
  high: number;
  pendingHigh: number;
  medium: number;
  info: number;
  topFixes: RiskItem[];
  questions: string[];
};

const employmentTypes: ContractType[] = ['tripartite', 'internship'];
const questionRules: [RegExp, string, ContractType[]?][] = [
  [/试用期/, '劳动合同期限多久？试用期工资和转正条件怎么定？', employmentTypes],
  [/违约金|服务期/, '违约金按什么基数、什么比例算？上限是多少？', employmentTypes],
  [/加班|工时|报酬/, '加班是补休还是付报酬？按什么标准算？', employmentTypes],
  [/押金|退租|租金/, '押金什么时候退？可以扣哪些费用？', ['lease']],
  [/成果|知识产权/, '哪些成果归单位？与岗位无关的作品归谁？', employmentTypes],
  [/保险|安全/, '保险险种、保额、受益人是谁？费用谁出？'],
  [/解除|终止/, '提前结束要提前几天说？怎么交接？'],
  [/转租|合租/, '能否转租/合租？需要谁书面同意？', ['lease']],
  [/保密|竞业/, '保密范围有哪些？竞业限制有没有补偿？', employmentTypes],
  [/户口|落户|档案/, '户口和档案怎么安排？能否写进书面协议？', employmentTypes],
  [/报到|入职时间|到岗/, '报到时间、地点和需要带的材料怎么确定？', employmentTypes],
  [/争议/, '协商不成去哪里解决？'],
];

const generalQuestions = [
  '空白处是否都已填写并确认？',
  '签字盖章后我能否拿到一份原件？',
  '口头承诺的内容能否写进合同或附件？',
];

const structuralTitles = new Set(['条款编号重复', '条款编号跳号', '金额大小写不一致', '签约时点矛盾']);

function questionRank(risk: RiskItem) {
  if (isCurrentHighRisk(risk)) return 4;
  if (isPendingHigh(risk)) return 3;
  if (risk.level === 'medium') return 2;
  return 1;
}

function questionsFor(risks: RiskItem[], contractType?: ContractType) {
  const ordered = risks
    .map((risk, index) => ({ risk, index }))
    .filter(({ risk }) => !structuralTitles.has(risk.title))
    .sort((a, b) => questionRank(b.risk) - questionRank(a.risk) || a.index - b.index)
    .map(({ risk }) => risk);
  const questions: string[] = [];
  const usedRules = new Set<number>();
  const usedFallback = new Set<string>();
  for (const risk of ordered) {
    if (questions.length === 3) break;
    const subject = risk.title.trim().replace(/违法|无效/gu, '〔措辞略〕');
    const pick = (text: string) => {
      const matches = questionRules
        .map((rule, index) => ({ rule, index }))
        .filter(({ rule }) => rule[0].test(text));
      const allowed = matches.find(({ rule, index }) =>
        !usedRules.has(index) && (!contractType || !rule[2] || rule[2].includes(contractType)));
      return { matches, allowed };
    };
    // 先按风险标题匹配；标题命中规则时不再看引文，避免长引文覆盖其他条款造成错配。
    const byTitle = pick(risk.title);
    const chosen = byTitle.matches.length ? byTitle : pick([risk.issue, risk.quote].join(' '));
    if (chosen.allowed) {
      usedRules.add(chosen.allowed.index);
      const question = chosen.allowed.rule[1];
      questions.push(subject ? `关于「${subject}」，${question}` : question);
      continue;
    }
    // 命中了规则但不适用当前合同类型，或该主题已由更高优先级风险覆盖：跳过，交给后续风险或兜底问题。
    if (chosen.matches.length) continue;
    // 说明项（info）不单独生成问题；高危/中危即使没有规则也要覆盖。
    if (questionRank(risk) < 2) continue;
    const key = subject || risk.issue.trim();
    if (!key || usedFallback.has(key)) continue;
    usedFallback.add(key);
    questions.push(`关于「${subject || '这一条'}」，这一条能否说明依据并协商调整？`);
  }
  for (const question of generalQuestions) {
    if (questions.length === 3) break;
    if (!questions.includes(question)) questions.push(question);
  }
  return questions.slice(0, 3);
}

const evidenceRank = { high: 3, medium: 2, low: 1 };

function byLocation(a: RiskItem, b: RiskItem) {
  return (a.quoteRange?.start ?? Infinity) - (b.quoteRange?.start ?? Infinity);
}

export function getFixesTitle({ high, level, topFixes }: DecisionSummary) {
  if (high > 0) return `必须先改的 ${topFixes.length} 条`;
  return level === 'revise' ? `建议先改的 ${topFixes.length} 条` : '建议先确认';
}

export const pendingHighLabel = '高危线索 · 待核验';

export function isPendingHigh(risk: RiskItem) {
  return risk.level === 'high' && risk.verification?.status === 'pending';
}

export function isCurrentHighRisk(risk: RiskItem) {
  return risk.level === 'high' && !isPendingHigh(risk) && getReviewDecision(risk) !== 'retract';
}

export function getDecisionSummary(risks: RiskItem[], coverage?: ReviewCoverage, contractType?: ContractType): DecisionSummary {
  const current = risks.filter((risk) => getReviewDecision(risk) !== 'retract');
  const urgent = current.filter(isCurrentHighRisk);
  const pendingHigh = current.filter(isPendingHigh).length;
  const reminders = current.filter(({ level }) => level === 'medium');
  const high = urgent.length;
  const medium = reminders.length;
  const counts = { high, pendingHigh, medium, info: current.length - high - pendingHigh - medium, questions: questionsFor(current, contractType) };
  const pendingNote = pendingHigh ? `有 ${pendingHigh} 条待逐句核验，先核对原文。` : '';

  const partial = isPartialReview(coverage);
  const issueNote = coverage?.issues?.length ? `材料可能不完整：${formatIssuesNote(coverage.issues)}` : '';
  const pageNote = coverage && coverage.missingPages > 0
    ? `已覆盖 ${coverage.reviewedPages} / ${coverage.totalPages} 页，未覆盖 ${coverage.missingPages} 页`
    : '';
  const coverageNote = pageNote || issueNote
    ? [pageNote, issueNote, '未覆盖部分无法判断。'].filter(Boolean).join('，')
    : partial ? '部分审查未完成，未完成部分无法判断。' : '';

  if (high) {
    return {
      ...counts, level: 'revise', label: '改完再签',
      summary: `有 ${high + medium} 处可能让你多承担费用或失去选择权，建议先改再签。` + pendingNote + coverageNote,
      topFixes: urgent.sort((a, b) => evidenceRank[b.confidence] - evidenceRank[a.confidence]
        || Number(!!b.requiredKeyword) - Number(!!a.requiredKeyword)
        || byLocation(a, b)).slice(0, 3),
    };
  }
  if (medium >= 3) {
    return {
      ...counts, level: 'revise', label: '改完再签',
      summary: `有 ${medium} 处建议先改再签，改完再落笔更稳妥。` + pendingNote + coverageNote,
      topFixes: reminders.sort(byLocation).slice(0, 3),
    };
  }
  if (pendingHigh) {
    return {
      ...counts, level: 'care', label: '先核对原文', summary: pendingNote + coverageNote,
      topFixes: reminders.sort(byLocation).slice(0, 2),
    };
  }
  if (partial && coverage) {
    const { reviewedPages, totalPages, missingPages } = coverage;
    if (missingPages === 0 && issueNote) {
      const findings = medium ? `已识别部分有 ${medium} 处提示` : '已识别部分暂未发现明显风险';
      return {
        ...counts, level: 'care', label: medium ? '材料可能不完整，请先核对' : findings,
        summary: `已识别 ${reviewedPages} 页，${findings}；但${issueNote}。建议补拍或补全后再进行完整审查。`,
        topFixes: reminders.sort(byLocation).slice(0, 2),
      };
    }
    const findings = medium ? `已识别部分有 ${medium} 处提示` : '已识别部分未发现明显风险';
    const gap = missingPages > 0 ? `还有 ${missingPages} 页未识别或未完成${issueNote ? '，' + issueNote : ''}` : '部分审查未完成';
    return {
      ...counts, level: 'care', label: '材料不完整，无法判断',
      summary: `已识别 ${reviewedPages} / ${totalPages} 页，${findings}；${gap}，无法判断整份合同风险，请补全后重新审查。`,
      topFixes: reminders.sort(byLocation).slice(0, 2),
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
