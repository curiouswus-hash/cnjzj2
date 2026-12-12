import { useLayoutEffect, useRef } from 'react';

type Props = {
  groups: readonly { id: string; name: string }[];
  activeId: string | undefined;
  onNavigate: (id: string) => void;
};

export default function PlanTree({ groups, activeId, onNavigate }: Props) {
  const chipsRef = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    const chips = chipsRef.current;
    const active = chips?.querySelector('[aria-current="location"]');
    if (!chips || !active) return;

    // Keep the current chip in view without scrolling the findings vertically.
    const strip = chips.getBoundingClientRect();
    const chip = active.getBoundingClientRect();
    if (chip.left < strip.left) chips.scrollLeft += chip.left - strip.left - 8;
    if (chip.right > strip.right) chips.scrollLeft += chip.right - strip.right + 8;
  }, [activeId, groups]);

  return (
    <nav aria-label="结论分组" className="shrink-0 border-b border-border">
      <ul ref={chipsRef} className="flex gap-2 overflow-x-auto px-2 py-1 [scrollbar-width:thin] mobile:[scrollbar-width:none] mobile:[&::-webkit-scrollbar]:hidden">
        {groups.map(({ id, name }) => {
          const active = activeId === id;
          return (
            <li key={id} className="shrink-0">
              <button
                type="button"
                aria-current={active ? 'location' : undefined}
                aria-controls={`risk-dimension-${id}`}
                onClick={() => onNavigate(id)}
                className={`whitespace-nowrap rounded-[999px] border px-2.5 py-1.5 font-medium hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                  active ? 'border-primary bg-primary-light text-primary' : 'border-border text-primary-dark'
                }`}
              >
                {name}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
