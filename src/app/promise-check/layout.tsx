import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: '入职前核对',
  description: '对照三方协议与入职劳动合同，核对薪资、试用期、服务期、违约金、户口和报到安排。',
};

export default function PromiseCheckLayout({ children }: { children: ReactNode }) {
  return children;
}
