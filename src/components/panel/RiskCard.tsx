import type { RiskItem } from '@/lib/types';

const levelStyles = {
  high: { label: '高危', badge: 'bg-risk-high-bg text-risk-high', border: 'border-l-risk-high' },
  medium: { label: '提示', badge: 'bg-risk-medium-bg text-risk-medium', border: 'border-l-risk-medium' },
  info: { label: '说明', badge: 'bg-risk-info-bg text-risk-info', border: 'border-l-risk-info' },
};

export default function RiskCard({ risk }: { risk: RiskItem }) {
  const style = levelStyles[risk.level];
  const basis = risk.statute ? `${risk.statute.code}${risk.statute.article}。${risk.statute.text}` : '合同原文。';

  return (
    <article className={`rounded-control border border-l-[3px] border-border bg-surface px-3 py-2 text-auxiliary ${style.border}`}>
      <header className="flex items-baseline gap-2">
        <span className={`shrink-0 rounded px-1.5 py-0.5 font-semibold ${style.badge}`}>{style.label}</span>
        <h3 className="text-body font-semibold text-primary-dark">{risk.title}</h3>
      </header>
      <blockquote className="my-2 break-words rounded-control bg-risk-info-bg px-2.5 py-1.5">
        {risk.quote}
      </blockquote>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
        <dt className="font-semibold text-primary-dark">依据</dt>
        <dd>{basis}</dd>
        <dt className="font-semibold text-primary-dark">问题</dt>
        <dd>{risk.issue}</dd>
        <dt className="font-semibold text-primary-dark">建议</dt>
        <dd>{risk.advice}</dd>
      </dl>
    </article>
  );
}
