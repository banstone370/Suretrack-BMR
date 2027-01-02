import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  Copy,
  Download,
  Eye,
  FilePlus2,
  Layers,
  Loader2,
  Plus,
  Search,
  Settings2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { cn, formatDate } from '../../lib/utils';
import { useAuth } from '../auth/AuthContext';
import { AssignProductsModal } from './AssignProductsModal';
import { STATUS_STYLES } from './definitions';
import type { BmrTemplateDetail, BmrTemplateSummary } from './types';

const STATUS_TABS = ['ALL', 'DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED'];

function errMsg(err: unknown): string {
  const e = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
  return e?.response?.data?.error?.message ?? e?.message ?? 'Request failed';
}

export function TemplatesPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('products:manage');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [assignTarget, setAssignTarget] = useState<Pick<BmrTemplateDetail, 'id' | 'name' | 'status' | 'assignedProductIds' | 'overrideProductIds'> | null>(null);

  const templates = useQuery({
    queryKey: ['bmr-templates', statusFilter, search],
    queryFn: async () => {
      const { data } = await api.get<{ success: boolean; data: BmrTemplateSummary[] }>('/bmr-templates', {
        params: { status: statusFilter, q: search.trim() || undefined },
      });
      return data.data ?? [];
    },
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });

  const invalidate = () => {
    void refresh();
  };

  const openPdf = async (id: string) => {
    setError('');
    setBusyId(id);
    try {
      const { data } = await api.post(`/bmr-templates/${id}/preview`, {}, { responseType: 'blob' });
      const url = URL.createObjectURL(data as Blob);
      window.open(url, '_blank', 'noopener');
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyId('');
    }
  };

  const downloadComponentSheet = async (t: BmrTemplateSummary) => {
    setError('');
    setBusyId(t.id);
    try {
      const { data, headers } = await api.get(`/bmr-templates/${t.id}/components-sheet`, {
        responseType: 'blob',
      });
      const disposition = String(headers['content-disposition'] ?? '');
      const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
      let filename = `${t.name} - Component Sheet.xlsx`;
      const headerName = utf8Match ? decodeURIComponent(utf8Match[1]) : plainMatch?.[1];
      if (headerName) filename = headerName;
      const url = URL.createObjectURL(data as Blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      const blob = (err as { response?: { data?: unknown } })?.response?.data;
      let message = errMsg(err);
      if (blob instanceof Blob) {
        try {
          const parsed = JSON.parse(await blob.text()) as { error?: { message?: string } };
          if (parsed?.error?.message) message = parsed.error.message;
        } catch {
          /* ignore */
        }
      }
      setError(message);
    } finally {
      setBusyId('');
    }
  };

  const duplicate = async (t: BmrTemplateSummary) => {
    setError('');
    setBusyId(t.id);
    try {
      const { data } = await api.post<{ data: BmrTemplateDetail }>(`/bmr-templates/${t.id}/duplicate`, {});
      invalidate();
      navigate(`/bmr-templates/${data.data.id}/edit`);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyId('');
    }
  };

  const archive = async (t: BmrTemplateSummary) => {
    if (!window.confirm(`Archive “${t.name}”? Assigned products will be unassigned so new batches stop using it. Historical batch PDFs are preserved.`)) return;
    setError('');
    setBusyId(t.id);
    try {
      if (t.status === 'ARCHIVED') await api.post(`/bmr-templates/${t.id}/restore`, {});
      else await api.post(`/bmr-templates/${t.id}/archive`, {});
      invalidate();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyId('');
    }
  };

  const remove = async (t: BmrTemplateSummary) => {
    if (!window.confirm(`Permanently delete draft template “${t.name}” and all its versions? This cannot be undone.`)) return;
    setError('');
    setBusyId(t.id);
    try {
      await api.delete(`/bmr-templates/${t.id}`);
      invalidate();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusyId('');
    }
  };

  const rows = templates.data ?? [];
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of rows) m[r.status] = (m[r.status] ?? 0) + 1;
    return m;
  }, [rows]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-700">Quality documentation</p>
          <h1 className="mt-0.5 font-display text-2xl font-semibold text-ink">BMR Template Management</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Design dynamic Batch Manufacturing Record templates visually. Assign controlled templates to products; new batches snapshot the approved/published
            version automatically.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowNew(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-accent-700"
          >
            <Plus size={16} /> New Template
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}><X size={14} /></button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg border border-line bg-white p-1">
          {STATUS_TABS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={cn(
                'rounded-md px-2.5 py-1.5 text-xs font-medium transition',
                statusFilter === st ? 'bg-accent-600 text-white' : 'text-slate-600 hover:bg-surface',
              )}
            >
              {st === 'ALL' ? 'Active' : st.replace('_', ' ')}
              {statusFilter === st && st !== 'ALL' && counts[st] !== undefined ? ` (${counts[st]})` : ''}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            className="w-full rounded-lg border border-line bg-white py-2 pl-8 pr-2 text-xs text-ink outline-none focus:border-accent-500 focus:ring-1 focus:ring-accent-300"
            placeholder="Search templates by name, doc ID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {templates.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
          <Loader2 size={16} className="animate-spin" /> Loading templates…
        </div>
      ) : templates.isError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">Failed to load BMR templates.</div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-white p-10 text-center">
          <Layers size={28} className="mx-auto text-slate-300" />
          <h3 className="mt-2 text-sm font-semibold text-ink">No BMR templates here</h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-muted">
            {statusFilter === 'ALL' && !search
              ? 'Create your first template from scratch: add sections, tables, images, fields and approval signatures, then publish and assign it to products.'
              : 'No templates match the current filter.'}
          </p>
          {canManage && (
            <button
              type="button"
              onClick={() => setShowNew(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-accent-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-700"
            >
              <Plus size={14} /> New Template
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((t) => {
            const busy = busyId === t.id;
            const canAssign = canManage && (t.status === 'APPROVED' || t.status === 'PUBLISHED');
            return (
              <div key={t.id} className="flex flex-col rounded-xl border border-line bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-ink" title={t.name}>{t.name}</h3>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {t.docId || 'No Doc ID'} · Issue {t.issueNo || '01'} · Rev {t.revisionNo}
                      {t.status === 'PUBLISHED' || t.status === 'APPROVED' ? ` · v${t.version}` : ''}
                    </p>
                  </div>
                  <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold', STATUS_STYLES[t.status] ?? STATUS_STYLES.DRAFT)}>
                    {t.status.replace('_', ' ')}
                  </span>
                </div>
                {t.description && <p className="mt-2 line-clamp-2 text-xs text-muted">{t.description}</p>}
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-surface/70 p-2 text-center">
                  <div>
                    <p className="text-sm font-semibold text-ink">{t.sectionCount}</p>
                    <p className="text-[10px] uppercase tracking-wide text-muted">Sections</p>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ink">{t.elementCount}</p>
                    <p className="text-[10px] uppercase tracking-wide text-muted">Elements</p>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ink">{t.assignedCount}</p>
                    <p className="text-[10px] uppercase tracking-wide text-muted">Products</p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted">
                  <span>Effective: {t.effectiveDate ? formatDate(t.effectiveDate) : '—'}</span>
                  <span>Updated: {formatDate(t.updatedAt)}</span>
                  {(t.overrideProductIds?.length ?? 0) > 0 ? <span>{t.overrideProductIds.length} override(s)</span> : null}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
                  <Link
                    to={`/bmr-templates/${t.id}/edit`}
                    className="inline-flex items-center gap-1 rounded-md bg-accent-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-accent-700"
                  >
                    <Settings2 size={12} /> Open builder
                  </Link>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openPdf(t.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-surface disabled:opacity-50"
                    title="Generate sample PDF"
                  >
                    {busy ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />} Preview PDF
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void downloadComponentSheet(t)}
                    className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-surface disabled:opacity-50"
                    title="Download Excel component sheet (section-wise components and links)"
                  >
                    {busy ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />} Component Sheet
                  </button>
                  {canAssign && (
                    <button
                      type="button"
                      onClick={() => setAssignTarget(t)}
                      className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-surface"
                    >
                      <Users size={12} /> Assign
                    </button>
                  )}
                  {canManage && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => duplicate(t)}
                        className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-surface disabled:opacity-50"
                        title="Duplicate template"
                      >
                        <Copy size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => archive(t)}
                        className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-surface disabled:opacity-50"
                        title={t.status === 'ARCHIVED' ? 'Restore from archive' : 'Archive template'}
                      >
                        {t.status === 'ARCHIVED' ? <ArchiveRestore size={12} /> : <Archive size={12} />}
                      </button>
                      {t.status === 'DRAFT' && !t.publishedVersionId && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => remove(t)}
                          className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                          title="Delete draft template"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showNew && <NewTemplateModal onClose={() => setShowNew(false)} />}
      {assignTarget && (
        <AssignProductsModal
          template={assignTarget}
          onClose={() => setAssignTarget(null)}
          onChanged={() => {
            invalidate();
          }}
        />
      )}
    </div>
  );
}

function NewTemplateModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [docId, setDocId] = useState('');
  const [issueNo, setIssueNo] = useState('01');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [error, setError] = useState('');

  const create = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<{ data: BmrTemplateDetail }>('/bmr-templates', {
        name: name.trim(),
        description: description.trim() || undefined,
        docId: docId.trim() || undefined,
        issueNo: issueNo.trim() || '01',
        effectiveDate: effectiveDate || undefined,
      });
      return data.data;
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['bmr-templates'] });
      navigate(`/bmr-templates/${created.id}/edit`);
    },
    onError: (err) => setError(errMsg(err)),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3" role="dialog" aria-modal="true">
      <form
        className="w-full max-w-md rounded-xl border border-line bg-white shadow-2xl"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) {
            setError('Template name is required');
            return;
          }
          create.mutate();
        }}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <FilePlus2 size={16} className="text-accent-700" />
            <h2 className="text-sm font-semibold text-ink">Create BMR template</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-surface" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="space-y-3 px-4 py-4">
          <label className="block space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Template name *</span>
            <input autoFocus className="w-full rounded-md border border-line px-2.5 py-1.5 text-sm outline-none focus:border-accent-500" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Hypodermic Needle BMR" />
          </label>
          <label className="block space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Description</span>
            <textarea className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Doc ID</span>
              <input className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={docId} onChange={(e) => setDocId(e.target.value)} placeholder="ST/BMR/001" />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Issue No.</span>
              <input className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={issueNo} onChange={(e) => setIssueNo(e.target.value)} />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Effective date (optional)</span>
            <input type="date" className="w-full rounded-md border border-line px-2.5 py-1.5 text-xs outline-none focus:border-accent-500" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </label>
          <p className="rounded-md bg-surface px-2.5 py-2 text-[11px] text-muted">
            The template starts as <b>DRAFT</b> with a standard section skeleton (batch details). You can add unlimited sections, elements, tables, images and signatures in the visual builder.
          </p>
          {error && <p className="text-xs text-rose-600">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" onClick={onClose} className="rounded-md border border-line px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-surface">Cancel</button>
          <button type="submit" disabled={create.isPending} className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-50">
            {create.isPending && <Loader2 size={13} className="animate-spin" />}
            Create & open builder
          </button>
        </div>
      </form>
    </div>
  );
}
