'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { openPdf } from '@/components/upload/openPdf';

const safetyDemo = { title: '招聘协议（疑似陷阱示例·虚构数据）', file: 'recruitment-trap-demo.pdf' };

const samples = [
  {
    title: '三方协议（四川版）', pages: 4, file: 'tripartite-sichuan.pdf',
    description: '对照示范文本，核对 6 条新增备注。',
    icon: 'M2 9l10-5 10 5-10 5L2 9Zm4 2v6q6 4 12 0v-6m4-2v7',
  },
  {
    title: '岗位实习协议', pages: 1, file: 'internship.pdf',
    description: '核对加班报酬和终止条件。',
    icon: 'M3 7h18v13H3zM8 7V4h8v3M3 12q9 4 18 0m-9 1v3',
  },
  {
    title: '深圳保障性租赁住房合同', pages: 19, file: 'lease-shenzhen.pdf',
    description: '查看付款时间表，试算逾期费用。',
    icon: 'M2 11 12 3l10 8M5 9v12h14V9M10 21v-7h4v7',
  },
];

export default function SampleContracts() {
  const router = useRouter();
  const request = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState('');
  const [failedFile, setFailedFile] = useState('');

  useEffect(() => () => request.current?.abort(), []);

  async function loadSample({ title, file }: typeof safetyDemo) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(file);
    setFailedFile('');
    try {
      const response = await fetch(`/samples/${file}`, { signal: controller.signal });
      if (!response.ok) throw new Error('Sample unavailable');
      const blob = await response.blob();
      if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('Invalid PDF');
      const url = await openPdf(new File([blob], `${title}.pdf`, { type: 'application/pdf' }), controller.signal);
      router.push(`${url}&autostart=1&mode=deep`);
    } catch {
      if (controller.signal.aborted) return;
      request.current = null;
      setLoading('');
      setFailedFile(file);
    }
  }

  return (
    <section id="samples" aria-labelledby="samples-title" className="scroll-mt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="samples-title" className="text-heading-md font-semibold">没有合同？先看样例</h2>
        <span className="text-[13px] text-risk-info">点一下直接开始</span>
      </div>
      <ul className="mt-2 divide-y divide-border/80">
        {samples.map((sample) => (
          <li key={sample.file}>
            <button
              type="button"
              disabled={!!loading}
              aria-busy={loading === sample.file}
              aria-label={`${loading === sample.file ? '正在加载…' : '一键体验'}《${sample.title}》`}
              onClick={() => { void loadSample(sample); }}
              className="group flex min-h-11 w-full items-center justify-between gap-4 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60"
            >
              <span className="min-w-0">
                <span className="text-[15px] font-semibold leading-6">{sample.title}</span>{' '}
                <span className="inline-block text-[13px] text-risk-info">· {sample.pages} 页</span>
                <span className="block text-[13px] leading-5 text-risk-info">{sample.description}</span>
              </span>
              <span className="shrink-0 text-[13px] font-semibold text-primary group-hover:underline">
                {loading === sample.file ? '正在加载…' : '体验 →'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-col items-start border-t border-border pt-2">
        <Link href="/promise-check" className="inline-flex min-h-11 items-center text-[14px] font-medium text-primary-dark hover:text-primary hover:underline">
          已签三方？入职前核对 →
        </Link>
        <Link href="/compare" className="inline-flex min-h-11 items-center text-[14px] font-medium text-primary-dark hover:text-primary hover:underline">
          对方发来新版？改版对比 →
        </Link>
        <button type="button" disabled={!!loading} aria-label="安全提醒示例，查看虚构招聘协议" aria-busy={loading === safetyDemo.file}
          className="min-h-11 text-left text-[14px] font-medium text-primary-dark hover:text-primary hover:underline disabled:cursor-wait disabled:opacity-60"
          onClick={() => { void loadSample(safetyDemo); }}>
          {loading === safetyDemo.file ? '正在加载安全提醒示例…' : '安全提醒示例 →'}
        </button>
      </div>
      {failedFile && <p role="alert" className="mt-2 text-[13px] text-risk-info">示例加载失败，请检查网络后重试。</p>}
    </section>
  );
}
