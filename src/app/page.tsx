import type { Metadata } from 'next';
import DropZone from '@/components/upload/DropZone';

const title = '签约前 3 分钟';

export const metadata: Metadata = { title };

export default function HomePage() {
  return (
    <main className="px-4">
      <DropZone title={title} />
    </main>
  );
}
