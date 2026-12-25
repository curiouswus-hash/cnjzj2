import type { ReactNode } from 'react';

const tones = {
  primary: 'text-primary',
  amber: 'text-risk-medium',
  sky: 'text-primary',
  emerald: 'text-success',
  neutral: 'text-ink-soft',
};

type Props = {
  icon?: ReactNode;
  title: string;
  description?: string;
  tone: keyof typeof tones;
  id?: string;
  as?: 'h2' | 'h3';
};

export default function ModuleHeader({ icon, title, description, tone, id, as: Heading = 'h2' }: Props) {
  return (
    <div className={tones[tone]}>
      <Heading id={id} className="flex items-center gap-2 text-[14px] font-semibold">
        {icon ?? <span aria-hidden="true" className="h-4 w-1 rounded-[999px] bg-current" />}
        {title}
      </Heading>
      {description && <p className="text-[12px] leading-5 text-risk-info">{description}</p>}
    </div>
  );
}
