import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, FileText, Lock, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import { useAuth } from '../auth/AuthContext';
import type { ApiResponse, BatchDetail } from '../../types';

interface SnapEl {
  id: string;
  type: string;
  props?: Record<string, any>;
  columns?: Array<{ id: string; elements: SnapEl[] }>;
  elements?: SnapEl[];
}

const FIELD_TYPES = new Set([
  'text',
  'textarea',
  'number',
  'decimal',
  'date',
  'time',
  'datetime',
  'select',
  'radio',
  'checkbox',
  'yesno',
  'passfail',
  'calculated',
]);

const SIG_TYPES = new Set([
  'signature',
  'authorizedSignature',
  'preparedBy',
  'checkedBy',
  'verifiedBy',
  'approvedBy',
  'digitalSignature',
]);

const LOCKED = new Set(['RELEASED', 'DISPATCHED', 'CANCELLED', 'ARCHIVED', 'REJECTED']);

function walk(elements: SnapEl[] | undefined, out: SnapEl[]) {
  for (const el of elements ?? []) {
    out.push(el);
    if (el.type === 'columns') {
      for (const c of el.columns ?? []) walk(c.elements, out);
    } else if (el.type === 'container') {
      walk(el.elements, out);
    }
  }
}

function blankTableRow(cols: Array<Record<string, any>>): Record<string, any> {
  const row: Record<string, any> = {};
  for (const c of cols) {
    const value = c.defaultValue;
    if (value !== undefined && value !== null && value !== '') row[String(c.key || c.id)] = value;
  }
  return row;
}

const inputCls =
  'w-full rounded-md border border-line bg-white px-2 py-1 text-xs text-ink outline-none focus:border-accent-500 focus:ring-1 focus:ring-accent-300 disabled:bg-slate-50 disabled:text-slate-500';

export function BatchBmrPanel({ batch, sectionId }: { batch: BatchDetail; sectionId?: string }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(true);
  const snap = batch.bmrTemplateSnapshot;
  const doc = snap?.document as { sections?: Array<{ id: string; title?: string; elements?: SnapEl[] }> } | undefined;
  const [data, setData] = useState<Record<string, any>>(() => ({ ...(batch.bmrData ?? {}) }));
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const locked = LOCKED.has(batch.status);
  const canEdit = !locked && (hasPermission('batches:edit_production') || hasPermission('products:manage'));

  const elements = useMemo(() => {
    const out: SnapEl[] = [];
    for (const s of doc?.sections ?? []) {
      if (sectionId && s.id !== sectionId) continue;
      walk(s.elements, out);
    }
    return out;
  }, [doc, sectionId]);

  const manualFields = useMemo(
    () =>
      elements.filter((el) => {
        if (!FIELD_TYPES.has(el.type)) return false;
        if (el.type === 'calculated') return false;
        return !String(el.props?.binding ?? '').trim();
      }),
    [elements],
  );
  const manualTables = useMemo(
    () =>
      elements.filter((el) => {
        if (el.type !== 'table') return false;
        const src = String(el.props?.dataSource ?? 'manual').trim();
        return !src || src === 'manual';
      }),
    [elements],
  );
  const manualSignatures = useMemo(
    () => elements.filter((el) => SIG_TYPES.has(el.type) && !String(el.props?.binding ?? '').trim()),
    [elements],
  );

  const save = useMutation({
    mutationFn: async () => {
      const cleaned: Record<string, any> = {};
      for (const [k, v] of Object.entries(data)) {
        if (v === '' || v === undefined || v === null) continue;
        if (Array.isArray(v)) {
          const rows = v.filter((r) => r && typeof r === 'object' && Object.values(r).some((x) => x !== '' && x !== undefined && x !== null && x !== false));
          if (rows.length > 0) cleaned[k] = rows;
        } else if (typeof v === 'object') {
          if (Object.values(v).some((x) => x !== '' && x !== undefined && x !== null)) cleaned[k] = v;
        } else {
          cleaned[k] = v;
        }
      }
      const payload = sectionId ? { ...(batch.bmrData ?? {}), ...cleaned } : cleaned;
      const { data: res } = await api.put<ApiResponse<BatchDetail>>(`/batches/${batch.id}/bmr-data`, {
        data: payload,
        reason: reason.trim() || undefined,
      });
      return res.data;
    },
    onSuccess: () => {
      setMsg('BMR record data saved.');
      setErr('');
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['batch', batch.id] });
    },
    onError: (e: unknown) => {
      const m =
        (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ??
        'Could not save BMR record data';
      setErr(m);
      setMsg('');
    },
  });

  if (!snap) return null;

  const setField = (id: string, value: unknown) => setData((prev) => ({ ...prev, [id]: value }));
  const setRowCell = (tableId: string, rows: Array<Record<string, any>>, rowIdx: number, key: string, value: unknown) => {
    const next = rows.map((r, i) => (i === rowIdx ? { ...r, [key]: value } : r));
    setField(tableId, next);
  };
  const setSig = (id: string, patch: Record<string, any>) => {
    const cur = data[id] && typeof data[id] === 'object' ? data[id] : {};
    setField(id, { ...cur, ...patch });
  };

  return (
    <section className="rounded-2xl border border-line bg-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-gradient-to-r from-brand-50/60 to-white px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          <FileText size={16} className="mt-0.5 shrink-0 text-accent-700" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-brand-950">
              BMR Template · {snap.templateName || 'Untitled template'}
            </h2>
            <p className="mt-0.5 text-[11px] text-muted">
              Doc. No. {snap.docId || '—'} · Issue {snap.issueNo || '—'} · Rev {snap.revisionNo ?? '—'} · Version{' '}
              {snap.version ?? batch.bmrTemplateVersion ?? '—'}
              {snap.effectiveDate ? ` · Effective ${formatDate(snap.effectiveDate)}` : ''}
              {snap.override ? ' · Product-specific override' : ''}
              {snap.capturedAt ? ` · Captured ${formatDate(snap.capturedAt)}` : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-surface"
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {open ? 'Hide record data' : 'Enter / view record data'}
        </button>
      </div>

      {open && (
        <div className="space-y-4 px-4 py-4 sm:px-5">
          <p className="text-[11px] text-muted">
            This batch keeps a snapshot of the controlled template version captured when the batch was created. Manual
            fields, tables and signatures below are stored with the batch and printed in the generated BMR PDF alongside
            auto-populated product, batch and stage data.
          </p>
          {locked && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              <Lock size={13} /> Record data is locked because the batch is {batch.status.replace('_', ' ')}.
            </div>
          )}
          {!canEdit && !locked && (
            <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-slate-600">
              <Lock size={13} /> You have read-only access to this batch&apos;s BMR record data.
            </div>
          )}

          {manualFields.length === 0 && manualTables.length === 0 && manualSignatures.length === 0 && (
            <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
              This template has no manual-entry fields, tables or signatures — its PDF is populated entirely from
              product, batch, process and approval data.
            </p>
          )}

          {manualFields.length > 0 && (
            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Manual fields</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {manualFields.map((el) => {
                  const p = el.props ?? {};
                  const label = String(p.label || el.type);
                  const value = data[el.id];
                  const type = el.type;
                  let input: React.ReactNode;
                  if (type === 'checkbox') {
                    input = (
                      <label className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={value === true || value === 'true' || value === 'Yes'}
                          onChange={(e) => setField(el.id, e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#0b4f6c]"
                        />
                        {value === true || value === 'true' || value === 'Yes' ? 'Yes' : 'No'}
                      </label>
                    );
                  } else if (type === 'textarea') {
                    input = (
                      <textarea
                        rows={Math.min(6, Math.max(2, Number(p.rows) || 3))}
                        disabled={!canEdit}
                        className={inputCls}
                        value={value ?? ''}
                        onChange={(e) => setField(el.id, e.target.value)}
                      />
                    );
                  } else if (type === 'select' || type === 'radio') {
                    const options: string[] = Array.isArray(p.options) ? p.options.map(String) : [];
                    input = (
                      <select
                        disabled={!canEdit}
                        className={inputCls}
                        value={value ?? ''}
                        onChange={(e) => setField(el.id, e.target.value)}
                      >
                        <option value="">— Select —</option>
                        {options.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    );
                  } else if (type === 'yesno') {
                    input = (
                      <select
                        disabled={!canEdit}
                        className={inputCls}
                        value={value ?? ''}
                        onChange={(e) => setField(el.id, e.target.value)}
                      >
                        <option value="">— Select —</option>
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    );
                  } else if (type === 'passfail') {
                    input = (
                      <select
                        disabled={!canEdit}
                        className={inputCls}
                        value={value ?? ''}
                        onChange={(e) => setField(el.id, e.target.value)}
                      >
                        <option value="">— Select —</option>
                        <option value="PASS">PASS</option>
                        <option value="FAIL">FAIL</option>
                      </select>
                    );
                  } else if (type === 'date' || type === 'time' || type === 'datetime') {
                    input = (
                      <input
                        type={
                          type === 'date' ? 'date' : type === 'time' ? 'time' : 'datetime-local'
                        }
                        disabled={!canEdit}
                        className={inputCls}
                        value={typeof value === 'string' ? value : ''}
                        onChange={(e) => setField(el.id, e.target.value)}
                      />
                    );
                  } else {
                    input = (
                      <input
                        type={type === 'number' || type === 'decimal' ? 'number' : 'text'}
                        step={type === 'decimal' ? 'any' : undefined}
                        disabled={!canEdit}
                        className={inputCls}
                        value={value ?? ''}
                        onChange={(e) => setField(el.id, e.target.value)}
                      />
                    );
                  }
                  return (
                    <label key={el.id} className="block space-y-1">
                      <span className="block text-[10.5px] font-medium text-slate-600">
                        {label}
                        {p.required === true ? <span className="text-rose-600"> *</span> : null}
                      </span>
                      {input}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {manualTables.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">Manual tables</h3>
              {manualTables.map((table) => {
                const p = table.props ?? {};
                const cols: Array<Record<string, any>> = Array.isArray(p.columns) ? p.columns : [];
                const existing = Array.isArray(data[table.id]) ? (data[table.id] as Array<Record<string, any>>) : null;
                const rowCount = existing?.length ?? Math.max(0, Number(p.rows) || 0);
                const defaults = blankTableRow(cols);
                const rows: Array<Record<string, any>> = (existing ?? Array.from({ length: rowCount }, () => ({}))).map(
                  (row) => ({ ...defaults, ...(row ?? {}) }),
                );
                return (
                  <div key={table.id} className="overflow-hidden rounded-lg border border-line">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-[#eef2f5] px-3 py-1.5">
                      <p className="text-[11px] font-bold text-[#0b4f6c]">
                        {p.title || `Table · ${cols.length} columns`}
                      </p>
                      {canEdit && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setField(table.id, [...rows, blankTableRow(cols)])}
                            className="inline-flex items-center gap-1 rounded border border-line bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-surface"
                          >
                            <Plus size={10} /> Add row
                          </button>
                          <button
                            type="button"
                            disabled={rows.length <= 1}
                            onClick={() => setField(table.id, rows.slice(0, -1))}
                            className="inline-flex items-center gap-1 rounded border border-line bg-white px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                          >
                            <Trash2 size={10} /> Remove last
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[540px] border-collapse text-[11px]">
                        <thead>
                          <tr className="bg-surface/70 text-left text-[10px] uppercase tracking-wide text-slate-500">
                            {p.showRowNumbers === true && <th className="w-8 border-b border-line px-2 py-1.5 text-center">#</th>}
                            {cols.map((c) => (
                              <th key={c.id ?? c.key} className="border-b border-line px-2 py-1.5 font-semibold">
                                {c.label || c.key}
                                {c.required === true ? <span className="text-rose-600"> *</span> : null}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row, ri) => (
                            <tr key={ri} className="border-b border-line last:border-b-0">
                              {p.showRowNumbers === true && (
                                <td className="px-2 py-1 text-center text-[10.5px] text-muted">{ri + 1}</td>
                              )}
                              {cols.map((c) => {
                                const key = String(c.key || c.id);
                                const val = row?.[key];
                                const ctype = String(c.type || 'text');
                                const options: string[] = Array.isArray(c.options) ? c.options.map(String) : [];
                                return (
                                  <td key={key} className="px-1.5 py-1 align-middle">
                                    {ctype === 'checkbox' ? (
                                      <input
                                        type="checkbox"
                                        disabled={!canEdit}
                                        checked={val === true || val === 'true' || val === 'Yes'}
                                        onChange={(e) => setRowCell(table.id, rows, ri, key, e.target.checked)}
                                        className="h-3.5 w-3.5 accent-[#0b4f6c]"
                                      />
                                    ) : ctype === 'select' || ctype === 'dropdown' ? (
                                      <select
                                        disabled={!canEdit}
                                        className={inputCls}
                                        value={val ?? ''}
                                        onChange={(e) => setRowCell(table.id, rows, ri, key, e.target.value)}
                                      >
                                        <option value="">—</option>
                                        {options.map((o) => (
                                          <option key={o} value={o}>
                                            {o}
                                          </option>
                                        ))}
                                      </select>
                                    ) : ctype === 'textarea' ? (
                                      <textarea
                                        rows={2}
                                        disabled={!canEdit}
                                        className={inputCls}
                                        value={val ?? ''}
                                        onChange={(e) => setRowCell(table.id, rows, ri, key, e.target.value)}
                                      />
                                    ) : (
                                      <input
                                        type={
                                          ctype === 'date'
                                            ? 'date'
                                            : ctype === 'time'
                                              ? 'time'
                                              : ctype === 'datetime'
                                                ? 'datetime-local'
                                                : ctype === 'number' || ctype === 'decimal'
                                                  ? 'number'
                                                  : 'text'
                                        }
                                        step={ctype === 'decimal' ? 'any' : undefined}
                                        disabled={!canEdit}
                                        className={inputCls}
                                        value={val ?? ''}
                                        onChange={(e) => setRowCell(table.id, rows, ri, key, e.target.value)}
                                      />
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {manualSignatures.length > 0 && (
            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Manual signatures</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {manualSignatures.map((el) => {
                  const p = el.props ?? {};
                  const cur = data[el.id] && typeof data[el.id] === 'object' ? data[el.id] : {};
                  return (
                    <div key={el.id} className="space-y-2 rounded-lg border border-line bg-surface/40 p-2.5">
                      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-600">
                        {p.label || el.type}
                      </p>
                      <input
                        className={inputCls}
                        disabled={!canEdit}
                        placeholder="Name"
                        value={cur.name ?? ''}
                        onChange={(e) =>
                          setSig(el.id, {
                            ...cur,
                            name: e.target.value,
                            signedAt: cur.signedAt || new Date().toISOString(),
                            method: cur.method || 'MANUAL',
                          })
                        }
                      />
                      <input
                        className={inputCls}
                        disabled={!canEdit}
                        placeholder="Designation"
                        value={cur.designation ?? ''}
                        onChange={(e) => setSig(el.id, { ...cur, designation: e.target.value })}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {canEdit && (
            <div className="flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-end">
              <label className="min-w-0 flex-1 space-y-1">
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted">
                  Change reason (optional, recorded in audit trail)
                </span>
                <input
                  className={inputCls}
                  value={reason}
                  placeholder="e.g. Entered production observations"
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={save.isPending}
                onClick={() => save.mutate()}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-50"
              >
                {save.isPending ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save record data
              </button>
            </div>
          )}
          {msg && <p className="text-xs text-emerald-700">{msg}</p>}
          {err && <p className="text-xs text-rose-600">{err}</p>}
        </div>
      )}
    </section>
  );
}

export type { SnapEl };
