import { Check } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { TimelineItem } from '../../types';

export function ProcessTimeline({ items }: { items: TimelineItem[] }) {
  return (
    <ol>
      {items.map((item, index) => {
        const complete = item.state === 'complete';
        const current = item.state === 'current';
        return (
          <li key={item.key} className="relative flex gap-3 pb-4 last:pb-0">
            {index < items.length - 1 && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute left-[11px] top-6 h-[calc(100%-24px)] w-0.5 rounded-full',
                  complete ? 'bg-accent-500/70' : 'bg-line',
                )}
              />
            )}
            <span
              className={cn(
                'relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-semibold transition',
                complete && 'border-accent-600 bg-accent-600 text-white',
                current && 'border-brand-800 bg-brand-900 text-white ring-4 ring-brand-800/15',
                !complete && !current && 'border-line bg-white text-muted',
              )}
            >
              {complete ? <Check size={13} strokeWidth={3} /> : <span>{index + 1}</span>}
            </span>
            <div className="flex min-w-0 flex-1 items-center justify-between gap-2 pt-0.5">
              <p
                className={cn(
                  'text-sm font-medium',
                  complete || current ? 'text-brand-950' : 'text-muted',
                )}
              >
                {item.label}
              </p>
              <span
                className={cn(
                  'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                  complete && 'bg-emerald-50 text-accent-700',
                  current && 'bg-brand-900 text-white',
                  !complete && !current && 'bg-brand-50 text-muted',
                )}
              >
                {complete ? 'Done' : current ? 'Current' : 'Upcoming'}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
