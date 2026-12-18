'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { openPdf } from '@/components/upload/openPdf';

const safetyDemo = { title: '招聘协议（疑似陷阱示例·虚构数据）', file: 'recruitment-trap-demo.pdf' };

const samples = [
  {
    title: '三方协议（四川版）', pages: 4, file: 'tripartite-sichuan.pdf',
    description: '从 6 条备注里，找出服务期、违约金和试用期的约定。',
    icon: 'M2 9l10-5 10 5-10 5L2 9Zm4 2v6q6 4 12 0v-6m4-2v7',
  },
  {
    title: '岗位实习协议', pages: 1, file: 'internship.pdf',
    description: '看看加班有没有报酬，实习单位能否随时终止协议。',
    icon: 'M3 7h18v13H3zM8 7V4h8v3M3 12q9 4 18 0m-9 1v3',
  },
  {
    title: '深圳保障性租赁住房合同', pages: 19, file: 'lease-shenzhen.pdf',
    description: '在长合同里定位保证金退还、维修费用和提前解约条款。',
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
    <section id="samples" aria-labelledby="samples-title" className="scroll-mt-6">
      <h2 id="samples-title" className="text-center text-[26px] font-bold mobile:text-[23px]">先看一份样例</h2>
      <p className="mb-7 mt-2 text-center text-risk-info">选择一份合同，自动开始深度审查。</p>
      <div className="grid gap-5 md:grid-cols-3">
        {samples.map((sample) => (
          <article key={sample.file} className="flex flex-col rounded-[18px] border border-[#e5e3ef] bg-white p-6 transition-shadow hover:shadow-[0_8px_30px_-14px_rgba(51,42,118,0.18)]">
            <div className="mb-5 flex items-center justify-between">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-11 rounded-surface bg-primary-light p-2.5 text-primary" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                <path d={sample.icon} />
              </svg>
              <span className="text-[13px] text-risk-info">PDF · {sample.pages} 页</span>
            </div>
            <h3 className="text-heading-md font-bold">{sample.title}</h3>
            <p className="mb-6 mt-2 flex-1 text-balance leading-6 text-risk-info">{sample.description}</p>
            {failedFile === sample.file && (
              <p role="alert" className="mb-3 text-risk-high">样例加载失败，请检查网络后重新点击“一键体验”。</p>
            )}
            <button
              type="button"
              disabled={!!loading}
              aria-busy={loading === sample.file}
              aria-label={`${loading === sample.file ? '正在加载…' : '一键体验'}《${sample.title}》`}
              onClick={() => { void loadSample(sample); }}
              className="flex min-h-11 items-center justify-center gap-2 rounded-control bg-primary-light font-semibold text-primary-dark enabled:hover:bg-primary enabled:hover:text-white disabled:cursor-wait disabled:opacity-70"
            >
              {loading === sample.file ? '正在加载…' : '一键体验'}
              <span aria-hidden="true">→</span>
            </button>
          </article>
        ))}
      </div>
      <div className="mt-3 text-center text-body">
        <button type="button" disabled={!!loading} aria-busy={loading === safetyDemo.file}
          className="min-h-11 text-balance px-2 py-2 text-risk-info enabled:hover:text-primary enabled:hover:underline disabled:cursor-wait disabled:opacity-70"
          onClick={() => { void loadSample(safetyDemo); }}>
          {loading === safetyDemo.file ? '正在加载安全提醒示例…' : '看看安全提醒示例：一份含押金、培训费、扣证件条款的虚构协议 →'}
        </button>
        {failedFile === safetyDemo.file && (
          <p role="alert" className="text-risk-high">示例加载失败，请检查网络后重新点击上方链接。</p>
        )}
      </div>
    </section>
  );
}
