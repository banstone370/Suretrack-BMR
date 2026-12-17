export function BatchProgress({
  percent,
  label = 'Progress',
}: {
  percent: number;
  label?: string;
}) {
  const value = Math.max(0, Math.min(100, Math.round(percent || 0)));
  return (
    <div className="w-full">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted">
        <span className="font-semibold uppercase tracking-wide">{label}</span>
        <span className="font-medium tabular-nums text-ink">{value}%</span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-line/70"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-brand-800 to-accent-500 transition-all duration-500"
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  );
}
