import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import type { ApiResponse, BatchListItem } from '../../types';

const MANUAL_USE_SECTION = '__batch__';
const CLOSED_BATCH_STATUSES = new Set([
  'RELEASED',
  'DISPATCHED',
  'CANCELLED',
  'ARCHIVED',
  'REJECTED',
]);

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
  return u.sectionId === MANUAL_USE_SECTION ? `${batch} — batch allocation` : `${batch} / ${u.sectionId}`;
}

function isCartridgeUsable(c: Cartridge): boolean {
  if (c.status !== 'AVAILABLE' && c.status !== 'RESERVED') return false;
  if (cartridgeStock(c) <= 0) return false;
  const expiry = new Date(c.expiryDate).getTime();
  return !Number.isFinite(expiry) || expiry >= Date.now();
}

export function EtoCartridgesPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canManage = hasPermission('eto_cartridge:manage');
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
  const [usingCartridge, setUsingCartridge] = useState<Cartridge | null>(null);
  const [useBatchId, setUseBatchId] = useState('');
  const [useError, setUseError] = useState('');
  const [message, setMessage] = useState('');

  const list = useQuery({
    queryKey: ['eto-cartridges'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Cartridge[]>>('/eto-cartridges');
      return data.data;
    },
  });

  const batchesQuery = useQuery({
    queryKey: ['batches', 'eto-ongoing'],
    enabled: canManage,
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<BatchListItem[]>>('/batches', {
        params: { limit: 100 },
      });
      return data.data;
    },
  });

  const ongoingBatches = (batchesQuery.data ?? []).filter(
    (b) => !CLOSED_BATCH_STATUSES.has(String(b.status)),
  );

  const invalidateEto = () => {
    void queryClient.invalidateQueries({ queryKey: ['eto-cartridges'] });
    void queryClient.invalidateQueries({ queryKey: ['batches'] });
    void queryClient.invalidateQueries({ queryKey: ['batch'] });
  };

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
      invalidateEto();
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
      setMessage('Cartridge saved.');
    },
    onError: (err: unknown) => {
      setMessage('');
      setError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to save cartridge',
      );
    },
  });

  const useStock = useMutation({
    mutationFn: async ({ cartridgeId, batchId }: { cartridgeId: string; batchId: string }) => {
      const { data } = await api.post(`/eto-cartridges/${cartridgeId}/use`, { batchId });
      return data;
    },
    onSuccess: () => {
      invalidateEto();
      setUsingCartridge(null);
      setUseBatchId('');
      setUseError('');
      setMessage('Product batch registered to the ETO cartridge. Its BMR template values are now available.');
    },
    onError: (err: unknown) => {
      setMessage('');
      setUseError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to register product batch',
      );
    },
  });

  const releaseStock = useMutation({
    mutationFn: async ({ cartridgeId, batchId }: { cartridgeId: string; batchId: string }) => {
      const { data } = await api.delete(`/eto-cartridges/${cartridgeId}/use/${batchId}`);
      return data;
    },
    onSuccess: () => {
      invalidateEto();
      setMessage('Product batch released from the ETO cartridge; stock restored.');
    },
    onError: (err: unknown) => {
      setMessage('');
      setError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to release product batch',
      );
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  const existingUseBatchIds = new Set(
    (usingCartridge?.usedByBatches ?? []).map((u) => String(u.batchId)),
  );
  const useBatchChoices = ongoingBatches.filter(
    (b) => !existingUseBatchIds.has(String(b.id)),
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold text-brand-950">ETO Cartridges</h1>
        <p className="mt-1 text-sm text-muted">Sterilization gas cartridge inventory &amp; traceability</p>
      </div>

      {message && (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {message}
        </p>
      )}

      {usingCartridge && canManage && (
        <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-emerald-950">
                Register product batch to ETO cartridge {usingCartridge.cartridgeBatchNo}
              </h2>
              <p className="mt-0.5 text-[11px] text-emerald-900/80">
                Select an ongoing product batch. One batch use is consumed from stock and the batch is linked to this
                ETO cartridge so its BMR template placeholders fill automatically.
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
              Stock: {cartridgeStock(usingCartridge)} batch use(s) left
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block flex-1 text-sm font-medium">
              Ongoing product batch
              <select
                value={useBatchId}
                onChange={(e) => setUseBatchId(e.target.value)}
                className="mt-1 w-full rounded-md border border-line bg-white px-3 py-2"
              >
                <option value="">-- Select ongoing batch --</option>
                {useBatchChoices.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batchNo} — {b.productName} — {b.status}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!useBatchId || useStock.isPending}
                onClick={() =>
                  useStock.mutate({ cartridgeId: usingCartridge._id, batchId: useBatchId })
                }
                className="rounded-md bg-brand-900 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50"
              >
                {useStock.isPending ? 'Using…' : 'Use for batch'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setUsingCartridge(null);
                  setUseBatchId('');
                  setUseError('');
                }}
                className="rounded-md border border-line bg-white px-4 py-2 text-sm hover:bg-brand-50"
              >
                Cancel
              </button>
            </div>
          </div>
          {batchesQuery.isLoading && <p className="text-xs text-muted">Loading batches…</p>}
          {batchesQuery.isError && (
            <p className="text-xs text-rose-600">Could not load ongoing product batches.</p>
          )}
          {!batchesQuery.isLoading && useBatchChoices.length === 0 && (
            <p className="text-xs text-muted">No ongoing product batches are available to register.</p>
          )}
          {useError && <p className="text-sm text-danger">{useError}</p>}
        </div>
      )}

      {canManage && (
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
            <span className="mt-1 block text-[11px] text-muted">
              One stock unit is consumed each time a product batch is registered using the Use button.
            </span>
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
                    <ul className="space-y-1">
                      {c.usedByBatches.map((u, i) => (
                        <li key={`${u.batchId}-${u.sectionId}-${i}`} className="flex flex-wrap items-center gap-1.5">
                          <span>
                            {usageLabel(u)}
                            {u.usedAt ? <span className="text-muted"> · {formatDate(u.usedAt)}</span> : null}
                          </span>
                          {u.sectionId === MANUAL_USE_SECTION && canManage && (
                            <button
                              type="button"
                              disabled={releaseStock.isPending}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `Release batch ${u.batchNo || u.batchId} from ETO cartridge ${c.cartridgeBatchNo}?`,
                                  )
                                ) {
                                  releaseStock.mutate({ cartridgeId: c._id, batchId: u.batchId });
                                }
                              }}
                              className="rounded border border-line bg-white px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                            >
                              Release
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-5 py-3">
                  {canManage && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!isCartridgeUsable(c)}
                        title={
                          isCartridgeUsable(c)
                            ? 'Register an ongoing product batch to this ETO cartridge'
                            : 'No usable stock or cartridge is expired/unavailable'
                        }
                        onClick={() => {
                          setUsingCartridge(c);
                          setUseBatchId('');
                          setUseError('');
                          setMessage('');
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
                      >
                        Use
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(c._id);
                          setError('');
                          setMessage('');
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
                    </div>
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
