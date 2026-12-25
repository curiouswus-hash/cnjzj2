import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: '改版对比',
  description: '对照上一版与新版合同，查看新增、改写、缺失及可能更不利的改动。',
};

export default function CompareLayout({ children }: { children: ReactNode }) {
  return children;
}
