import type { Metadata } from 'next';
import DropZone from '@/components/upload/DropZone';

const title = '签约前 3 分钟';

export const metadata: Metadata = { title };

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col px-4">
      <main className="flex flex-1 flex-col">
        <DropZone title={title} />
      </main>
      <footer className="mx-auto w-full max-w-[640px] pb-5 text-center">
        <details>
          <summary className="mx-auto min-h-11 w-fit cursor-pointer rounded-control px-3 py-3 font-medium text-primary-dark underline underline-offset-4 hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            隐私说明
          </summary>
          <ol className="mt-2 list-decimal space-y-2 rounded-surface border border-border bg-surface py-4 pl-9 pr-4 text-left text-risk-info">
            <li>原始 PDF 文件只在你的浏览器内处理，不会上传。</li>
            <li>审查时，提取的合同文字会发送至大模型服务进行分析，默认使用 DeepSeek API。拍照识别时，处理后的照片也会发送至模型服务提取文字。</li>
            <li>本站服务器不留存合同内容。合同文件和审查结果可缓存在你的浏览器中，供刷新后恢复。</li>
            <li>如果你是代他人审查，请先对合同文件脱敏。</li>
          </ol>
        </details>
      </footer>
    </div>
  );
}
