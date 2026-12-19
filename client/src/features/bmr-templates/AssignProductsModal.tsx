import { useQuery } from '@tanstack/react-query';
import { Loader2, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import type { ApiResponse, Product } from '../../types';
import type { BmrTemplateDetail } from './types';

interface Props {
  template: Pick<BmrTemplateDetail, 'id' | 'name' | 'status' | 'assignedProductIds' | 'overrideProductIds'>;
  onClose: () => void;
  onChanged?: (detail: BmrTemplateDetail) => void;
}

export function AssignProductsModal({ template, onClose, onChanged }: Props) {
  const products = useQuery({
    queryKey: ['products'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Product[]>>('/products');
      return data.data ?? [];
    },
  });
  const current = useMemo(() => new Set(template.assignedProductIds ?? []), [template.assignedProductIds]);
  const [checked, setChecked] = useState<Set<string>>(() => new Set(template.assignedProductIds ?? []));
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const assignable = template.status === 'APPROVED' || template.status === 'PUBLISHED';
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (products.data ?? []).filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.catalogueNo.toLowerCase().includes(q) || (p.size ?? '').toLowerCase().includes(q),
    );
  }, [products.data, search]);

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const selectAllVisible = () => setChecked((prev) => {
    const next = new Set(prev);
    for (const p of list) next.add(p._id);
    return next;
  });
  const clearSelection = () => setChecked(new Set());

  const added = Array.from(checked).filter((id) => !current.has(id));
  const removed = Array.from(current).filter((id) => !checked.has(id));

  const apply = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      let latest: BmrTemplateDetail | null = null;
      if (added.length > 0) {
        const { data } = await api.post<ApiResponse<{ detail: BmrTemplateDetail }>>(`/bmr-templates/${template.id}/assign`, { productIds: added });
        latest = data.data.detail;
      }
      if (removed.length > 0) {
        const { data } = await api.post<ApiResponse<{ detail: BmrTemplateDetail }>>(`/bmr-templates/${template.id}/unassign`, { productIds: removed });
        latest = data.data.detail;
      }
      if (latest) onChanged?.(latest);
      setNotice(`Saved: ${added.length} assigned, ${removed.length} unassigned.`);
      window.setTimeout(() => onClose(), 500);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message ?? err?.message ?? 'Assignment failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3" role="dialog" aria-modal="true">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-line bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-line px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Assign products</h2>
            <p className="text-xs text-muted">
              {template.name} · <span className="font-medium">{template.status}</span>
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-surface" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {!assignable && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
            This template is {template.status}. Submit, approve and publish it before assigning products. Assignments are only active for APPROVED or PUBLISHED templates.
          </div>
        )}
        <div className="space-y-2 border-b border-line px-4 py-3">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              className="w-full rounded-md border border-line bg-white py-1.5 pl-8 pr-2 text-xs text-ink outline-none focus:border-accent-500 focus:ring-1 focus:ring-accent-300"
              placeholder="Search products by name, catalogue no. or size…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-muted">
              {checked.size} selected · {current.size} currently assigned · {products.data?.length ?? 0} active products
            </span>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={selectAllVisible} className="rounded border border-line px-2 py-1 text-slate-600 hover:bg-surface">Select all shown</button>
              <button type="button" onClick={clearSelection} className="rounded border border-line px-2 py-1 text-slate-600 hover:bg-surface">Clear</button>
            </div>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {products.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted">
              <Loader2 size={14} className="animate-spin" /> Loading products…
            </div>
          ) : products.isError ? (
            <div className="py-6 text-center text-xs text-rose-600">Could not load products.</div>
          ) : list.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted">No matching products.</div>
          ) : (
            <ul className="space-y-1">
              {list.map((p) => {
                const on = checked.has(p._id);
                const wasAssigned = current.has(p._id);
                return (
                  <li key={p._id}>
                    <label
                      className={cn(
                        'flex cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-xs transition',
                        on ? 'border-accent-300 bg-accent-50/60' : 'border-transparent hover:bg-surface',
                      )}
                    >
                      <input type="checkbox" checked={on} onChange={() => toggle(p._id)} className="h-3.5 w-3.5 accent-[#0b4f6c]" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-ink">{p.name}</p>
                        <p className="truncate text-[10px] text-muted">
                          {p.catalogueNo}
                          {p.size ? ` · ${p.size}` : ''}
                        </p>
                      </div>
                      {wasAssigned && (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-emerald-700">
                          Assigned{template.overrideProductIds?.includes(p._id) ? ' · override' : ''}
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="space-y-2 border-t border-line px-4 py-3">
          {error && <p className="text-xs text-rose-600">{error}</p>}
          {notice && <p className="text-xs text-emerald-700">{notice}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-muted">
              {added.length} to assign · {removed.length} to unassign
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-surface">
                Cancel
              </button>
              <button
                type="button"
                disabled={!assignable || busy || (added.length === 0 && removed.length === 0)}
                onClick={apply}
                className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-50"
              >
                {busy && <Loader2 size={13} className="animate-spin" />}
                Apply assignments
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
