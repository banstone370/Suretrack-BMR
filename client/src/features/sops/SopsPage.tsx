import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { Modal } from '../../components/common/Modal';
import { api } from '../../lib/api';
import { matchesSearch } from '../../lib/search';
import { formatDate } from '../../lib/utils';
import type { ApiResponse } from '../../types';

interface Sop {
  _id: string;
  sopNo: string;
  title: string;
  version: string;
  effectiveDate: string;
  status: string;
  description?: string;
  documentUrl?: string;
  sections?: Array<{ title: string; content: string }>;
}

const EMPTY_FORM = {
  sopNo: '',
  title: '',
  version: '1.0',
  effectiveDate: new Date().toISOString().slice(0, 10),
  description: '',
  sections: '',
  status: 'APPROVED' as 'DRAFT' | 'APPROVED' | 'SUPERSEDED',
};

function parseSections(raw: string): Array<{ title: string; content: string }> {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf('|');
      if (idx === -1) return { title: line.slice(0, 80), content: line };
      return { title: line.slice(0, idx).trim(), content: line.slice(idx + 1).trim() };
    })
    .filter((s) => s.title && s.content);
}

function sectionsToText(sections?: Array<{ title: string; content: string }>): string {
  return (sections ?? []).map((s) => `${s.title} | ${s.content}`).join('\n');
}

export function SopsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');

  const list = useQuery({
    queryKey: ['sops'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<Sop[]>>('/sops');
      return data.data;
    },
  });

  const create = useMutation({
    mutationFn: async () => {
      const { sections, ...rest } = form;
      const payload = {
        ...rest,
        sections: parseSections(sections),
      };
      if (editingId) {
        const { data } = await api.patch(`/sops/${editingId}`, payload);
        return data;
      }
      const { data } = await api.post('/sops', payload);
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sops'] });
      const wasEditing = Boolean(editingId);
      setForm({ ...EMPTY_FORM, effectiveDate: new Date().toISOString().slice(0, 10) });
      setEditingId(null);
      setShowForm(false);
      setError('');
      setMessage(wasEditing ? 'SOP updated.' : 'SOP added.');
    },
    onError: (err: unknown) => {
      setMessage('');
      setError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to save SOP',
      );
    },
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.delete(`/sops/${id}`);
      return data;
    },
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: ['sops'] });
      if (editingId === id) {
        setEditingId(null);
        setForm({ ...EMPTY_FORM, effectiveDate: new Date().toISOString().slice(0, 10) });
      }
      setError('');
      setMessage('SOP deleted.');
    },
    onError: (err: unknown) => {
      setMessage('');
      setError(
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ?? 'Failed to delete SOP',
      );
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  function openAdd() {
    setForm({ ...EMPTY_FORM, effectiveDate: new Date().toISOString().slice(0, 10) });
    setEditingId(null);
    setError('');
    setMessage('');
    setShowForm(true);
  }

  function closeModal() {
    setShowForm(false);
    setEditingId(null);
    setError('');
    setForm({ ...EMPTY_FORM, effectiveDate: new Date().toISOString().slice(0, 10) });
  }

  function openEdit(sop: Sop) {
    setEditingId(sop._id);
    setError('');
    setMessage('');
    setForm({
      sopNo: sop.sopNo,
      title: sop.title,
      version: sop.version,
      effectiveDate: String(sop.effectiveDate ?? '').slice(0, 10),
      description: sop.description ?? '',
      sections: sectionsToText(sop.sections),
      status: (sop.status as 'DRAFT' | 'APPROVED' | 'SUPERSEDED') ?? 'DRAFT',
    });
    setShowForm(true);
  }

  const allSops = list.data ?? [];
  const filteredSops = useMemo(
    () =>
      allSops.filter((sop) =>
        matchesSearch(
          [
            sop.sopNo,
            sop.title,
            sop.version,
            sop.status,
            sop.effectiveDate,
            formatDate(sop.effectiveDate),
            sop.description,
            ...(sop.sections ?? []).flatMap((section) => [section.title, section.content]),
          ],
          search,
        ),
      ),
    [allSops, search],
  );
  const canManage = hasPermission('sops:manage');

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold text-brand-950">SOPs</h1>
          <p className="mt-1 text-sm text-muted">
            Controlled procedures referenced by batch process templates
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-brand-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-800 sm:w-auto sm:py-2"
          >
            <Plus size={16} /> Add SOP
          </button>
        )}
      </div>

      {message && (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {message}
        </p>
      )}

      <Modal
        open={canManage && showForm}
        title={editingId ? 'Edit SOP' : 'Add SOP'}
        subtitle={
          editingId
            ? 'Update the controlled procedure details and sections'
            : 'Register a new controlled procedure'
        }
        onClose={closeModal}
        size="lg"
      >
        <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            SOP No.
            <input
              required
              value={form.sopNo}
              onChange={(e) => setForm((f) => ({ ...f, sopNo: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
              placeholder="SOP/MF/008"
            />
          </label>
          <label className="text-sm font-medium">
            Version
            <input
              required
              value={form.version}
              onChange={(e) => setForm((f) => ({ ...f, version: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium sm:col-span-2">
            Title
            <input
              required
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium">
            Effective date
            <input
              type="date"
              required
              value={form.effectiveDate}
              onChange={(e) => setForm((f) => ({ ...f, effectiveDate: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium">
            Status
            <select
              value={form.status}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  status: e.target.value as typeof form.status,
                }))
              }
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
            >
              <option value="DRAFT">Draft</option>
              <option value="APPROVED">Approved</option>
              <option value="SUPERSEDED">Superseded</option>
            </select>
          </label>
          <label className="text-sm font-medium sm:col-span-2">
            Description
            <textarea
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
              rows={2}
            />
          </label>
          <label className="text-sm font-medium sm:col-span-2">
            SOP sections <span className="font-normal text-muted">(one per line: Section title | Content)</span>
            <textarea
              value={form.sections}
              onChange={(e) => setForm((f) => ({ ...f, sections: e.target.value }))}
              className="mt-1 w-full rounded-md border border-line px-3 py-2"
              rows={3}
              placeholder={'Procedure | Wipe the pouch surface with 70% IPA\nSterilization | Expose to ETO at 55°C for 4 hours'}
            />
          </label>
          <div className="sm:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={create.isPending}
                className="rounded-md bg-brand-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {create.isPending ? 'Saving…' : editingId ? 'Save SOP' : 'Add SOP'}
              </button>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-md border border-line px-4 py-2 text-sm hover:bg-brand-50"
              >
                Cancel
              </button>
            </div>
            {error && <p className="mt-2 text-sm text-danger">{error}</p>}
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
            placeholder="Search SOPs by no., title, status, description or section…"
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
          Showing {filteredSops.length} of {allSops.length} SOP{allSops.length === 1 ? '' : 's'}
        </p>
      </div>

      <div className="table-scroll rounded-xl border border-line bg-white/80 shadow-sm">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-brand-50/80 text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-5 py-3 font-medium">SOP No.</th>
              <th className="px-5 py-3 font-medium">Title</th>
              <th className="px-5 py-3 font-medium">Version</th>
              <th className="px-5 py-3 font-medium">Effective</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Document</th>
              {hasPermission('sops:manage') && (
                <th className="px-5 py-3 font-medium">Actions</th>
              )}
            </tr>
          </thead>
          <tbody>
            {filteredSops.map((sop) => (
              <tr key={sop._id} className="border-t border-line/70">
                <td className="px-5 py-3 font-medium">{sop.sopNo}</td>
                <td className="px-5 py-3">
                  <div>{sop.title}</div>
                  {sop.description && (
                    <div className="text-xs text-muted">{sop.description}</div>
                  )}
                  {(sop.sections?.length ?? 0) > 0 && (
                    <div className="mt-0.5 text-[11px] text-muted">
                      {sop.sections!.length} section{sop.sections!.length === 1 ? '' : 's'}:{' '}
                      {sop.sections!.map((s) => s.title).join(', ')}
                    </div>
                  )}
                </td>
                <td className="px-5 py-3">{sop.version}</td>
                <td className="px-5 py-3 text-muted">{formatDate(sop.effectiveDate)}</td>
                <td className="px-5 py-3">{sop.status}</td>
                <td className="px-5 py-3">
                  <div className="flex flex-col gap-1">
                    {sop.documentUrl ? (
                      <a
                        href={sop.documentUrl}
                        className="text-xs text-brand-800 hover:underline"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Download
                      </a>
                    ) : (
                      <span className="text-xs text-muted">No file</span>
                    )}
                    {hasPermission('sops:manage') && (
                      <label className="cursor-pointer text-xs text-muted hover:underline">
                        Upload
                        <input
                          type="file"
                          className="hidden"
                          accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const formData = new FormData();
                            formData.append('file', file);
                            try {
                              await api.post(`/sops/${sop._id}/document`, formData, {
                                headers: { 'Content-Type': 'multipart/form-data' },
                              });
                              void queryClient.invalidateQueries({ queryKey: ['sops'] });
                            } catch {
                              setError('Document upload failed');
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>
                </td>
                {hasPermission('sops:manage') && (
                  <td className="px-5 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(sop)}
                        className="rounded-md border border-line bg-white px-2.5 py-1 text-xs font-medium text-brand-900 hover:bg-brand-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={remove.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Delete SOP ${sop.sopNo} (${sop.title})? This also removes its uploaded document.`,
                            )
                          ) {
                            remove.mutate(sop._id);
                          }
                        }}
                        className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {list.isSuccess && allSops.length === 0 && (
              <tr>
                <td
                  colSpan={canManage ? 7 : 6}
                  className="px-5 py-8 text-center text-sm text-muted"
                >
                  No SOPs yet.
                </td>
              </tr>
            )}
            {list.isSuccess && allSops.length > 0 && filteredSops.length === 0 && (
              <tr>
                <td
                  colSpan={canManage ? 7 : 6}
                  className="px-5 py-8 text-center text-sm text-muted"
                >
                  No SOPs match “{search}”.{' '}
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
