export default function ProductPreview() {
  return (
    <figure aria-label="产品预览，实习协议原文与风险结论示意" className="relative mx-auto w-full max-w-[610px] [container-type:inline-size]">
      <div aria-hidden="true" className="relative aspect-[1.45] text-[2.55cqw]">
        <div className="absolute inset-y-[6%] left-[4%] w-[56%] -rotate-[5deg] rounded-[0.7em] border border-primary/10 bg-[#e6e2ff]" />
        <div className="absolute inset-y-[4%] left-[6%] w-[56%] -rotate-[2deg] rounded-[0.7em] border border-primary/10 bg-white px-[1.6em] py-[1.4em] text-[#48465d] shadow-[0_18px_55px_-20px_rgba(52,41,117,0.26)]">
          <div className="flex items-center justify-between border-b border-border pb-[0.7em] text-[0.78em] text-risk-info">
            <span className="flex items-center gap-[0.5em]">
              <span className="rounded-[3px] bg-risk-high-bg px-[0.45em] font-bold text-risk-high">PDF</span>合同原文
            </span>
            <span>1 / 1</span>
          </div>
          <p className="my-[1.1em] text-center font-serif text-[1.28em] font-bold tracking-[0.12em] text-[#242239]">岗位实习协议</p>
          <div className="space-y-[0.6em]">
            <div className="h-[0.38em] w-4/5 rounded-full bg-[#e8e7ef]" />
            <div className="h-[0.38em] w-2/3 rounded-full bg-[#e8e7ef]" />
          </div>
          <p className="mb-[0.5em] mt-[1.45em] font-serif font-bold">第三条　工时与报酬</p>
          <p className="font-serif leading-[1.95]">
            <mark className="bg-[#ffe09c] px-[0.14em] py-[0.2em] text-[#52390f]">加班不另付报酬，</mark><br />
            <mark className="bg-[#ffe09c] px-[0.14em] py-[0.2em] text-[#52390f]">也不安排补休。</mark>
          </p>
          <div className="mt-[1.35em] space-y-[0.67em]">
            {['w-full', 'w-3/4', 'w-5/6', 'w-2/3'].map((width) => (
              <div key={width} className={`h-[0.4em] rounded-full bg-[#ecebf2] ${width}`} />
            ))}
          </div>
        </div>

        <div className="absolute right-[1%] top-[23%] w-[54%] rounded-[1em] border border-primary/10 bg-white p-[1.15em] shadow-[0_16px_42px_-10px_rgba(49,39,113,0.24),0_2px_8px_rgba(52,41,117,0.06)]">
          <div className="flex items-center justify-between border-b border-border pb-[0.7em]">
            <span className="font-bold">审查结论</span>
            <span className="flex items-center gap-[0.32em] text-[0.8em] font-medium text-success">
              <svg viewBox="0 0 20 20" className="size-[1.2em]" fill="none" stroke="currentColor" strokeWidth="1.7">
                <circle cx="10" cy="10" r="7.6" /><path d="m6.6 10 2.2 2.3 4.8-5" />
              </svg>
              原文已定位
            </span>
          </div>
          <div className="mt-[0.9em] flex items-center gap-[0.55em] font-semibold">
            <span className="rounded-[0.32em] bg-risk-high px-[0.55em] py-[0.15em] text-[0.8em] text-white">高危</span>
            加班无报酬也无补休
          </div>
          <p className="my-[0.7em] text-balance text-[0.92em] leading-[1.7] text-[#525067]">建议写明加班如何计酬，以及何时可以安排补休。</p>
          <p className="text-[0.82em] text-risk-info">一般原则 · 未引用法条</p>
          <div className="mt-[1em] flex gap-[0.65em] text-[0.81em] font-medium text-primary-dark">
            <span className="flex-1 rounded-[0.45em] border border-primary/20 py-[0.5em] text-center">这里判断不对？</span>
            <span className="flex-1 rounded-[0.45em] bg-primary-light py-[0.5em] text-center">怎么跟对方说</span>
          </div>
          <div className="mt-[1em] flex items-center gap-[0.55em] border-t border-border pt-[0.9em] font-semibold">
            <span className="rounded-[0.32em] bg-risk-medium-bg px-[0.55em] py-[0.15em] text-[0.8em] text-risk-medium">提示</span>
            <span className="text-[0.92em]">核对报酬发放时间</span>
          </div>
        </div>
        <svg viewBox="0 0 100 70" className="absolute left-[33%] top-[42%] h-[16%] w-[13%] overflow-visible text-primary" preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="3">
          <path d="M0 68h24q18 0 18-18V20Q42 2 60 2h40" strokeDasharray="6 5" />
          <circle cx="0" cy="68" r="5.5" fill="white" /><circle cx="100" cy="2" r="5.5" fill="currentColor" />
        </svg>
      </div>
    </figure>
  );
}
