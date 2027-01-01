import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { Modal } from '../../components/common/Modal';
import { api } from '../../lib/api';
import { matchesSearch } from '../../lib/search';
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

const EMPTY_CARTRIDGE_FORM = {
  cartridgeBatchNo: '',
  manufacturer: '',
  receivedDate: '',
  expiryDate: '',
  quantityGrams: 40,
  stockQuantity: 1,
};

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
  const [form, setForm] = useState(EMPTY_CARTRIDGE_FORM);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState('');
  const [usingCartridge, setUsingCartridge] = useState<Cartridge | null>(null);
  const [useBatchIds, setUseBatchIds] = useState<string[]>([]);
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
      setForm(EMPTY_CARTRIDGE_FORM);
      setEditingId(null);
      setShowForm(false);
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
    mutationFn: async ({ cartridgeId, batchIds }: { cartridgeId: string; batchIds: string[] }) => {
      const { data } = await api.post(`/eto-cartridges/${cartridgeId}/use`, { batchIds });
      return data;
    },
    onSuccess: (_data, variables) => {
      invalidateEto();
      setUsingCartridge(null);
      setUseBatchIds([]);
      setUseError('');
      const count = variables.batchIds.length;
      setMessage(
        count === 1
          ? 'Product batch registered to the ETO cartridge. Its BMR template values are now available.'
          : `${count} product batches registered to the ETO cartridge. Their BMR template values are now available.`,
      );
    },
    onError: (err: unknown) => {
      setMessage('');
      setUseError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to register product batch',
      );
    },
  });

  const deleteCartridge = useMutation({
    mutationFn: async (cartridgeId: string) => {
      const { data } = await api.delete(`/eto-cartridges/${cartridgeId}`);
      return data;
    },
    onSuccess: (_data, cartridgeId) => {
      invalidateEto();
      if (editingId === cartridgeId) {
        setEditingId(null);
        setShowForm(false);
        setForm(EMPTY_CARTRIDGE_FORM);
      }
      if (usingCartridge?._id === cartridgeId) {
        setUsingCartridge(null);
        setUseBatchIds([]);
      }
      setError('');
      setMessage('ETO cartridge deleted.');
    },
    onError: (err: unknown) => {
      setMessage('');
      setError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to delete ETO cartridge',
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
      setMessage(
        'Product batch released from the ETO cartridge. Stock is restored once no batch remains on that stock unit.',
      );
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

  function openAdd() {
    setForm(EMPTY_CARTRIDGE_FORM);
    setEditingId(null);
    setError('');
    setMessage('');
    setShowForm(true);
  }

  function closeModal() {
    setShowForm(false);
    setEditingId(null);
    setError('');
    setForm(EMPTY_CARTRIDGE_FORM);
  }

  function openEdit(c: Cartridge) {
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
    setShowForm(true);
  }

  const allCartridges = list.data ?? [];
  const filteredCartridges = useMemo(
    () =>
      allCartridges.filter((c) =>
        matchesSearch(
          [
            c.cartridgeBatchNo,
            c.manufacturer,
            c.status,
            c.expiryDate,
            formatDate(c.expiryDate),
            c.quantityGrams,
            c.quantityRemainingGrams,
            cartridgeStock(c),
            ...(c.usedByBatches ?? []).flatMap((u) => [
              u.batchNo,
              u.batchId,
              u.sectionId,
              usageLabel(u),
              u.usedAt,
            ]),
          ],
          search,
        ),
      ),
    [allCartridges, search],
  );

  const existingUseBatchIds = new Set(
    (usingCartridge?.usedByBatches ?? []).map((u) => String(u.batchId)),
  );
  const useBatchChoices = ongoingBatches.filter(
    (b) => !existingUseBatchIds.has(String(b.id)),
  );
  // A product batch may only be registered to one ETO cartridge overall.
  const registeredBatchToCartridge = new Map<string, string>();
  for (const c of list.data ?? []) {
    for (const u of c.usedByBatches ?? []) {
      if (u.sectionId === MANUAL_USE_SECTION) {
        registeredBatchToCartridge.set(String(u.batchId), c.cartridgeBatchNo);
      }
    }
  }
  const selectableUseBatches = useBatchChoices.filter(
    (b) => !registeredBatchToCartridge.has(String(b.id)),
  );
  const stockLeft = usingCartridge ? cartridgeStock(usingCartridge) : 0;
  const toggleUseBatch = (id: string) => {
    setUseBatchIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (stockLeft <= 0) return prev;
      return [...prev, id];
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold text-brand-950">ETO Cartridges</h1>
          <p className="mt-1 text-sm text-muted">
            Sterilization gas cartridge inventory &amp; traceability
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-brand-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-800 sm:w-auto sm:py-2"
          >
            <Plus size={16} /> Add cartridge
          </button>
        )}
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
                Register product batches to ETO cartridge {usingCartridge.cartridgeBatchNo}
              </h2>
              <p className="mt-0.5 text-[11px] text-emerald-900/80">
                Tick one or more ongoing product batches. One stock unit is consumed for this Use action
                (regardless of how many batches are selected), and each linked batch gets this ETO
                cartridge&apos;s values in its BMR template automatically. A product batch can only be
                registered to one ETO cartridge.
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
              Stock: {stockLeft} stock unit(s) left
            </span>
          </div>
          {!batchesQuery.isLoading && useBatchChoices.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                disabled={stockLeft <= 0 || selectableUseBatches.length === 0 || useStock.isPending}
                onClick={() =>
                  setUseBatchIds(selectableUseBatches.map((b) => String(b.id)))
                }
                className="rounded border border-emerald-300 bg-white px-2 py-1 font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-40"
              >
                Select all ({selectableUseBatches.length})
              </button>
              {useBatchIds.length > 0 && (
                <button
                  type="button"
                  disabled={useStock.isPending}
                  onClick={() => setUseBatchIds([])}
                  className="rounded border border-line bg-white px-2 py-1 text-slate-600 hover:bg-brand-50"
                >
                  Clear selection
                </button>
              )}
              <span className="text-[11px] text-emerald-900/80">
                {useBatchIds.length} batch(es) selected
              </span>
            </div>
          )}
          {!batchesQuery.isLoading && useBatchChoices.length > 0 && (
            <div className="max-h-64 divide-y divide-emerald-100 overflow-y-auto rounded-lg border border-emerald-200 bg-white">
              {useBatchChoices.map((b) => {
                const checked = useBatchIds.includes(String(b.id));
                const registeredAt = registeredBatchToCartridge.get(String(b.id));
                const disabled = Boolean(registeredAt) || stockLeft <= 0 || useStock.isPending;
                return (
                  <label
                    key={b.id}
                    className={`flex items-start gap-2.5 px-3 py-2 text-sm ${
                      disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-emerald-50/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggleUseBatch(String(b.id))}
                      className="mt-0.5 h-4 w-4 rounded border-line text-brand-900"
                    />
                    <span>
                      <span className="font-medium text-slate-800">{b.batchNo}</span>
                      <span className="text-slate-600"> — {b.productName}</span>
                      <span className="text-muted"> — {b.status}</span>
                      {registeredAt && (
                        <span className="ml-1 text-[11px] font-medium text-amber-700">
                          (already registered to ETO {registeredAt})
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={useBatchIds.length === 0 || useStock.isPending}
              onClick={() =>
                useStock.mutate({ cartridgeId: usingCartridge._id, batchIds: useBatchIds })
              }
              className="rounded-md bg-brand-900 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50"
            >
              {useStock.isPending
                ? 'Using…'
                : useBatchIds.length > 1
                  ? `Use for ${useBatchIds.length} batches`
                  : 'Use for batch'}
            </button>
            <button
              type="button"
              onClick={() => {
                setUsingCartridge(null);
                setUseBatchIds([]);
                setUseError('');
              }}
              className="rounded-md border border-line bg-white px-4 py-2 text-sm hover:bg-brand-50"
            >
              Cancel
            </button>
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

      <Modal
        open={canManage && showForm}
        title={editingId ? 'Edit ETO cartridge' : 'Add ETO cartridge'}
        subtitle={
          editingId
            ? 'Update cartridge stock, dates and manufacturer details'
            : 'Register a new sterilization gas cartridge'
        }
        onClose={closeModal}
        size="lg"
      >
        <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2">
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
              One stock unit is consumed each time the Use button registers one or more product batches.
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
            <button
              type="button"
              onClick={closeModal}
              className="rounded-md border border-line px-4 py-2 text-sm hover:bg-brand-50"
            >
              Cancel
            </button>
          </div>
          {error && <p className="text-sm text-danger sm:col-span-2">{error}</p>}
        </form>
      </Modal>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-md">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search cartridges by batch no., manufacturer, status, expiry or batch…"
            className="w-full rounded-md border border-line bg-white py-2 pl-9 pr-9 text-sm outline-none ring-brand-800 focus:ring-2"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-surface hover:text-slate-700"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <p className="text-xs text-muted">
          Showing {filteredCartridges.length} of {allCartridges.length} cartridge
          {allCartridges.length === 1 ? '' : 's'}
        </p>
      </div>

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
            {filteredCartridges.map((c) => (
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
                          setUseBatchIds([]);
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
                        onClick={() => openEdit(c)}
                        className="rounded-md border border-line bg-white px-2.5 py-1 text-xs font-medium text-brand-900 hover:bg-brand-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={deleteCartridge.isPending}
                        title={
                          (c.usedByBatches?.length ?? 0) > 0
                            ? 'Release all product batches linked to this cartridge before deleting'
                            : 'Delete this ETO cartridge'
                        }
                        onClick={() => {
                          if (
                            window.confirm(
                              `Delete ETO cartridge ${c.cartridgeBatchNo}? This cannot be undone.`,
                            )
                          ) {
                            deleteCartridge.mutate(c._id);
                          }
                        }}
                        className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {list.isSuccess && allCartridges.length === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-8 text-center text-muted">
                  No cartridges yet. Add one to get started.
                </td>
              </tr>
            )}
            {list.isSuccess && allCartridges.length > 0 && filteredCartridges.length === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-8 text-center text-sm text-muted">
                  No cartridges match “{search}”.{' '}
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="font-medium text-brand-800 hover:underline"
                  >
                    Clear search
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
