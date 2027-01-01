import { Pencil, Search, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { Modal } from '../../components/common/Modal';
import { api } from '../../lib/api';
import { matchesSearch } from '../../lib/search';
import type { ApiResponse, Product } from '../../types';

const EMPTY_FORM = {
  name: '',
  category: '',
  catalogueNos: '',
  sizes: '',
  variants: '',
  description: '',
  expiryYears: '5',
};

/** Product-master fields only (no process template) used by the add/edit forms. */
const EMPTY_EDIT_FORM = {
  name: '',
  category: '',
  catalogueNos: '',
  sizes: '',
  variants: '',
  description: '',
  expiryYears: '5',
};

function parseLines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function templateOf(product: Product) {
  const t = product.processTemplateId;
  return typeof t === 'object' && t ? t : null;
}

export function ProductsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState(EMPTY_EDIT_FORM);
  const [editError, setEditError] = useState('');
  const [search, setSearch] = useState('');

  const products = useQuery({
    queryKey: ['products'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Product[]>>('/products');
      return data.data;
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      const catalogueNos = parseLines(form.catalogueNos);
      const sizes = parseLines(form.sizes);
      const variants = parseLines(form.variants);
      const payload = {
        name: form.name.trim(),
        category: form.category.trim() || undefined,
        catalogueNo: catalogueNos[0],
        catalogueNos,
        size: sizes[0],
        sizes,
        variants,
        description: form.description.trim() || undefined,
        shelfLifeMonths: Math.round(Number(form.expiryYears) * 12),
      };
      const { data } = await api.post<ApiResponse<Product>>('/products', payload);
      return data.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      setForm(EMPTY_FORM);
      setShowForm(false);
      setError('');
    },
    onError: (err: unknown) => {
      setError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to create product',
      );
    },
  });

  const update = useMutation({
    mutationFn: async () => {
      const catalogueNos = parseLines(editForm.catalogueNos);
      const sizes = parseLines(editForm.sizes);
      const variants = parseLines(editForm.variants);
      const payload = {
        name: editForm.name.trim(),
        category: editForm.category.trim() || undefined,
        catalogueNo: catalogueNos[0],
        catalogueNos,
        size: sizes[0],
        sizes,
        variants,
        description: editForm.description.trim(),
        shelfLifeMonths: Math.round(Number(editForm.expiryYears) * 12),
      };
      const { data } = await api.put<ApiResponse<Product>>(
        `/products/${editingProductId}`,
        payload,
      );
      return data.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      setEditingProductId(null);
      setEditError('');
    },
    onError: (err: unknown) => {
      setEditError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to update product',
      );
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    create.mutate();
  }

  function onEditSubmit(e: FormEvent) {
    e.preventDefault();
    setEditError('');
    update.mutate();
  }

  function setField(key: keyof typeof EMPTY_FORM, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function setEditField(key: keyof typeof EMPTY_EDIT_FORM, value: string) {
    setEditForm((prev) => ({ ...prev, [key]: value }));
  }

  function openCreate() {
    setForm(EMPTY_FORM);
    setEditingProductId(null);
    setEditError('');
    setError('');
    setShowForm(true);
  }

  function closeCreate() {
    setShowForm(false);
    setError('');
  }

  function openEdit(product: Product) {
    setShowForm(false);
    setError('');
    setEditForm({
      name: product.name,
      category: product.category ?? '',
      catalogueNos: (product.catalogueNos && product.catalogueNos.length > 0
        ? product.catalogueNos
        : [product.catalogueNo]
      ).join('\n'),
      sizes: (product.sizes && product.sizes.length > 0
        ? product.sizes
        : product.size
          ? [product.size]
          : []
      ).join('\n'),
      variants: (product.variants ?? []).join('\n'),
      description: product.description ?? '',
      expiryYears: String(product.shelfLifeMonths / 12),
    });
    setEditError('');
    setEditingProductId(product._id);
  }

  const canManage = hasPermission('products:manage');
  const productToEdit = (products.data ?? []).find((p) => p._id === editingProductId) ?? null;
  const allProducts = products.data ?? [];
  const filteredProducts = useMemo(
    () =>
      allProducts.filter((product) => {
        const template = templateOf(product);
        return matchesSearch(
          [
            product.name,
            product.category,
            product.catalogueNo,
            ...(product.catalogueNos ?? []),
            product.size,
            ...(product.sizes ?? []),
            ...(product.variants ?? []),
            product.description,
            template?.name,
            template?.docId,
          ],
          search,
        );
      }),
    [allProducts, search],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-semibold text-brand-950 sm:text-2xl">
            Products
          </h1>
          <p className="mt-1 text-sm text-muted">Product masters and BMR process templates</p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex w-full items-center justify-center rounded-md bg-brand-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-800 sm:w-auto sm:py-2"
          >
            Add Product
          </button>
        )}
      </div>

      <Modal
        open={canManage && showForm}
        title="Add Product"
        subtitle="Create a new product master"
        onClose={closeCreate}
        size="lg"
      >
        <form onSubmit={onSubmit} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">
              Product name
              <input
                required
                value={form.name}
                onChange={(e) => setField('name', e.target.value)}
                placeholder="e.g. INTRODUCER NEEDLE"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Category
              <input
                value={form.category}
                onChange={(e) => setField('category', e.target.value)}
                placeholder="e.g. Cardiology"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Catalogue numbers (one per line)
              <textarea
                required
                rows={2}
                value={form.catalogueNos}
                onChange={(e) => setField('catalogueNos', e.target.value)}
                placeholder="e.g. IN-002"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Size/Gauge/Fr X Length (one per line)
              <textarea
                rows={2}
                value={form.sizes}
                onChange={(e) => setField('sizes', e.target.value)}
                placeholder="e.g. 18G X 10 cm&#10;20G X 8 cm"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Type / Variant (one per line)
              <textarea
                rows={2}
                value={form.variants}
                onChange={(e) => setField('variants', e.target.value)}
                placeholder="e.g. ARTERIAL CATHETER KIT"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium sm:col-span-2">
              Description
              <textarea
                value={form.description}
                onChange={(e) => setField('description', e.target.value)}
                rows={2}
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Expiry duration (years)
              <input
                required
                type="number"
                min={1}
                step="any"
                value={form.expiryYears}
                onChange={(e) => setField('expiryYears', e.target.value)}
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            {error ? <p className="text-sm text-danger">{error}</p> : <span />}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={closeCreate}
                className="rounded-md border border-line px-4 py-2.5 text-sm hover:bg-brand-50 sm:py-2"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={create.isPending}
                className="rounded-md bg-accent-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-500 disabled:opacity-60 sm:py-2"
              >
                {create.isPending ? 'Saving…' : 'Save product'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={canManage && Boolean(productToEdit)}
        title="Edit product"
        subtitle={
          productToEdit
            ? `${productToEdit.catalogueNo} · process template is not modified here`
            : undefined
        }
        onClose={() => {
          setEditingProductId(null);
          setEditError('');
        }}
        size="lg"
      >
        <form onSubmit={onEditSubmit} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">
              Product name
              <input
                required
                value={editForm.name}
                onChange={(e) => setEditField('name', e.target.value)}
                placeholder="e.g. INTRODUCER NEEDLE"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Category
              <input
                value={editForm.category}
                onChange={(e) => setEditField('category', e.target.value)}
                placeholder="e.g. Cardiology"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Catalogue numbers (one per line)
              <textarea
                required
                rows={2}
                value={editForm.catalogueNos}
                onChange={(e) => setEditField('catalogueNos', e.target.value)}
                placeholder="e.g. IN-002"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Size/Gauge/Fr X Length (one per line)
              <textarea
                rows={2}
                value={editForm.sizes}
                onChange={(e) => setEditField('sizes', e.target.value)}
                placeholder="e.g. 18G X 10 cm&#10;20G X 8 cm"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Type / Variant (one per line)
              <textarea
                rows={2}
                value={editForm.variants}
                onChange={(e) => setEditField('variants', e.target.value)}
                placeholder="e.g. ARTERIAL CATHETER KIT"
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium sm:col-span-2">
              Description
              <textarea
                value={editForm.description}
                onChange={(e) => setEditField('description', e.target.value)}
                rows={2}
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
            <label className="text-sm font-medium">
              Expiry duration (years)
              <input
                required
                type="number"
                min={1}
                step="any"
                value={editForm.expiryYears}
                onChange={(e) => setEditField('expiryYears', e.target.value)}
                className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none ring-brand-800 focus:ring-2"
              />
            </label>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            {editError ? <p className="text-sm text-danger">{editError}</p> : <span />}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingProductId(null);
                  setEditError('');
                }}
                className="rounded-md border border-line px-4 py-2.5 text-sm hover:bg-brand-50 sm:py-2"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={update.isPending}
                className="rounded-md bg-accent-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-500 disabled:opacity-60 sm:py-2"
              >
                {update.isPending ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </div>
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
            placeholder="Search products by name, category, catalogue no., size or variant…"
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
          Showing {filteredProducts.length} of {allProducts.length} product
          {allProducts.length === 1 ? '' : 's'}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {filteredProducts.map((product) => {
          const template = templateOf(product);
          return (
            <article
              key={product._id}
              className="rounded-xl border border-line bg-white/90 p-3 shadow-sm sm:p-5"
            >
              <h2 className="font-display text-lg font-semibold text-brand-900">
                {product.name}
              </h2>
              {product.category && (
                <p className="mt-0.5 text-xs font-medium uppercase tracking-wide text-muted">
                  {product.category}
                </p>
              )}
              <p className="mt-1 text-sm text-muted">
                <span className="font-medium text-ink">Catalogue numbers:</span>{' '}
                {(product.catalogueNos && product.catalogueNos.length > 0
                  ? product.catalogueNos
                  : [product.catalogueNo]
                ).join(', ')}
              </p>
              {(product.sizes?.length || product.size) ? (
                <p className="mt-0.5 text-sm text-muted">
                  <span className="font-medium text-ink">Size/Gauge/Fr X Length:</span>{' '}
                  {(product.sizes && product.sizes.length > 0
                    ? product.sizes
                    : [product.size]
                  ).filter(Boolean).join(', ')}
                </p>
              ) : null}
              {product.variants && product.variants.length > 0 && (
                <p className="mt-0.5 text-sm text-muted">
                  <span className="font-medium text-ink">Type/Variant:</span>{' '}
                  {product.variants.join(', ')}
                </p>
              )}
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-muted">Shelf life</dt>
                  <dd className="font-medium">
                    {(product.shelfLifeMonths / 12).toFixed(
                      product.shelfLifeMonths % 12 === 0 ? 0 : 1,
                    )}{' '}
                    years
                  </dd>
                </div>
              </dl>
              {product.description && (
                <p className="mt-3 text-sm text-muted">{product.description}</p>
              )}
              {template && (
                <>
                  <div className="mt-4 rounded-lg bg-brand-50/70 p-3 text-xs text-muted sm:text-sm">
                    <p className="font-medium text-ink">{template.name}</p>
                    <p className="mt-1">
                      Seal {template.sealingParams?.temperatureC ?? '—'}°C · ETO{' '}
                      {template.sterilizationParams?.temperatureC ?? '—'}°C /{' '}
                      {template.sterilizationParams?.durationHours ?? '—'}h /{' '}
                      {template.sterilizationParams?.etoCartridgeGrams ?? '—'}g
                    </p>
                    <p className="mt-1">
                      {template.storageCondition ?? 'Store at Room Temperature'}
                    </p>
                    {template.docId && (
                      <>
                        <p className="mt-1">
                          BMR {template.docId}
                          {template.bmrIssueNo ? ` · Issue ${template.bmrIssueNo}` : ''}
                          {template.bmrEffectiveDate
                            ? ` · Effective ${template.bmrEffectiveDate}`
                            : ''}
                        </p>
                        <p className="mt-1">
                          {template.rawMaterials?.length ?? 0} raw materials ·{' '}
                          {template.manufacturingSteps?.length ?? 0} manufacturing steps ·{' '}
                          {template.sealingModes?.length ?? 0} sealing modes
                        </p>
                      </>
                    )}
                    {(template.optionalStages?.length ?? 0) > 0 && (
                      <p className="mt-1 font-medium text-warn">
                        Skipped stages: {template.optionalStages!.join(', ')}
                      </p>
                    )}
                  </div>
                </>
              )}

              {canManage && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(product)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-3 py-1.5 text-sm font-medium text-brand-900 hover:bg-brand-50"
                  >
                    <Pencil size={13} /> Edit
                  </button>
                </div>
              )}
            </article>
          );
        })}
        {products.isSuccess && allProducts.length === 0 && (
          <p className="text-sm text-muted sm:col-span-2">No products yet. Add the first product.</p>
        )}
        {products.isSuccess && allProducts.length > 0 && filteredProducts.length === 0 && (
          <div className="sm:col-span-2 rounded-xl border border-dashed border-line bg-white/70 px-4 py-8 text-center">
            <p className="text-sm text-muted">No products match “{search}”.</p>
            <button
              type="button"
              onClick={() => setSearch('')}
              className="mt-2 text-sm font-medium text-brand-800 hover:underline"
            >
              Clear search
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
