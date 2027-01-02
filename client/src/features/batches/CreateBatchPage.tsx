import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import type { ApiResponse, BatchDetail, Product } from '../../types';

export function CreateBatchPage() {
  const navigate = useNavigate();
  const [productId, setProductId] = useState('');
  const [batchSize, setBatchSize] = useState('');
  const [catalogueNo, setCatalogueNo] = useState('');
  const [size, setSize] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [manufacturingDate, setManufacturingDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [error, setError] = useState('');

  const products = useQuery({
    queryKey: ['products'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Product[]>>('/products');
      return data.data;
    },
  });

  const selected = products.data?.find((p) => p._id === productId);

  useEffect(() => {
    if (!productId && products.data?.[0]) {
      setProductId(products.data[0]._id);
    }
  }, [products.data, productId]);

  useEffect(() => {
    if (!selected) return;
    const cats =
      selected.catalogueNos && selected.catalogueNos.length > 0
        ? selected.catalogueNos
        : [selected.catalogueNo];
    setCatalogueNo(cats[0] ?? '');
    setSize(
      selected.sizes && selected.sizes.length > 0 ? selected.sizes[0] : (selected.size ?? ''),
    );
  }, [selected?._id]);

  const catalogueOptions = selected
    ? selected.catalogueNos && selected.catalogueNos.length > 0
      ? selected.catalogueNos
      : [selected.catalogueNo]
    : [];
  const sizeOptions = selected?.sizes ?? [];

  const shelfLifeMonths = selected?.shelfLifeMonths || 60;
  const shelfYears =
    shelfLifeMonths % 12 === 0 ? String(shelfLifeMonths / 12) : (shelfLifeMonths / 12).toFixed(1);
  const expiryPreview = (() => {
    const [y, m, d] = manufacturingDate.split('-').map(Number);
    if (!y || !m || !d) return '';
    const targetMonth = m - 1 + shelfLifeMonths;
    const targetYear = y + Math.floor(targetMonth / 12);
    const normalizedMonth = ((targetMonth % 12) + 12) % 12;
    const lastDay = new Date(targetYear, normalizedMonth + 1, 0).getDate();
    const expiry = new Date(targetYear, normalizedMonth, Math.min(d, lastDay));
    expiry.setDate(expiry.getDate() - 1);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(expiry.getDate())}/${pad(expiry.getMonth() + 1)}/${expiry.getFullYear()}`;
  })();

  const create = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<ApiResponse<BatchDetail>>('/batches', {
        productId,
        batchSize: Number(batchSize),
        manufacturingDate,
        batchNo: batchNo.trim(),
        catalogueNo: catalogueNo.trim(),
        size: size.trim(),
      });
      return data.data;
    },
    onSuccess: (batch) => navigate(`/batches/${batch.id}`),
    onError: (err: unknown) => {
      const message =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to create batch';
      setError(message);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!productId) {
      setError('Product name is required');
      return;
    }
    if (!catalogueNo.trim()) {
      setError('Catalogue No. is required');
      return;
    }
    if (!size.trim()) {
      setError('Size / spec is required');
      return;
    }
    if (!batchNo.trim()) {
      setError('Batch No. is required');
      return;
    }
    if (!batchSize.trim() || !Number.isFinite(Number(batchSize)) || Number(batchSize) < 1) {
      setError('Batch size is required');
      return;
    }
    if (!manufacturingDate) {
      setError('Manufacturing date is required');
      return;
    }
    create.mutate();
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <Link to="/batches" className="text-sm text-brand-800 hover:underline">
          ← Back to batches
        </Link>
        <h1 className="mt-2 font-display text-xl font-semibold text-brand-950 sm:text-2xl">
          Create Batch
        </h1>
        <p className="mt-1 text-sm text-muted">Start a new electronic batch manufacturing record</p>
      </div>

      <form
        onSubmit={onSubmit}
        className="space-y-4 rounded-xl border border-line bg-white/90 p-4 shadow-sm sm:p-6"
      >
        <label className="block text-sm font-medium">
          Product Name <span className="text-danger">*</span>
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
            required
          >
            {(products.data ?? []).map((p) => (
              <option key={p._id} value={p._id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block text-sm font-medium">
            Catalogue No. <span className="text-danger">*</span>
            {catalogueOptions.filter((c) => String(c ?? '').trim()).length > 0 ? (
              <select
                value={catalogueNo}
                onChange={(e) => setCatalogueNo(e.target.value)}
                required
                className="mt-1.5 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              >
                {catalogueOptions.filter((c) => String(c ?? '').trim()).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={catalogueNo}
                onChange={(e) => setCatalogueNo(e.target.value)}
                placeholder="Enter catalogue no."
                maxLength={120}
                required
                className="mt-1.5 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            )}
          </label>
          <label className="block text-sm font-medium">
            Size / spec <span className="text-danger">*</span>
            {sizeOptions.filter((s) => String(s ?? '').trim()).length > 0 ? (
              <select
                value={size}
                onChange={(e) => setSize(e.target.value)}
                required
                className="mt-1.5 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              >
                {sizeOptions.filter((s) => String(s ?? '').trim()).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={size}
                onChange={(e) => setSize(e.target.value)}
                placeholder="e.g. 10X22 (gauge x length)"
                maxLength={80}
                required
                className="mt-1.5 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            )}
          </label>
          <label className="block text-sm font-medium">
            Batch No. <span className="text-danger">*</span>
            <input
              value={batchNo}
              onChange={(e) => setBatchNo(e.target.value)}
              placeholder="e.g. IN26091401"
              required
              className="mt-1.5 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
            />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Batch Size <span className="text-danger">*</span>
            <input
              type="number"
              min={1}
              step={1}
              value={batchSize}
              onChange={(e) => setBatchSize(e.target.value)}
              placeholder="Enter batch size"
              className="mt-1.5 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              required
            />
          </label>
          <label className="block text-sm font-medium">
            Manufacturing Date <span className="text-danger">*</span>
            <input
              type="date"
              value={manufacturingDate}
              onChange={(e) => setManufacturingDate(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              required
            />
          </label>
        </div>

        <p className="text-xs text-muted">
          {selected ? `Shelf life: ${shelfYears} years (from product) · ` : ''}
          {expiryPreview ? `Expiry auto-calculated: ${expiryPreview} (manufacturing date + shelf life - 1 day) · ` : ''}
          Sterility date is stamped automatically when sterilization starts.
        </p>

        {error && <p className="text-sm text-danger">{error}</p>}

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end sm:gap-3">
          <Link
            to="/batches"
            className="rounded-md border border-line px-4 py-2 text-sm hover:bg-brand-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={create.isPending}
            className="rounded-md bg-brand-900 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-60"
          >
            {create.isPending ? 'Creating…' : 'Create Draft Batch'}
          </button>
        </div>
      </form>
    </div>
  );
}
