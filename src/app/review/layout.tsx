import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: '合同审查',
  description: '上传三方协议、实习协议或租房合同，查看签前结论、原文依据与修改建议。',
};

export default function ReviewLayout({ children }: { children: ReactNode }) {
  return children;
}
