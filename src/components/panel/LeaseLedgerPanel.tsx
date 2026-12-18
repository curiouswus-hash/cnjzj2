'use client';

import { useMemo, useState } from 'react';
import { buildLeasePlan, extractLeaseLedger, type LeaseInputs, type PlanNode } from '@/lib/ledger/lease-ledger';
import { locateQuote } from '@/lib/pdf/locate';
import type { DocIndex } from '@/lib/types';

type Props = { doc: DocIndex; onLocateRange: (range: { start: number; end: number }) => void };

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

export default function LeaseLedgerPanel({ doc, onLocateRange }: Props) {
  const ledger = useMemo(() => extractLeaseLedger(doc.fullText), [doc.fullText]);
  const initial = {
    monthlyRent: String(ledger.monthlyRent.value ?? ''),
    deposit: String(ledger.depositAmount.value ?? ''),
    startDate: ledger.startDate.value ?? '',
    termMonths: String(ledger.termMonths.value ?? ''),
  };
  const [values, setValues] = useState(initial);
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

  function locate(quote?: string) {
    const range = quote && locateQuote(doc, quote);
    return range ? (
      <button type="button" onClick={() => onLocateRange(range)}
        className="min-h-11 shrink-0 rounded-control px-1 font-semibold text-primary hover:underline focus-visible:outline-primary">
        看原文
      </button>
    ) : null;
  }

  const cards = [
    {
      label: plan.firstPeriodMonths === 1 ? '首月需准备' : '首期需准备',
      value: plan.upfront == null ? '待输入月租金/押金' : money(plan.upfront),
      hint: `押金 + ${plan.firstPeriodMonths} 个月租金`,
    },
    {
      label: '合同期总租金',
      value: plan.totalRent == null ? (plan.termMonths ? '待输入月租金' : '待补充期限') : money(plan.totalRent),
      hint: [plan.termMonths && `${plan.termMonths} 个月`, ledger.increasePercent.value && '按年递增', '未扣减免租期'].filter(Boolean).join(' · '),
    },
    {
      label: '逾期违约金',
      value: rate == null ? '合同未明确' : plan.annualizedRatePercent == null ? '费率待核对' : `日万分之${rate} ≈ 年化 ${plan.annualizedRatePercent}%`,
      hint: plan.lateFee30 != null && plan.monthlyRent != null
        ? `以月租金 ${money(plan.monthlyRent)} 逾期 30 天测算 ${money(plan.lateFee30)}` : rate == null ? '日费率未明确' : '待输入月租金',
    },
    {
      label: '押金',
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
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 pt-2 text-[13px] leading-5 [overflow-wrap:anywhere] mobile:px-3 mobile:pt-3">
      <header className="mb-3">
        <h2 className="text-heading-md font-bold text-primary-dark">时间轴账本</h2>
        <p className="font-medium">把合同读成一张日程表和一笔账</p>
        <p className="mt-1 text-auxiliary text-risk-info">按合同文字自动整理，金额为测算参考；以合同原文为准，不构成法律意见。本页只在本机计算，不发送给模型。</p>
      </header>
      {empty && <p className="mb-3 rounded-control bg-risk-info-bg p-3">未识别到租金、押金等账目条款，请对照合同原文核对。</p>}
      <dl aria-live="polite" className="grid grid-cols-2 gap-2">
        {cards.map(({ label, value, hint }, index) => (
          <div key={label} className={`rounded-surface border p-2.5 ${index === 0 ? 'border-primary/15 bg-primary-light' : 'border-border'}`}>
            <dt className="text-risk-info">{label}</dt>
            <dd className={`my-1 font-bold leading-snug tabular-nums text-primary-dark ${value.startsWith('¥') ? 'text-heading-lg' : 'text-body'}`}>{value}</dd>
            <dd className="text-auxiliary text-risk-info">{hint}</dd>
          </div>
        ))}
      </dl>

      <fieldset className="mt-3 min-w-0">
        <legend className="w-full">
          <span className="flex items-center justify-between gap-2">
            <span className="text-heading-sm font-semibold">试算</span>
            {manual && <button type="button" className="min-h-11 font-semibold text-primary hover:underline" onClick={() => setValues(initial)}>恢复合同值</button>}
          </span>
        </legend>
        <div className="mt-1 grid grid-cols-2 gap-2.5">
          {controls.map(({ key, label, placeholder }) => (
            <label key={key} className="min-w-0">
              {label}
              <input type={key === 'startDate' ? 'date' : 'number'} min={key === 'startDate' ? undefined : key === 'termMonths' ? 1 : 0}
                step={key === 'startDate' ? undefined : key === 'termMonths' ? 1 : 0.01}
                value={values[key]} placeholder={placeholder}
                onChange={e => setValues({ ...values, [key]: e.target.value })}
                className="mt-1 block min-h-11 w-full min-w-0 rounded-control border border-border bg-white px-2 text-body tabular-nums placeholder:text-auxiliary focus:border-primary focus:outline-primary" />
            </label>
          ))}
        </div>
        <p className="mt-2 text-auxiliary text-risk-info">测算仅供参考，以合同原文为准。{cap != null && ledger.depositAmount.value == null && '押金留空时按合同上限试算。'}</p>
        <ul className="mt-1 space-y-0.5 text-auxiliary text-risk-info" role="status">
          {plan.warnings.map(note => <li key={note} className={/忽略|超过|超出/.test(note) ? 'text-risk-medium' : ''}>{note}</li>)}
        </ul>
      </fieldset>

      <h3 className="mb-3 mt-5 border-t border-border pt-4 text-heading-sm font-semibold">租赁时间轴</h3>
      <ol className="ml-1">
        {plan.nodes.map(item => (
          <li key={item.id} className="relative border-l border-border pb-4 pl-4 last:border-transparent">
            <span aria-hidden="true" className={`absolute -left-[5px] top-1.5 size-[9px] rounded-[50%] ring-2 ring-white ${dots[item.kind]}`} />
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-semibold tabular-nums text-primary-dark">{item.date ?? item.timing}</span>
                <div className="flex flex-wrap items-center gap-x-2 text-body font-semibold">
                  <span>{item.label}</span>
                  {item.amount != null && <span className="tabular-nums text-primary-dark">{money(item.amount)}</span>}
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
                <dt className="font-semibold">{label}</dt>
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
