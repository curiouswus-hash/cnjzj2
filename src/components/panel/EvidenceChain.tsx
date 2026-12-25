'use client';

import { selfCheckDimension } from '@/lib/agent/plan-rules';
import type { ContractType, RiskItem, RiskVerification, ToolTrace } from '@/lib/types';
import { isPendingHigh, pendingHighLabel } from '@/lib/review-summary';

const verificationText = {
  supported: '通过：结论中的事实均能在引文中找到依据',
  weak: '部分超出引文（已降为提示）',
  unsupported: '待核对：引文不足以支持完整结论',
  pending: '逐句核验未完成',
};
const grading = {
  high: ['高危', '可能造成较大金额损失或限制核心权利'],
  medium: ['提示', '有明确但相对有限的损害'],
  info: ['说明', '签署前值得确认的具体事项'],
} as const;
const completeness = { high: '高', medium: '中', low: '低' };

function Notes({ items }: { items?: string[] }) {
  if (!items?.length) return null;
  return (
    <ul className="list-disc pl-4 text-risk-medium">
      {items.map((text, i) => <li key={i}>{text}</li>)}
    </ul>
  );
}

const calculationFields: [string, string, string][] = [
  ['contractTermMonths', '劳动合同期限', '个月'], ['maxMonths', '试用期上限', '个月'],
  ['trainingCost', '专项培训费', '元'], ['serviceMonths', '服务期', '个月'], ['servedMonths', '按已履行', '个月'],
  ['maxPenalty', '违约金上限', '元'], ['rent', '计费租金', '元'], ['days', '逾期', '天'],
  ['annualizedRatePercent', '简单年化率', '%'], ['penalty', '逾期违约金', '元'],
  ['monthlyWage', '月工资', '元'], ['hours', '按加班', '小时'], ['multiplier', '参考倍率', '倍'], ['amount', '参考金额', '元'],
];

function ToolCalculations({ tools }: { tools?: ToolTrace[] }) {
  if (!tools?.length) return null;
  return (
    <section aria-label="工具计算" className="mt-2 space-y-2">
      <h5>工具计算</h5>
      {tools.map(({ name, summary, input, result }, index) => {
        const reference = result.applicable === false || result.referenceOnly === true;
        const notes = Array.isArray(result.notes) ? result.notes.filter((note): note is string => typeof note === 'string') : [];
        const visibleNotes = reference
          ? [notes.find((note) => /不直接适用|仅作参照/.test(note))]
          : notes.slice(0, 2);
        const values = calculationFields.flatMap(([key, label, unit]) => {
          const value = result[key] ?? input[key];
          if (typeof value !== 'number') return [];
          return [label + ' ' + (unit === '元' || unit === '%' ? value.toFixed(2) : value) + ' ' + unit];
        });
        return (
          <div key={index} className="space-y-1.5 rounded-control border border-border bg-surface p-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <code className="font-semibold text-primary-dark">{name}</code>
              {reference && <span className="rounded-[5px] bg-risk-medium-bg px-1.5 py-0.5 font-semibold text-risk-medium">仅参照 · 不直接适用本协议</span>}
            </div>
            <p>{summary.replace(/^【仅参照】\s*/u, '')}</p>
            {values.length > 0 && <p className="font-medium tabular-nums text-primary-dark">{values.join(' · ')}</p>}
            {typeof result.law === 'string' && <p>{reference ? '参照条文：' : '依据：'}{result.law}</p>}
            {visibleNotes.map((note) => note && <p key={note} className="text-risk-info">{note}</p>)}
          </div>
        );
      })}
      <p className="text-risk-info">计算结果仅供参考。</p>
    </section>
  );
}

const contractLabels = { tripartite: '三方协议', internship: '实习协议', lease: '租房合同' };

function Retrieval({ risk, contractType }: { risk: RiskItem; contractType?: ContractType }) {
  if (risk.dimensionId === selfCheckDimension.id) return <p>合同自检，无需检索法条</p>;
  const { retrieval, statute } = risk;
  return (
    <>
      {retrieval?.query && <p>检索词 · {retrieval.query}</p>}
      {!!retrieval?.candidates?.length && (
        <ul aria-label="检索候选" className="my-1 flex flex-wrap gap-1">
          {retrieval.candidates.map(({ id, code, article, selected }) => {
            const chosen = statute && (selected ?? id === retrieval.selectedId);
            return (
              <li key={id} className={`max-w-full rounded px-1.5 py-0.5 ${chosen ? 'bg-primary-light font-semibold text-primary-dark' : 'bg-surface text-risk-info'}`}>
                {code}{article}{chosen && ' · 已选'}
              </li>
            );
          })}
        </ul>
      )}
      {statute && contractType && (
        <p className="mt-1 text-auxiliary font-medium text-primary">适用性核对 · 适用于{contractLabels[contractType]}</p>
      )}
      <p>{statute ? `最终引用 · ${statute.code}${statute.article}。${statute.text}` : '未引用具体法条，依据一般法律原则'}</p>
    </>
  );
}

// A trial edit changes one contiguous range inside a longer context window.
function EditComparison({ before = '', after = '' }: { before?: string; after?: string }) {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  let tail = 0;
  while (start < limit && before[start] === after[start]) start++;
  while (tail < limit - start && before.at(-1 - tail) === after.at(-1 - tail)) tail++;

  function excerpt(label: string, text: string, tone: string) {
    const end = text.length - tail;
    return (
      <div className="mt-1">
        <span className="text-risk-info">{label}</span>
        <pre aria-label={label} tabIndex={0} className="relative max-h-36 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 font-sans focus-visible:outline-primary">
          {text.slice(0, start)}<mark className={`${tone} empty:border-l-2 empty:border-current`}>{text.slice(start, end)}</mark>{text.slice(end)}
        </pre>
      </div>
    );
  }

  return (
    <>
      {excerpt('修改前', before, 'bg-risk-high-bg text-risk-high')}
      {excerpt('试改后', after, 'bg-success-bg text-success')}
    </>
  );
}

function EditReview({ edit }: { edit?: RiskVerification['edit'] }) {
  if (!edit) return <p>本次未提供结构化试改（快速模式或自检结论无试改）</p>;
  return (
    <>
      {edit.status === 'ready' ? (
        <>
          {!!edit.problems?.length && <p className="text-risk-medium">试改未通过复核，请核对后再使用。</p>}
          <EditComparison before={edit.before} after={edit.after} />
        </>
      ) : (
        <p>{edit.status === 'negotiate' ? '需协商' : '试改未通过'}{edit.advice && ` · ${edit.advice}`}</p>
      )}
      <Notes items={edit.problems} />
    </>
  );
}

export default function EvidenceChain({ risk, imageLabel, contractType }: { risk: RiskItem; imageLabel?: string; contractType?: ContractType }) {
  const { verification, challengeHistory, level, confidence } = risk;
  const [label, explanation] = grading[level];
  return (
    <details className="mt-2 scroll-mt-12 cursor-auto rounded-control bg-quote px-2.5 [overflow-wrap:anywhere]"
      onClick={(event) => event.stopPropagation()}
      onToggle={({ currentTarget }) => {
        if (!currentTarget.open) return;
        for (const mark of currentTarget.querySelectorAll('pre mark')) {
          const box = mark.parentElement;
          if (box) box.scrollTop = mark.getBoundingClientRect().top - box.getBoundingClientRect().top - 32;
        }
      }}>
      <summary className="min-h-11 cursor-pointer rounded-control py-3 font-semibold text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        AI 怎么判断的
      </summary>
      <p className="mb-2 text-auxiliary text-risk-info">原文 → 法条/检索 → 逐句核验 → 试改 → 结论</p>
      <ol className="list-decimal space-y-3 pl-4 pb-3 marker:font-semibold marker:text-primary-dark [&_h5]:font-semibold [&_h5]:text-primary-dark">
        <li>
          <h5>原文定位</h5>
          <p className="text-risk-info">
            {risk.dimensionId === selfCheckDimension.id && '合同自检 · '}
            {imageLabel ? `${imageLabel}，未精确定位` : risk.quoteRange ? '已精确定位' : '未能精确定位'}
          </p>
          <blockquote className="whitespace-pre-line font-serif">{risk.quote}</blockquote>
        </li>
        <li>
          <h5>检索依据</h5>
          <Retrieval risk={risk} contractType={contractType} />
          <ToolCalculations tools={risk.tools} />
        </li>
        <li>
          <h5>逐句核验</h5>
          <p>{verification ? verificationText[verification.status] : '本条未执行逐句核验（当前仅对高危结论执行）'}</p>
          {verification?.reason && <p className="text-risk-info">{verification.reason}</p>}
          <Notes items={verification?.missing} />
        </li>
        <li>
          <h5>试改复核</h5>
          <EditReview edit={verification?.edit} />
        </li>
        <li>
          <h5>结论</h5>
          <p>{isPendingHigh(risk) ? pendingHighLabel : label} · 证据完整度{completeness[confidence]}</p>
          <p>{explanation}</p>
          {risk.exaggerated && <p>结论可能超出引文范围，已降低风险等级。</p>}
          {verification?.status === 'pending' && <p>核验尚未完成，请人工确认原文条件。</p>}
          <p className="text-risk-info">证据完整度不是概率置信度</p>
          {!!challengeHistory?.length && <p>已复核 {challengeHistory.length} 次</p>}
        </li>
      </ol>
    </details>
  );
}
