'use client';

import { useEffect, useRef, useState } from 'react';
import { mockRisks } from '@/data/mock-risks';
import { locateQuote } from '@/lib/pdf/locate';
import type { DocIndex, RiskItem } from '@/lib/types';
import RiskCard from './RiskCard';

const CARD_INTERVAL_MS = 400;

type Props = {
  fileBuffer: ArrayBuffer;
  doc: DocIndex | null;
  onRange: (range: RiskItem['quoteRange'], blockId?: string) => void;
};

export default function MockRiskPanel({ fileBuffer, doc, onRange }: Props) {
  const [risks, setRisks] = useState<RiskItem[]>([]);
  const timer = useRef<number>();

  useEffect(() => {
    setRisks([]);
    return () => window.clearTimeout(timer.current);
  }, [fileBuffer]);

  function runMock() {
    if (!doc) return;

    const documentIndex = doc;
    window.clearTimeout(timer.current);
    setRisks([]);
    onRange(null);

    function appendRisk(index: number) {
      const risk = mockRisks[index];
      if (!risk) return;

      const quoteRange = locateQuote(documentIndex, risk.quote);
      const firstBlock = quoteRange && documentIndex.blocks.find(
        (block) => block.charStart < quoteRange.end && block.charEnd > quoteRange.start,
      );

      setRisks((current) => [...current, { ...risk, quoteRange }]);
      onRange(quoteRange, firstBlock?.id);

      if (index + 1 < mockRisks.length) {
        timer.current = window.setTimeout(() => appendRisk(index + 1), CARD_INTERVAL_MS);
      }
    }

    timer.current = window.setTimeout(() => appendRisk(0), CARD_INTERVAL_MS);
  }

  return (
    <aside
      aria-labelledby="mock-risks-heading"
      className="flex h-72 min-w-0 flex-col rounded-surface border border-border bg-surface lg:col-start-2 lg:row-start-1 lg:h-[max(18rem,calc(100dvh-12rem))]"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h2 id="mock-risks-heading" className="text-heading-sm font-semibold text-primary-dark">模拟风险</h2>
        <button
          type="button"
          disabled={!doc}
          onClick={runMock}
          className="rounded-control bg-primary px-3 py-1.5 text-auxiliary font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
        >
          用假数据跑一遍
        </button>
      </header>
      <ul aria-live="polite" className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 [scrollbar-gutter:stable]">
        {risks.map((risk) => (
          <li key={risk.id}><RiskCard risk={risk} /></li>
        ))}
      </ul>
    </aside>
  );
}
