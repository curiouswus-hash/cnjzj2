import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

const name = '签约前 3 分钟';
const description = '上传三方协议、实习协议或租房合同，逐条核对风险、原文和修改建议，生成与对方沟通的话术。原始 PDF 在浏览器内解析，审查时仅发送提取的文字。';

export const metadata: Metadata = {
  title: { default: name, template: `%s｜${name}` },
  applicationName: name,
  description,
  openGraph: { type: 'website', locale: 'zh_CN', siteName: name, title: name, description },
  icons: { icon: '/icon.svg' },
};

export const viewport: Viewport = { viewportFit: 'cover' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="bg-page font-sans text-body text-ink">{children}</body>
    </html>
  );
}
