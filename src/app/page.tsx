import Image from 'next/image';
import { baselinePrivacyNotice } from '@/lib/baseline/privacy';
import LegalScopeNote from '@/components/legal/LegalScopeNote';
import SampleContracts from '@/components/home/SampleContracts';
import DropZone from '@/components/upload/DropZone';

const repository = 'https://github.com/curiouswus-hash/cnjzj2';

const differences = [
  ['点回原文', '有原文引句的结论可回到 PDF/照片对应位置，引文按原文逐字校验。'],
  ['可以推翻', '对结论有异议可提交理由，AI 复核后维持或撤回，并保留复核记录。'],
  ['核对依据', '查看原文、法条检索与逐句核验；改法先经试改复核，未完成核验会明确标注。'],
];

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="mx-auto max-w-[1120px] px-6 pb-8 pt-14 mobile:px-5 mobile:pb-6 mobile:pt-10">
      <h1 id="hero-title" className="text-[clamp(40px,5.2vw,64px)] font-semibold leading-[1.08] tracking-[-0.04em] text-ink mobile:text-[clamp(34px,10vw,46px)]">
        签约前 <span className="text-primary">3 分钟</span>
      </h1>
      <div className="mt-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 mobile:mt-4">
        <p className="max-w-[560px] text-[17px] leading-8 text-ink-soft mobile:text-[15px]">签三方、实习或租房合同前，<span className="inline-block">先看清哪些条款要改、怎么谈。</span></p>
        <p className="text-[13px] leading-6 text-risk-info">
          原文逐字定位 <span className="text-ink3">·</span> 结论可推翻 <span className="text-ink3">·</span> 原始 PDF 不上传
        </p>
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <div className="bg-white text-ink [&_:focus-visible]:outline [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-primary">
      <header className="border-b border-border">
        <div className="mx-auto flex min-h-16 max-w-[1120px] items-center justify-between gap-3 px-6 mobile:px-5">
          <div className="flex items-center gap-2.5 whitespace-nowrap text-[18px] font-bold tracking-tight">
            <Image src="/icon.svg" width={30} height={30} alt="" />签约前 3 分钟
          </div>
          <nav aria-label="首页导航" className="flex items-center gap-8 font-medium text-ink-soft mobile:gap-5 mobile:text-[13px] [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a:hover]:text-primary">
            <a href="#samples">合同样例</a>
            <a href="#how">工作原理</a>
          </nav>
        </div>
      </header>
      <main>
        <Hero />
        <section aria-label="开始审查" className="mx-auto max-w-[1120px] px-6 pb-16 mobile:px-5 mobile:pb-10">
          <div className="grid overflow-hidden rounded-surface border border-border bg-white md:grid-cols-[1.12fr_0.88fr]">
            <div className="flex min-w-0 p-8 mobile:p-5">
              <DropZone title="上传合同" meta="三方协议 · 实习协议 · 租房合同" />
            </div>
            <div className="min-w-0 border-t border-border bg-[#F7FAFA] p-8 mobile:p-5 md:border-l md:border-t-0">
              <SampleContracts />
            </div>
          </div>
        </section>
        <section id="how" aria-labelledby="how-title" className="mx-auto max-w-[1120px] scroll-mt-8 px-6 pb-16 mobile:px-5 mobile:pb-10">
          <h2 id="how-title" className="text-[22px] font-semibold tracking-tight mobile:text-heading-lg">工作原理</h2>
          <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-3">
            {differences.map(([title, body]) => (
              <article key={title} className="border-t border-border pt-4">
                <h3 className="text-heading-md font-semibold">{title}</h3>
                <p className="mt-2 leading-7 text-ink-soft">{body}</p>
              </article>
            ))}
          </div>
        </section>
      </main>
      <footer className="border-t border-border bg-page pb-5 pt-6 text-[13px] text-risk-info mobile:pb-[calc(1.25rem+64px)]">
        <div className="mx-auto max-w-[1120px] px-6 mobile:px-5">
          <p>AI 风险提示仅供参考，请核对原文。本工具不构成法律意见。</p>
          <div className="mt-3"><LegalScopeNote /></div>
          <div className="mt-2 flex flex-wrap items-start gap-x-6 font-semibold text-primary-dark">
            <a className="inline-flex min-h-11 items-center hover:underline" href={repository}>GitHub</a>
            <a href={`${repository}#自行部署与模型配置`} className="inline-flex min-h-11 items-center hover:underline">自行部署？可配置自己的模型接口 →</a>
            <details>
              <summary className="min-h-11 w-fit cursor-pointer py-3 hover:underline">隐私说明</summary>
              <ol className="list-decimal space-y-2 pl-4 font-normal leading-6 text-risk-info">
                <li>原始 PDF 在浏览器解析，不上传。照片和扫描页识别时会发送未脱敏的图片给模型。</li>
                <li>审查文字默认在本机脱敏后发送给模型。关闭隐私护盾会发送原文。</li>
                <li>改版对比在本机完成，两份文件都不上传。</li>
                <li>{baselinePrivacyNotice}</li>
                <li>本站服务端不留存合同内容。浏览器可缓存文件和结果，代人审查请先脱敏。</li>
              </ol>
            </details>
          </div>
        </div>
      </footer>
    </div>
  );
}
