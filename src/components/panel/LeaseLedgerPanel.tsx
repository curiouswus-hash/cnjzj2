'use client';

import ModuleHeader from './ModuleHeader';
import { useMemo, useState } from 'react';
import { buildLeasePlan, extractLeaseLedger, type LeaseInputs, type PlanNode } from '@/lib/ledger/lease-ledger';
import { locateQuote } from '@/lib/pdf/locate';
import type { DocIndex } from '@/lib/types';

export type LedgerValues = { monthlyRent: string; deposit: string; startDate: string; termMonths: string };
type Props = {
  doc: DocIndex;
  approxHighlight?: boolean;
  onLocateRange: (range: { start: number; end: number }) => void;
  values?: LedgerValues;
  onValuesChange?: (values: LedgerValues) => void;
};

const currency = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const money = (amount: number) => '¥' + currency.format(amount);
const dots: Record<PlanNode['kind'], string> = {
  signing: 'bg-primary', start: 'bg-success', payment: 'bg-primary', increase: 'bg-risk-medium',
  freeRentEnd: 'bg-success', notice: 'bg-risk-medium', end: 'bg-risk-medium', depositReturn: 'bg-success',
};
const bearerLabels = { landlord: '甲方承担', tenant: '乙方承担', unknown: '未明确' };
const controls = [
  { key: 'monthlyRent', label: '月租金（元）', placeholder: '合同未填写，可输入试算' },
  { key: 'deposit', label: '押金（元）', placeholder: '可留空' },
  { key: 'startDate', label: '起租日', placeholder: '' },
  { key: 'termMonths', label: '租赁期限（月）', placeholder: '合同未填写' },
] as const;

function Source({ label }: { label: string }) {
  const tone = label === '试算' ? 'bg-risk-medium-bg text-risk-medium'
    : label === '来自合同' ? 'bg-primary-light text-primary-dark' : 'bg-page text-ink-soft';
  return <span className={`inline-block shrink-0 rounded-[4px] px-1.5 text-auxiliary font-medium ${tone}`}>{label}</span>;
}

export default function LeaseLedgerPanel({ doc, approxHighlight, onLocateRange, values: controlledValues, onValuesChange }: Props) {
  const ledger = useMemo(() => extractLeaseLedger(doc.fullText), [doc.fullText]);
  const initial = useMemo(() => ({
    monthlyRent: String(ledger.monthlyRent.value ?? ''),
    deposit: String(ledger.depositAmount.value ?? ''),
    startDate: ledger.startDate.value ?? '',
    termMonths: String(ledger.termMonths.value ?? ''),
  }), [ledger]);
  const [localValues, setLocalValues] = useState(initial);
  const values = controlledValues ?? localValues;
  const updateValues = onValuesChange ?? setLocalValues;
  const inputs: LeaseInputs = {};
  for (const { key } of controls) {
    if (values[key] === initial[key]) continue;
    if (key === 'startDate') inputs.startDate = values[key];
    else inputs[key] = values[key] ? Number(values[key]) : null;
  }
  const plan = buildLeasePlan(ledger, inputs);
  const cap = ledger.depositMonthsCap.value;
  const rate = ledger.lateRatePerTenThousand.value;
  const manual = Object.keys(inputs).length > 0;
  const empty = !ledger.fees.length && !ledger.repairRef && !Object.values(ledger).some(item => 'ref' in item && item.ref);
  const estimated = plan.deposit != null && cap != null && ledger.depositAmount.value == null
    && (inputs.deposit == null || inputs.deposit < 0);

  const rentChanged = inputs.monthlyRent != null && plan.monthlyRent !== ledger.monthlyRent.value;
  const termChanged = inputs.termMonths != null && plan.termMonths !== ledger.termMonths.value;
  const startChanged = inputs.startDate != null && plan.startDate !== ledger.startDate.value;
  const depositChanged = estimated || ((rentChanged || inputs.deposit != null) && plan.deposit !== ledger.depositAmount.value);
  const firstEstimated = rentChanged || depositChanged || ledger.paymentCycle.value == null;

  function nodeEstimated(item: PlanNode) {
    switch (item.kind) {
      case 'signing': return item.amount != null && firstEstimated;
      case 'payment': return item.amount != null && (rentChanged || ledger.paymentCycle.value == null);
      case 'start': return startChanged;
      case 'freeRentEnd':
      case 'increase': return !!item.date && startChanged;
      case 'notice':
      case 'end': return !!item.date && (startChanged || termChanged);
      case 'depositReturn': return false;
    }
  }

  function locate(quote?: string) {
    const range = quote && locateQuote(doc, quote);
    return range ? (
      <button data-compact type="button" onClick={() => onLocateRange(range)}
        className="h-7 text-[12px] leading-none shrink-0 rounded-control px-1.5 font-semibold text-primary hover:underline focus-visible:outline-primary">
        看原文
      </button>
    ) : null;
  }

  const cards = [
    {
      label: plan.firstPeriodMonths === 1 ? '首月需准备' : '首期需准备',
      source: plan.upfront == null ? '待输入' : firstEstimated ? '试算' : '按合同计算',
      value: plan.upfront == null ? '待输入月租金/押金' : money(plan.upfront),
      hint: `押金 + ${plan.firstPeriodMonths} 个月租金`,
    },
    {
      label: '合同期总租金',
      source: plan.totalRent == null ? '待输入' : rentChanged || termChanged ? '试算' : '按合同计算',
      value: plan.totalRent == null ? (plan.termMonths ? '待输入月租金' : '待补充期限') : money(plan.totalRent),
      hint: [plan.termMonths && `${plan.termMonths} 个月`, ledger.increasePercent.value && '按年递增', '未扣减免租期'].filter(Boolean).join(' · '),
    },
    {
      label: '逾期违约金（合同费率）',
      source: rate == null ? '合同未填写' : '来自合同',
      value: rate == null ? '合同未明确' : plan.annualizedRatePercent == null ? '费率待核对' : `日万分之${rate === 3 ? '三' : rate}（${Number((rate / 100).toFixed(8))}%/天）≈ 年化 ${plan.annualizedRatePercent}%`,
      hint: plan.lateFee30 != null && plan.monthlyRent != null
        ? `以月租 ${money(plan.monthlyRent)} 逾期 30 天测算 ${money(plan.lateFee30)}（试算）`
        : ledger.lateRatePerTenThousand.note ?? (rate == null ? '合同未写日费率，未做默认' : plan.monthlyRent == null ? '待输入月租金' : '请核对租金和费率'),
    },
    {
      label: plan.deposit == null && cap != null ? '押金上限' : '押金',
      source: depositChanged ? '试算' : plan.deposit != null || cap != null ? '来自合同' : '待输入',
      value: plan.deposit != null ? money(plan.deposit) : cap != null ? `不超过 ${cap} 个月租金` : '待输入押金',
      hint: estimated ? '按上限试算，实际金额待确认' : plan.deposit == null && cap != null ? '合同未填写具体金额'
        : cap != null ? `合同上限为 ${cap} 个月租金` : ledger.depositAmount.note ?? '按实际约定核对',
    },
  ];
  const rules = [
    ['月租金', ledger.monthlyRent],
    ['押金金额', ledger.depositAmount],
    ['租赁期限', ledger.termMonths],
    ['付款周期', ledger.paymentCycle],
    ['押金上限', ledger.depositMonthsCap],
    ['逾期费率', ledger.lateRatePerTenThousand],
    ['押金退还', ledger.depositReturnWorkdays],
    ['退房期限', ledger.checkoutDays],
    ['提前通知', ledger.noticeDays],
  ] as const;

  return (
    <section aria-label="时间轴账本" tabIndex={0}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-2 text-[13px] leading-5 mobile:text-[15px] mobile:leading-7 [overflow-wrap:anywhere] mobile:px-3 mobile:pt-3">
      <header className="mb-3">
        <ModuleHeader title="时间轴账本" tone="emerald" description="付款、退租、押金时间表" />
        {approxHighlight && <p className="mt-2 text-auxiliary text-risk-info">扫描件/照片按段落近似高亮</p>}
        <p className="mt-2">点“看原文”核对条款。缺少的金额和日期可在“试算”里填写。年化是折算成年利率便于比较，不是实际利息。</p>
        <details className="text-auxiliary text-risk-info">
          <summary className="h-8 cursor-pointer py-1.5 text-[12.5px] font-semibold leading-5 text-success">数字怎么算的？</summary>
          例如，日万分之三 = 每欠 10,000 元每天 3 元（0.03%/天）。年化 10.95% = 0.03% × 365，按单利折算，只用于比较高低，不是实际利息或固定费用。实际违约金按合同约定基数和逾期天数计算。合同没写费率时显示“合同未明确”，不会默认。
        </details>
      </header>
      {empty && <p className="mb-3 rounded-control bg-risk-info-bg p-3">未识别到租金、押金等账目条款，请对照合同原文核对。</p>}
      <dl aria-live="polite" className="grid grid-cols-2 gap-2">
        {cards.map(({ label, value, hint, source }, index) => (
          <div key={label} className={`rounded-surface border p-2.5 ${index === 0 ? 'border-primary/15 bg-primary-light' : 'border-border/80'}`}>
            <dt className="flex flex-wrap items-center justify-between gap-1 text-auxiliary text-risk-info">{label}<Source label={source} /></dt>
            <dd className={`my-1 font-bold leading-snug tabular-nums text-primary-dark ${value.startsWith('¥') ? 'text-heading-lg' : 'text-body'}`}>{value}</dd>
            <dd className="text-auxiliary text-risk-info">{hint}</dd>
          </div>
        ))}
      </dl>

      <fieldset className="mt-3 min-w-0">
        <legend className="w-full">
          <span className="flex items-center justify-between gap-2">
            <span className="text-heading-sm font-semibold mobile:text-body">试算（可选，只在本机计算）</span>
            {manual && <button data-compact type="button" className="h-8 text-[12px] leading-none font-semibold text-primary hover:underline" onClick={() => updateValues(initial)}>恢复合同值</button>}
          </span>
        </legend>
        <p className="text-auxiliary text-risk-info">合同已填写的值自动带入。修改后按试算计算，不修改合同原文。</p>
        <div className="mt-1 grid grid-cols-2 gap-2.5">
          {controls.map(({ key, label, placeholder }) => (
            <label key={key} className="min-w-0">
              {label}
              <input type={key === 'startDate' ? 'date' : 'number'} min={key === 'startDate' ? undefined : key === 'termMonths' ? 1 : 0}
                step={key === 'startDate' ? undefined : key === 'termMonths' ? 1 : 0.01}
                value={values[key]} placeholder={placeholder}
                onChange={e => updateValues({ ...values, [key]: e.target.value })}
                className="mt-1 block h-9 w-full min-w-0 rounded-control border border-border bg-surface px-2 text-[13px] tabular-nums placeholder:text-auxiliary focus:border-primary focus:outline-primary" />
            </label>
          ))}
        </div>
        <p className="mt-2 text-auxiliary text-risk-info">仅供参考。{cap != null && ledger.depositAmount.value == null && '押金留空时按合同上限试算。'}</p>
        <ul className="mt-1 space-y-0.5 text-auxiliary text-risk-info" role="status">
          {plan.warnings.map(note => <li key={note} className={/忽略|超过|超出/.test(note) ? 'text-risk-medium' : ''}>{note}</li>)}
        </ul>
      </fieldset>

      <h3 className="mb-3 mt-5 border-t border-border pt-4 text-heading-sm font-semibold">租赁时间轴</h3>
      <ol className="ml-1">
        {plan.nodes.map(item => (
          <li key={item.id} className="relative border-l border-border pb-4 pl-4 last:border-transparent">
            <span aria-hidden="true" className={`absolute -left-[5px] top-1.5 size-[9px] rounded-[50%] ring-2 ring-surface ${dots[item.kind]}`} />
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-semibold tabular-nums text-primary-dark">{item.date ?? item.timing}</span>
                <div className="flex flex-wrap items-center gap-x-2 text-body font-semibold">
                  <span>{item.label}</span>
                  {item.quote && <Source label="来自合同" />}
                  {item.amount != null && <span className="tabular-nums text-primary-dark">{money(item.amount)}</span>}
                  {nodeEstimated(item) && <Source label="试算" />}
                </div>
              </div>
              {locate(item.quote)}
            </div>
            <p className="text-risk-info">{item.detail}</p>
          </li>
        ))}
      </ol>

      <h3 className="border-t border-border pt-4 text-heading-sm font-semibold">费用与规则明细</h3>
      <dl className="divide-y divide-border">
        {rules.map(([label, field]) => {
          const quote = field.ref?.quote;
          if (!quote && !['押金退还', '退房期限', '提前通知'].includes(label)) return null;
          return (
            <div key={label} className="flex items-center justify-between gap-3 py-2">
              <div>
                <dt className="flex flex-wrap items-center gap-2 font-semibold">
                  {label}<Source label={field.value != null ? '来自合同' : '合同未填写'} />
                </dt>
                <dd className="text-risk-info">
                  {label === '退房期限' && field.value != null ? `合同解除后 ${field.value} 日内办理退房手续`
                    : quote?.replace(/\s+/g, '') || '合同未明确'}
                </dd>
              </div>
              {locate(quote)}
            </div>
          );
        })}
        {ledger.fees.map(fee => (
          <div key={fee.name} className="flex items-center gap-3 py-1">
            <dt className="flex-1 font-medium">{fee.name}</dt>
            <dd className="text-risk-info">{bearerLabels[fee.bearer]}</dd>
            {locate(fee.ref?.quote)}
          </div>
        ))}
        {ledger.repairRef && (
          <div className="flex items-center justify-between gap-3 py-2">
            <div>
              <dt className="font-semibold">维修责任</dt>
              <dd className="text-risk-info">{ledger.repairRef.quote.replace(/\s+/g, '')}</dd>
            </div>
            {locate(ledger.repairRef.quote)}
          </div>
        )}
      </dl>
    </section>
  );
}
