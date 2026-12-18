import Image from 'next/image';
import Link from 'next/link';
import LegalScopeNote from '@/components/legal/LegalScopeNote';
import ProductPreview from '@/components/home/ProductPreview';
import SampleContracts from '@/components/home/SampleContracts';
import DropZone from '@/components/upload/DropZone';

const steps = [
  ['本地解析，逐字定位', '浏览器提取 PDF 文字。点击有定位的结论，就能回到合同里对应的句子。'],
  ['七个维度，两阶段核验', '深度模式先找出值得关注的条款，再按七个维度归类，核对引文和试改结果。'],
  ['拿到改法、话术和证据', '对照原文看修改建议，再选择客气或直接的语气，生成可以复制的沟通话术。'],
];

const differences = [
  ['点回原文', '核对高亮的原句和上下文，看看风险在什么条件下才会发生。', 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5m4-5h10M7 14h6'],
  ['可以推翻', '觉得判断有误？写下理由让 AI 重新核查。结论可以撤回，复核记录也能查看。', 'M4 11a8 8 0 1 1 2 7M4 5v6h6m-1 1 2 2 4-4'],
  ['说不出依据就不说', '没有匹配的法条时，会标明未引用法条。引文核验未完成时，会提示你再核对。', 'M12 3 3 6v5c0 5 4 8 9 10 5-2 9-5 9-10V6l-9-3Zm-4 9 3 3 5-6'],
];

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative isolate bg-[linear-gradient(115deg,#fcfbff_15%,#f1efff_95%)]">
      <div aria-hidden="true" className="absolute inset-y-0 right-0 -z-10 w-1/2 bg-[radial-gradient(#534ab721_1px,transparent_1px)] [background-size:19px_19px] [mask-image:linear-gradient(90deg,transparent,black)] mobile:inset-x-0 mobile:top-1/2 mobile:w-full" />
      <div className="mx-auto grid max-w-[1192px] grid-cols-[0.94fr_1.06fr] items-center gap-6 px-8 py-16 mobile:grid-cols-1 mobile:gap-7 mobile:px-5 mobile:py-10">
        <div className="mobile:mx-auto mobile:max-w-[560px]">
          <p className="flex items-center gap-2 font-semibold tracking-[0.1em] text-primary">
            <span aria-hidden="true" className="h-0.5 w-7 bg-primary" />给第一次签合同的人
          </p>
          <h1 id="hero-title" className="mb-6 mt-4 text-[clamp(44px,5vw,68px)] font-bold leading-[1.2] tracking-[-0.04em] mobile:text-[clamp(36px,10.9vw,56px)]">
            签约前 <span className="relative whitespace-nowrap text-primary">3 分钟
              <svg aria-hidden="true" viewBox="0 0 190 14" className="absolute -bottom-[0.08em] left-0 w-full" fill="none">
                <path d="M3 11Q80 -2 187 8" stroke="#efb84d" strokeWidth="5" strokeLinecap="round" />
              </svg>
            </span>
          </h1>
          <p className="text-[19px] leading-[1.8] text-[#534f68] mobile:text-[16px]">上传三方协议 / 实习协议 / 租房合同，<span className="block text-balance">3 分钟看清哪几条必须改、怎么跟对方谈。</span></p>
          <div className="mb-6 mt-8 flex flex-wrap gap-3 mobile:mt-6">
            <a href="#upload" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] bg-primary px-7 text-heading-sm font-semibold text-white shadow-[0_6px_16px_-7px_#534ab7] hover:bg-primary-dark mobile:px-4">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />
              </svg>
              上传合同
            </a>
            <a href="#samples" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[10px] border border-primary/30 bg-white px-6 text-heading-sm font-semibold text-primary-dark hover:border-primary mobile:px-4">
              先看一份样例 <span aria-hidden="true">→</span>
            </a>
          </div>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] text-[#54516a] lg:flex lg:flex-wrap">
            {['原文逐字定位', '结论可推翻', '两阶段核验', '原始 PDF 不上传'].map((label) => (
              <li key={label} className="flex items-center gap-1">
                <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 text-primary" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="8" cy="8" r="6.5" /><path d="m5 8 2 2 4-4" />
                </svg>
                {label}
              </li>
            ))}
          </ul>
        </div>
        <ProductPreview />
      </div>
    </section>
  );
}

export default function HomePage() {
  return (
    <div className="bg-white text-[#25223c] [&_:focus-visible]:outline [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-primary">
      <header className="border-b border-[#edeaf6]">
        <div className="mx-auto flex min-h-[72px] max-w-[1192px] items-center justify-between gap-3 px-8 mobile:min-h-16 mobile:px-5">
          <div className="flex items-center gap-2.5 whitespace-nowrap text-[19px] font-bold tracking-tight mobile:text-heading-sm">
            <Image src="/icon.svg" width={34} height={34} alt="" />签约前 3 分钟
          </div>
          <nav aria-label="首页导航" className="flex items-center gap-9 font-medium text-[#57536c] mobile:gap-4 mobile:text-[13px] [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a:hover]:text-primary">
            <a href="#samples">合同样例</a>
            <a href="#how">工作原理</a>
          </nav>
        </div>
      </header>
      <main>
        <Hero />
        <div className="mx-auto max-w-[924px] px-6 py-14 mobile:px-5 mobile:py-10">
          <DropZone title="上传合同" />
          <p className="mt-5 text-center text-[13px] text-risk-info">当前支持三方协议、实习协议、租房合同；其他合同类型暂不支持</p>
        </div>
        <div className="bg-[#f8f8fc]">
          <div className="mx-auto max-w-[1176px] px-6 py-16 mobile:px-5 mobile:py-10">
            <SampleContracts />
            <section className="mt-8 flex items-center justify-between gap-5 rounded-surface border border-primary/20 bg-white p-6 mobile:flex-col mobile:items-start mobile:p-5">
              <div>
                <h2 className="text-heading-lg font-bold">已签三方？入职前再核对一次</h2>
                <p className="mt-2 leading-6 text-risk-info">对比三方协议与劳动合同，看看薪资、试用期、服务期、违约金、户口有没有缩水或新增负担。</p>
              </div>
              <Link href="/promise-check" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-[10px] bg-primary px-5 font-semibold text-white hover:bg-primary-dark">
                核对三方承诺 <span aria-hidden="true">→</span>
              </Link>
            </section>
          </div>
        </div>
        <div className="mx-auto max-w-[1176px] space-y-16 px-6 py-16 mobile:space-y-10 mobile:px-5 mobile:py-10">
          <section id="how" aria-labelledby="how-title" className="scroll-mt-6">
            <h2 id="how-title" className="mb-8 text-center text-[26px] font-bold mobile:text-[23px]">它是怎么工作的</h2>
            <ol className="grid gap-8 md:grid-cols-3">
              {steps.map(([title, body], index) => (
                <li key={title}>
                  <div aria-hidden="true" className="mb-3 flex items-center gap-4 font-mono text-[24px] font-bold text-primary">0{index + 1}<span className="h-px flex-1 bg-primary/20" /></div>
                  <h3 className="text-heading-md font-bold">{title}</h3>
                  <p className="mt-2 leading-7 text-risk-info">{body}</p>
                </li>
              ))}
            </ol>
          </section>
          <section aria-labelledby="difference-title">
            <h2 id="difference-title" className="mb-7 text-center text-[26px] font-bold mobile:text-[23px]">我们和别人不一样</h2>
            <div className="grid gap-5 md:grid-cols-3">
              {differences.map(([title, body, icon]) => (
                <article key={title} className="rounded-[18px] bg-primary-light/50 p-6">
                  <h3 className="flex items-center gap-2 text-heading-md font-bold">
                    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 text-primary" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
                    {title}
                  </h3>
                  <p className="mt-3 leading-7 text-[#54516a]">{body}</p>
                </article>
              ))}
            </div>
          </section>
        </div>
      </main>
      <footer className="border-t border-border bg-page pb-5 pt-6 text-[13px] text-risk-info mobile:pb-[calc(1.25rem+64px)]">
        <div className="mx-auto max-w-[1176px] px-6 mobile:px-5">
          <p>审查结论及谈判话术由 AI 生成，请核对原文。本工具提供风险提示，不构成法律意见。</p>
          <div className="mt-3"><LegalScopeNote /></div>
          <div className="mt-2 flex items-start gap-6 font-semibold text-primary-dark">
            <a className="inline-flex min-h-11 items-center hover:underline" href="https://github.com/Gollet488/cnjzj2">GitHub</a>
            <details>
              <summary className="min-h-11 w-fit cursor-pointer py-3 hover:underline">隐私说明</summary>
              <ol className="list-decimal space-y-2 pl-4 font-normal leading-6 text-risk-info">
                <li>原始 PDF 文件只在你的浏览器内处理，不会上传。</li>
                <li>审查时，合同文字默认先在本机脱敏（姓名、身份证、手机号、住址等），再把脱敏后的文字发送给模型服务分析。关闭隐私护盾后会发送原文。</li>
                <li>拍照或扫描件识别时，处理后的图片会发送给模型服务提取文字；识别后的文字在审查前会在本机脱敏。</li>
                <li>打开基准比对时，合同原文会发送到本站服务端完成比对，不调用模型、不留存合同内容。如不希望上传原文，可不使用基准比对。</li>
                <li>本站服务器不留存合同内容。合同文件和审查结果可缓存在你的浏览器中，供刷新后恢复。</li>
                <li>如果你是代他人审查，请先对合同文件脱敏。</li>
              </ol>
            </details>
          </div>
        </div>
      </footer>
    </div>
  );
}
