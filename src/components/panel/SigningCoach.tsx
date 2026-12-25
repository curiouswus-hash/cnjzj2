'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { copyText } from '@/lib/clipboard';
import { buildRebuttals, buildSigningChecklist, formatCountdown } from '@/lib/coach/rebuttals';
import { getDecisionSummary, getFixesTitle, type DecisionSummary, type ReviewCoverage } from '@/lib/review-summary';
import type { ContractType, RiskItem } from '@/lib/types';

type Props = {
  coverage?: ReviewCoverage;
  open: boolean;
  risks: RiskItem[];
  contractType: ContractType | undefined;
  fileName: string;
  onClose: () => void;
  onLocate: (risk: RiskItem) => void;
  onFinish?: (progress: { checked: number; total: number }) => void;
};

const steps = [
  { name: '看结论', time: '0:00–0:45' },
  { name: '改条款', time: '0:45–1:30' },
  { name: '问对方', time: '1:30–2:15' },
  { name: '现场核对', time: '2:15–3:00' },
];
const levels = {
  high: { name: '高危', color: 'bg-risk-high-bg text-risk-high' },
  medium: { name: '提示', color: 'bg-risk-medium-bg text-risk-medium' },
  info: { name: '说明', color: 'bg-risk-info-bg text-risk-info' },
};
const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const button = `h-9 px-3 text-[13px] leading-none shrink-0 rounded-control font-semibold disabled:opacity-50 ${focus}`;
const secondary = `${button} text-primary enabled:hover:bg-primary-light`;
const heading = 'text-heading-sm font-semibold text-primary-dark';
const toolbar = 'flex flex-wrap items-center justify-between gap-x-2';

function Countdown() {
  const [seconds, setSeconds] = useState(180);
  const [running, setRunning] = useState(false);
  const active = running && seconds > 0;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setSeconds((left) => Math.max(0, left - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  return (
    <div className="flex flex-wrap items-center gap-1.5 mobile:w-full">
      <span role="timer" aria-live="off" aria-label="剩余时间" className="mr-2 text-[24px] font-semibold tabular-nums text-primary-dark">
        {formatCountdown(seconds)}
      </span>
      <button data-compact type="button" className={`${secondary} min-w-20 border border-border mobile:ml-auto`}
        disabled={!seconds} onClick={() => setRunning(!running)}>
        {active ? '暂停' : seconds < 180 ? '继续' : '开始计时'}
      </button>
      <button data-compact type="button" className={secondary} onClick={() => { setRunning(false); setSeconds(180); }}>重置</button>
      {!seconds && <p role="status" className="w-full text-auxiliary text-risk-medium">时间到，可按步骤继续核对</p>}
    </div>
  );
}

function CopyButton({ label, text }: { label: string; text: string }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 1500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    setFeedback(await copyText(text) ? '已复制' : '请手动复制');
  }

  return (
    <button data-compact type="button" className={secondary} aria-live="polite" disabled={!text} onClick={copy}>
      {feedback || label}
    </button>
  );
}

function numbered(lines: string[]) {
  return lines.map((line, i) => `${i + 1}. ${line}`).join('\n');
}

function Conclusion({ decision, onLocate }: { decision: DecisionSummary; onLocate: Props['onLocate'] }) {
  const { high, pendingHigh, medium, info, level, label, summary, topFixes } = decision;
  const tone = level === 'revise' ? levels.high.color : level === 'care' ? levels.medium.color : 'bg-success-bg text-success';
  return (
    <>
      <div className={`rounded-control p-4 ${tone}`}>
        <div className={toolbar}>
          <h3 className="text-heading-lg font-semibold">{label}</h3>
          <span className="tabular-nums">{high} 高危{pendingHigh > 0 && ` / ${pendingHigh} 高危线索待核验`} / {medium} 提示 / {info} 说明</span>
        </div>
        <p className="mt-1 text-black">{summary}</p>
      </div>
      {topFixes.length ? (
        <>
          <h3 className={`${heading} mt-5`}>{getFixesTitle(decision)}</h3>
          <ol className="divide-y divide-border">
            {topFixes.map((risk) => (
              <li key={risk.id} className="flex items-center gap-2 py-3">
                <div className="min-w-0 flex-1">
                  <h4 className="font-semibold">
                    <span className={`mr-2 inline-block rounded-[4px] px-2 py-0.5 text-auxiliary ${levels[risk.level].color}`}>
                      {levels[risk.level].name}
                    </span>
                    {risk.title}
                  </h4>
                  <p className="mt-1 text-risk-info">{risk.issue.split(/[。！？!?]/, 1)[0]}</p>
                </div>
                <button data-compact type="button" className={`${secondary} border border-border`} onClick={() => onLocate(risk)}
                  disabled={!risk.quoteRange && risk.approxPage === undefined}>看原文</button>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="mt-4 text-risk-info">{pendingHigh ? '请先在「全部」中查看待核验的高危线索。'
          : level === 'low' ? '暂无明显风险，继续核对下面的问题与清单' : '请补全材料后重新审查。'}</p>
      )}
    </>
  );
}

function Amendments({ fixes }: { fixes: RiskItem[] }) {
  if (!fixes.length) return <p>暂无优先修改项，请继续核对问题与清单。</p>;
  return (
    <>
      <div className={toolbar}>
        <h3 className={heading}>只改这一条，其他条款不变</h3>
        <CopyButton label="复制全部修改清单" text={numbered(fixes.map(({ title, advice }) => `${title}：${advice}`))} />
      </div>
      <ol className="divide-y divide-border">
        {fixes.map(({ id, title, advice }, i) => (
          <li key={id} className="pb-4 pt-2">
            <div className={toolbar}>
              <h4 className="font-semibold">{i + 1}. {title}</h4>
              <CopyButton label="复制改法" text={advice} />
            </div>
            <p className="whitespace-pre-wrap rounded-control bg-quote p-3">{advice}</p>
          </li>
        ))}
      </ol>
    </>
  );
}

function Questions({ questions, topFixes }: DecisionSummary) {
  return (
    <>
      <div className={toolbar}>
        <h3 className={heading}>签字前问对方的 3 个问题</h3>
        <CopyButton label="复制 3 个问题" text={numbered(questions)} />
      </div>
      <ol className="list-decimal space-y-1 pl-5 marker:font-semibold marker:text-primary">
        {questions.map((question) => <li key={question}>{question}</li>)}
      </ol>
      {!!topFixes.length && (
        <div className="mt-5 space-y-2">
          <div className={toolbar}>
            <h3 className={heading}>对方可能怎么说</h3>
            <p className="text-[13px] text-risk-info">语气可以平和，只谈这一条</p>
          </div>
          {topFixes.map((risk, i) => (
            <details key={risk.id} open={i === 0} className="rounded-control border border-border">
              <summary className={`min-h-9 cursor-pointer rounded-control bg-primary-light px-3 py-2 font-semibold text-primary-dark ${focus}`}>
                {risk.title}
              </summary>
              <ul className="divide-y divide-border px-4">
                {buildRebuttals(risk).map(({ objection, response, basis }) => (
                  <li key={objection} className="pb-1 pt-3">
                    <p className="text-risk-info">对方可能说：{objection}</p>
                    <p className="mt-1"><strong className="text-primary-dark">你可以回：</strong>{response}</p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-auxiliary text-risk-info">{basis}</span>
                      <CopyButton label="复制回应" text={response} />
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}
    </>
  );
}

export default function SigningCoach({ open, risks, coverage, contractType, fileName, onClose, onLocate, onFinish }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [step, setStep] = useState(0);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const decision = getDecisionSummary(risks, coverage, contractType);
  const checklist = buildSigningChecklist(contractType);
  const pending = checklist.filter(({ id }) => !checked[id]);
  const checkedCount = checklist.length - pending.length;

  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, [open]);

  function close() {
    dialog.current?.close();
    onClose();
  }

  const currentStep = steps[step];
  if (!open || !currentStep) return null;
  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto h-[46rem] max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-hidden rounded-surface bg-surface text-body shadow-xl backdrop:bg-black/35 open:flex open:flex-col mobile:m-0 mobile:h-dvh mobile:max-h-none mobile:w-full mobile:max-w-none mobile:rounded-[0px]">
      <header className="shrink-0 border-b border-border px-5 pt-3.5 mobile:px-4 mobile:pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-4 mobile:flex-wrap mobile:gap-2">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-heading-lg font-semibold text-primary-dark">签前 3 分钟</h2>
            <p className="truncate text-auxiliary text-risk-info" title={fileName}>{fileName}</p>
          </div>
          <button data-compact type="button" className={`${focus} order-last grid size-9 place-items-center rounded-control text-xl leading-none text-risk-info hover:bg-page mobile:order-none`} onClick={close}>
            <span aria-hidden="true">×</span><span className="sr-only">退出陪签</span>
          </button>
          <Countdown />
        </div>
        <nav aria-label="陪签步骤" className="mt-4 grid grid-cols-4 gap-1 mobile:mt-2">
          {steps.map(({ name }, i) => (
            <button data-compact key={name} type="button" aria-current={step === i ? 'step' : undefined} onClick={() => setStep(i)}
              className={`h-9 px-3 text-[13px] leading-none rounded-t-control border-b-2 border-transparent font-semibold text-risk-info hover:bg-page aria-[current=step]:border-primary aria-[current=step]:bg-primary-light aria-[current=step]:text-primary-dark mobile:px-1 ${focus}`}>
              {name}
            </button>
          ))}
        </nav>
      </header>
      <div key={step} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-3.5 [overflow-wrap:anywhere] mobile:p-4">
        <p role="status" className="mb-3 flex justify-between text-[13px] tabular-nums text-risk-info mobile:mb-1">
          <span>第 {step + 1} / 4 步<span className="sr-only">{currentStep.name}</span></span>
          <span>建议时间 {currentStep.time}</span>
        </p>
        {step === 0 && <Conclusion decision={decision} onLocate={(risk) => { close(); onLocate(risk); }} />}
        {step === 1 && <Amendments fixes={decision.topFixes} />}
        {step === 2 && <Questions {...decision} />}
        {step === 3 && (
          <>
            <div className={toolbar}>
              <h3 role="status" className={heading}>已核对 {checkedCount} / {checklist.length}</h3>
              <CopyButton label="复制未核对项" text={pending.map(({ text }) => text).join('\n')} />
            </div>
            <progress aria-label="核对进度" className="mb-2 block h-1.5 w-full accent-primary"
              max={checklist.length} value={checkedCount} />
            <ul className="divide-y divide-border">
              {checklist.map(({ id, text }) => (
                <li key={id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1 hover:bg-quote">
                    <input type="checkbox" className={`peer size-5 shrink-0 accent-primary ${focus}`}
                      checked={!!checked[id]} onChange={() => setChecked((prev) => ({ ...prev, [id]: !prev[id] }))} />
                    <span className="peer-checked:text-success">{text}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <footer className="flex shrink-0 items-center gap-3 border-t border-border px-5 py-3.5 mobile:flex-wrap mobile:gap-2 mobile:p-4 mobile:pb-[max(1rem,env(safe-area-inset-bottom))]">
        <p className="mr-auto text-auxiliary text-risk-info mobile:w-full">仅供参考</p>
        <button data-compact type="button" className={`${secondary} min-w-24 border border-border mobile:flex-1`}
          disabled={step === 0} onClick={() => setStep(step - 1)}>上一步</button>
        <button data-compact type="button" className={`${button} min-w-32 bg-primary text-surface hover:bg-primary-dark mobile:flex-[2]`}
          onClick={() => {
            if (step < steps.length - 1) setStep(step + 1);
            else {
              onFinish?.({ checked: checkedCount, total: checklist.length });
              close();
            }
          }}>
          {step === steps.length - 1 ? '完成签前核对' : '下一步'}
        </button>
      </footer>
    </dialog>
  );
}
