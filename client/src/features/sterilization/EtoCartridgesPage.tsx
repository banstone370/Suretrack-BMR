import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import type { ApiResponse } from '../../types';

interface CartridgeUsage {
  batchId: string;
  batchNo?: string;
  sectionId: string;
  usedAt?: string;
}

interface Cartridge {
  _id: string;
  cartridgeBatchNo: string;
  manufacturer: string;
  receivedDate: string;
  expiryDate: string;
  quantityGrams: number;
  quantityRemainingGrams: number;
  /** Batch uses remaining; legacy cartridges without the field fall back to 1 (or 0 when USED). */
  stockQuantity?: number;
  usedByBatches?: CartridgeUsage[];
  status: string;
}

function cartridgeStock(c: Pick<Cartridge, 'stockQuantity' | 'status'>): number {
  if (typeof c.stockQuantity === 'number' && Number.isFinite(c.stockQuantity)) return Math.max(0, c.stockQuantity);
  return c.status === 'USED' ? 0 : 1;
}

function usageLabel(u: CartridgeUsage): string {
  const batch = u.batchNo || (u.batchId ? `batch ${String(u.batchId).slice(-6)}` : 'batch');
  return `${batch} / ${u.sectionId}`;
}

export function EtoCartridgesPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    cartridgeBatchNo: '',
    manufacturer: '',
    receivedDate: '',
    expiryDate: '',
    quantityGrams: 40,
    stockQuantity: 1,
  });
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['eto-cartridges'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Cartridge[]>>('/eto-cartridges');
      return data.data;
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      if (editingId) {
        const { data } = await api.put(`/eto-cartridges/${editingId}`, form);
        return data;
      }
      const { data } = await api.post('/eto-cartridges', form);
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['eto-cartridges'] });
      void queryClient.invalidateQueries({ queryKey: ['batches'] });
      setForm({
        cartridgeBatchNo: '',
        manufacturer: '',
        receivedDate: '',
        expiryDate: '',
        quantityGrams: 40,
        stockQuantity: 1,
      });
      setEditingId(null);
      setError('');
    },
    onError: (err: unknown) => {
      setError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to save cartridge',
      );
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold text-brand-950">ETO Cartridges</h1>
        <p className="mt-1 text-sm text-muted">Sterilization gas cartridge inventory & traceability</p>
      </div>

      {hasPermission('eto_cartridge:manage') && (
        <form
          onSubmit={onSubmit}
          className="grid gap-3 rounded-xl border border-line bg-white/90 p-3 shadow-sm sm:p-5 sm:grid-cols-2 lg:grid-cols-3"
        >
          <label className="text-sm font-medium">
            Cartridge batch no.
            <input
              required
              value={form.cartridgeBatchNo}
              onChange={(e) => setForm((f) => ({ ...f, cartridgeBatchNo: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium">
            Manufacturer
            <input
              required
              value={form.manufacturer}
              onChange={(e) => setForm((f) => ({ ...f, manufacturer: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium">
            Quantity (g)
            <input
              type="number"
              min={1}
              required
              value={form.quantityGrams}
              onChange={(e) => setForm((f) => ({ ...f, quantityGrams: Number(e.target.value) }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium">
            Stock quantity (batch uses)
            <input
              type="number"
              min={1}
              step={1}
              required
              value={form.stockQuantity}
              onChange={(e) => setForm((f) => ({ ...f, stockQuantity: Number(e.target.value) }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
            <span className="mt-1 block text-[11px] text-muted">One stock unit is consumed per BMR batch selection.</span>
          </label>
          <label className="text-sm font-medium">
            Received date
            <input
              type="date"
              required
              value={form.receivedDate}
              onChange={(e) => setForm((f) => ({ ...f, receivedDate: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium">
            Expiry date
            <input
              type="date"
              required
              value={form.expiryDate}
              onChange={(e) => setForm((f) => ({ ...f, expiryDate: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={create.isPending}
              className="rounded-md bg-brand-900 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-60"
            >
              {create.isPending ? 'Saving…' : editingId ? 'Save cartridge' : 'Add cartridge'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setError('');
                  setForm({
                    cartridgeBatchNo: '',
                    manufacturer: '',
                    receivedDate: '',
                    expiryDate: '',
                    quantityGrams: 40,
                    stockQuantity: 1,
                  });
                }}
                className="rounded-md border border-line px-4 py-2 text-sm hover:bg-brand-50"
              >
                Cancel
              </button>
            )}
          </div>
          {error && <p className="text-sm text-danger sm:col-span-2 lg:col-span-3">{error}</p>}
        </form>
      )}

      <div className="table-scroll rounded-xl border border-line bg-white/80 shadow-sm">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-brand-50/80 text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-5 py-3 font-medium">Batch No.</th>
              <th className="px-5 py-3 font-medium">Manufacturer</th>
              <th className="px-5 py-3 font-medium">Stock</th>
              <th className="px-5 py-3 font-medium">Remaining</th>
              <th className="px-5 py-3 font-medium">Expiry</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Used by batches</th>
              <th className="px-5 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((c) => (
              <tr key={c._id} className="border-t border-line/70">
                <td className="px-5 py-3 font-medium">{c.cartridgeBatchNo}</td>
                <td className="px-5 py-3">{c.manufacturer}</td>
                <td className="px-5 py-3 font-semibold">{cartridgeStock(c)}</td>
                <td className="px-5 py-3">
                  {c.quantityRemainingGrams}g / {c.quantityGrams}g
                </td>
                <td className="px-5 py-3 text-muted">{formatDate(c.expiryDate)}</td>
                <td className="px-5 py-3">{c.status}</td>
                <td className="px-5 py-3 text-xs text-slate-600">
                  {c.usedByBatches && c.usedByBatches.length > 0 ? (
                    <ul className="space-y-0.5">
                      {c.usedByBatches.map((u, i) => (
                        <li key={`${u.batchId}-${u.sectionId}-${i}`}>
                          {usageLabel(u)}
                          {u.usedAt ? <span className="text-muted"> · {formatDate(u.usedAt)}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-5 py-3">
                  {hasPermission('eto_cartridge:manage') && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(c._id);
                        setError('');
                        setForm({
                          cartridgeBatchNo: c.cartridgeBatchNo,
                          manufacturer: c.manufacturer,
                          receivedDate: String(c.receivedDate ?? '').slice(0, 10),
                          expiryDate: String(c.expiryDate ?? '').slice(0, 10),
                          quantityGrams: c.quantityGrams,
                          stockQuantity: cartridgeStock(c),
                        });
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="rounded-md border border-line bg-white px-2.5 py-1 text-xs font-medium text-brand-900 hover:bg-brand-50"
                    >
                      Edit
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {list.isSuccess && (list.data?.length ?? 0) === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-8 text-center text-muted">
                  No cartridges yet. Run seed or add one above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
