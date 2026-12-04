'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useReviewStore } from '@/lib/store/review';
import type { AuditEntry } from '@/lib/types';

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

const interventionIcons: Partial<Record<AuditEntry['type'], string>> = {
  challenge: 'M3.25 3.75a1.75 1.75 0 1 1 2.6 1.53C5.4 5.54 5 5.95 5 6.5M5 8h.01',
  retract: 'm2.75 2.75 4.5 4.5m0-4.5-4.5 4.5',
  uphold: 'm2.25 5.25 1.75 1.75 3.75-4',
};

const rowLayout = 'grid min-w-0 grid-cols-[3.25rem_minmax(0,1fr)] items-start gap-x-2 text-left text-auxiliary';

type Props = {
  expanded: boolean;
  mobileLayout: boolean;
  onToggle: () => void;
  onLocateRisk: (riskId: string) => void;
};

function AuditRow({ entry, dimensionChanged, expanded, onLocateRisk }: Pick<Props, 'expanded' | 'onLocateRisk'> & {
  entry: AuditEntry;
  dimensionChanged: boolean;
}) {
  const { at, type, message, riskId, dimensionId } = entry;
  const date = new Date(at);
  const target = (type === 'challenge' || type === 'retract') ? riskId : undefined;
  const icon = interventionIcons[type];
  const messageId = useId();
  const messageRef = useRef<HTMLSpanElement>(null);
  const [showFullMessage, setShowFullMessage] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const element = messageRef.current;
    if (!element || !expanded || showFullMessage) return;

    const measure = () => setOverflows(element.scrollHeight > element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, message, showFullMessage]);

  const text = (
    <>
      <time dateTime={date.toISOString()} className="text-[11px] leading-[1.2rem] tabular-nums text-ink3">{timeFormat.format(date)}</time>
      <span
        id={messageId}
        ref={messageRef}
        className={`min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] ${showFullMessage ? 'block' : 'line-clamp-2'}`}
      >
        {message}
      </span>
    </>
  );

  return (
    <li
      data-audit-type={type}
      data-audit-dimension={dimensionId}
      className={`relative grid grid-cols-[minmax(0,1fr)_2.75rem] items-start gap-x-2 py-1 ${dimensionChanged ? 'border-t border-dashed border-border' : ''}`}
    >
      <span aria-hidden="true" className="absolute -left-[17px] top-1.5 grid size-4 -translate-x-1/2 place-items-center rounded-[50%] bg-surface">
        {icon ? (
          <span className="grid size-3.5 place-items-center rounded-[50%] bg-risk-high text-white">
            <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" className="size-2.5">
              <path d={icon} />
            </svg>
          </span>
        ) : <span className={`size-2 rounded-[50%] ${type === 'risk' ? 'bg-primary' : 'bg-ink3'}`} />}
      </span>
      {target ? (
        <button
          type="button"
          tabIndex={expanded ? 0 : -1}
          aria-controls={`risk-${target}`}
          onClick={() => onLocateRisk(target)}
          className={`${rowLayout} w-full rounded-control font-medium text-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary`}
        >
          {text}
        </button>
      ) : <div className={rowLayout}>{text}</div>}
      {(overflows || showFullMessage) && (
        <button
          type="button"
          tabIndex={expanded ? 0 : -1}
          aria-expanded={showFullMessage}
          aria-controls={messageId}
          onClick={() => setShowFullMessage((current) => !current)}
          className="min-h-6 rounded-control text-auxiliary font-medium text-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          {showFullMessage ? '收起' : '展开'}
        </button>
      )}
    </li>
  );
}

export default function AuditDrawer({ expanded, mobileLayout, onToggle, onLocateRisk }: Props) {
  const auditLog = useReviewStore((state) => state.auditLog);
  const timelineId = useId();
  const dialogTitleId = useId();
  const openerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const followNewEntries = useRef(false);
  const showDialog = mobileLayout && expanded;
  const showDesktopDrawer = !mobileLayout && expanded;

  useLayoutEffect(() => {
    if (!showDialog) return;
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [showDialog]);

  useLayoutEffect(() => {
    if (!expanded) return;
    return useReviewStore.subscribe(({ auditLog: next }, { auditLog: previous }) => {
      if (next === previous) return;
      const timeline = timelineRef.current;
      const appended = next.length > previous.length && (previous.length === 0 || next[0] === previous[0]);
      // Measure the distance using the rows already on screen, before React adds the new ones.
      followNewEntries.current = !!timeline && appended && timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop < 40;
    });
  }, [expanded]);

  useLayoutEffect(() => {
    const timeline = timelineRef.current;
    if (expanded && timeline && followNewEntries.current) timeline.scrollTop = timeline.scrollHeight;
    followNewEntries.current = false;
  }, [auditLog, expanded]);

  function closeDialog() {
    dialogRef.current?.close();
    openerRef.current?.focus({ preventScroll: true });
    onToggle();
  }

  let previousDimensionId: AuditEntry['dimensionId'];

  const timeline = (
    <div
      id={timelineId}
      ref={timelineRef}
      role="region"
      aria-label="审计时间线"
      aria-hidden={!expanded}
      tabIndex={expanded ? 0 : -1}
      className="mx-auto min-h-0 w-full max-w-7xl flex-1 overflow-y-auto overscroll-contain px-4 [scrollbar-gutter:stable] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
    >
      {auditLog.length === 0 ? (
        <p className="py-2 text-auxiliary text-ink3">暂无审计日志</p>
      ) : (
        <ol className="ml-2 flex flex-col gap-[6px] border-l-2 border-border py-1 pl-4">
          {auditLog.map((entry) => {
            const dimensionChanged = !!entry.dimensionId && !!previousDimensionId && previousDimensionId !== entry.dimensionId;
            if (entry.dimensionId) previousDimensionId = entry.dimensionId;
            return (
              <AuditRow key={entry.id} entry={entry} dimensionChanged={dimensionChanged} expanded={expanded} onLocateRisk={onLocateRisk} />
            );
          })}
        </ol>
      )}
    </div>
  );

  return (
    <>
      <section
        aria-label="审计日志"
        className={`fixed inset-x-0 bottom-0 z-20 flex h-[200px] flex-col overflow-hidden bg-surface transition-[max-height] duration-200 ease-out motion-reduce:transition-none mobile:h-[var(--audit-bar-height)] mobile:max-h-none mobile:pb-[env(safe-area-inset-bottom)] mobile:transition-none ${
          showDesktopDrawer ? 'max-h-[200px]' : 'max-h-[44px]'
        }`}
      >
        <button
          ref={openerRef}
          type="button"
          aria-expanded={expanded}
          aria-controls={!mobileLayout || expanded ? timelineId : undefined}
          aria-haspopup={mobileLayout ? 'dialog' : undefined}
          onClick={onToggle}
          className="flex h-11 w-full shrink-0 items-center border-t border-border text-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        >
          <span className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 px-4 font-semibold tabular-nums sm:px-5 mobile:pl-[max(1rem,env(safe-area-inset-left))] mobile:pr-[max(1rem,env(safe-area-inset-right))]">
            审计日志 · {auditLog.length} 条
            <span aria-hidden="true" className={`mr-0.5 size-2 border-b-2 border-r-2 border-current transition-transform motion-reduce:transition-none ${
              expanded ? '-translate-y-0.5 rotate-45' : 'translate-y-0.5 rotate-[225deg]'
            }`} />
          </span>
        </button>
        {!mobileLayout && timeline}
      </section>
      {showDialog && (
        <dialog
          ref={dialogRef}
          aria-labelledby={dialogTitleId}
          onCancel={(event) => { event.preventDefault(); closeDialog(); }}
          className="fixed inset-0 z-50 m-0 h-full max-h-none w-full max-w-none flex-col overflow-hidden bg-surface pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] open:flex supports-[height:100dvh]:h-dvh"
        >
          <header className="flex h-11 shrink-0 items-center justify-between bg-surface pl-4 shadow-[inset_0_-1px_theme(colors.border)] sm:pl-5">
            <h2 id={dialogTitleId} className="text-heading-sm font-semibold text-primary-dark">审计日志</h2>
            <button
              type="button"
              onClick={closeDialog}
              className="h-full px-4 font-semibold text-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            >
              关闭
            </button>
          </header>
          {timeline}
        </dialog>
      )}
    </>
  );
}
