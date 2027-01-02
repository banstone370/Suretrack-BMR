import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import type { ApiResponse } from '../../types';

export interface SopOptionRecord {
  _id: string;
  sopNo: string;
  title: string;
  version: string;
  status?: string;
  description?: string;
  sections?: Array<{ title: string; content: string }>;
}

export function useSopOptions() {
  return useQuery({
    queryKey: ['sops'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<SopOptionRecord[]>>('/sops');
      return data.data;
    },
    staleTime: 60 * 1000,
  });
}

/** Shared <option> list for SOP pickers (SOP number plus each SOP section). */
export function SopOptionNodes({
  sops,
  picked,
}: {
  sops: SopOptionRecord[];
  picked?: string;
}) {
  const value = String(picked ?? '');
  const known = sops.some(
    (sop) =>
      value === sop.sopNo ||
      (sop.sections ?? []).some((section) => value === (section.content || section.title)),
  );
  return (
    <>
      {sops.map((sop) => (
        <optgroup
          key={sop._id}
          label={`${sop.sopNo} — ${sop.title} (v${sop.version}${sop.status ? `, ${sop.status}` : ''})`}
        >
          <option value={sop.sopNo}>
            {sop.sopNo} — {sop.title}
          </option>
          {(sop.sections ?? []).map((section, idx) => {
            const sectionValue = section.content || section.title;
            return (
              <option key={`${sop._id}-${idx}`} value={sectionValue}>
                {sop.sopNo} › {section.title}
              </option>
            );
          })}
        </optgroup>
      ))}
      {value && !known && <option value={value}>{value}</option>}
    </>
  );
}

/**
 * Inline per-occurrence SOP source dropdowns rendered directly in the template
 * canvas (and nowhere in the properties panel). Each `{data_sop}` occurrence
 * gets its own independent selection.
 */
export function InlineSopSelections({
  count,
  selections,
  onChange,
  readOnly,
}: {
  count: number;
  selections: Array<string | null | undefined>;
  onChange: (next: string[]) => void;
  readOnly?: boolean;
}) {
  const sopsQuery = useSopOptions();
  if (count <= 0) return null;
  const sops = sopsQuery.data ?? [];
  const values = Array.from({ length: count }, (_, i) => String(selections[i] ?? ''));
  return (
    <div
      className="mt-1 space-y-1 rounded border border-sky-200 bg-sky-50/90 px-1.5 py-1 text-[9.5px] shadow-sm"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onDragStart={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
    >
      {values.map((value, index) => (
        <label key={index} className="flex items-center gap-1.5">
          <span className="w-12 shrink-0 font-semibold uppercase tracking-wide text-sky-800">
            SOP #{index + 1}
          </span>
          <select
            disabled={readOnly}
            value={value}
            onChange={(e) => {
              const next = [...values];
              next[index] = e.target.value;
              onChange(next);
            }}
            className="min-w-0 flex-1 rounded border border-sky-300 bg-white px-1 py-0.5 text-[9.5px] text-slate-700 outline-none focus:border-sky-500 disabled:opacity-60"
          >
            <option value="">Auto — match section / line context</option>
            <SopOptionNodes sops={sops} picked={value} />
          </select>
        </label>
      ))}
      {sopsQuery.isError && (
        <span className="block text-[9px] text-danger">Could not load SOPs from the server.</span>
      )}
    </div>
  );
}
