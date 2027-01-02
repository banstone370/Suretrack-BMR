import { ChevronDown, ChevronRight, FileText, Lock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatDate } from '../../lib/utils';
import type { BatchDetail } from '../../types';
import { buildBatchDataContext, fieldSopSelections, resolveBmrText } from '../bmr-templates/resolve';
import {
  IMAGE_TYPES,
  SIGNATURE_TYPES,
  formatRowNumber,
  imageUrlOf,
  isManualField,
  isManualTable,
  resolveTableView,
  sectionElements,
  type SnapEl,
} from './bmrSectionUtils';

export type { SnapEl };

function yesNo(value: unknown): string {
  if (value === true || value === 'true' || value === 'Yes') return 'Yes';
  if (value === false || value === 'false' || value === 'No') return 'No';
  return value === undefined || value === null || value === '' ? '—' : String(value);
}

/**
 * Read-only BMR record summary for the batch detail page. Entry is performed
 * inside each template process stage, not from here.
 */
export function BatchBmrPanel({ batch }: { batch: BatchDetail; sectionId?: string }) {
  const [open, setOpen] = useState(false);
  const snap = batch.bmrTemplateSnapshot;
  const doc = snap?.document as
    | { sections?: Array<{ id: string; title?: string; elements?: SnapEl[] }> }
    | undefined;
  const data = (batch.bmrData ?? {}) as Record<string, any>;
  const ctx = useMemo(() => buildBatchDataContext(batch as unknown as Record<string, any>), [batch]);
  const locked = ['RELEASED', 'DISPATCHED', 'CANCELLED', 'ARCHIVED', 'REJECTED'].includes(batch.status);
  const etoBatch =
    data.__etoBatch && typeof data.__etoBatch === 'object'
      ? (data.__etoBatch as Record<string, any>)
      : null;

  const sections = useMemo(() => {
    return (doc?.sections ?? [])
      .map((section) => {
        const elements = sectionElements({ sections: [section] });
        return {
          id: section.id,
          title: section.title || section.id,
          fields: elements.filter(isManualField),
          tables: elements.filter(isManualTable),
          images: elements.filter((el) => IMAGE_TYPES.has(el.type)),
          signatures: elements.filter((el) => SIGNATURE_TYPES.has(el.type)),
        };
      })
      .filter(
        (s) => s.fields.length + s.tables.length + s.images.length + s.signatures.length > 0,
      );
  }, [doc]);

  if (!snap) return null;

  return (
    <section className="rounded-2xl border border-line bg-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-gradient-to-r from-brand-50/60 to-white px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-start gap-2.5">
          <FileText size={16} className="mt-0.5 shrink-0 text-accent-700" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-brand-950">
              BMR Template — {snap.templateName || 'Untitled template'}
            </h2>
            <p className="mt-0.5 text-[11px] text-muted">
              Doc. No. {snap.docId || '—'} | Issue {snap.issueNo || '—'} | Rev {snap.revisionNo ?? '—'} | Version{' '}
              {snap.version ?? batch.bmrTemplateVersion ?? '—'}
              {snap.effectiveDate ? ` | Effective ${formatDate(snap.effectiveDate)}` : ''}
              {snap.override ? ' | Product-specific override' : ''}
              {snap.capturedAt ? ` | Captured ${formatDate(snap.capturedAt)}` : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-surface"
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {open ? 'Hide record summary' : 'View record summary'}
        </button>
      </div>

      {open && (
        <div className="space-y-4 px-4 py-4 sm:px-5">
          <p className="text-[11px] text-muted">
            This is a read-only summary of the BMR entries recorded against this batch. Open a process stage to fill or
            update its section data, upload images and sign Done By / Checked By.
          </p>
          {locked && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              <Lock size={13} /> Record data is locked because the batch is {batch.status.replace('_', ' ')}.
            </div>
          )}

          {etoBatch && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] text-emerald-900">
              <span className="font-semibold uppercase tracking-wide text-emerald-800">ETO cartridge batch:</span>{' '}
              {String(etoBatch.cartridgeBatchNo || etoBatch.cartridgeId || '—')}
              {etoBatch.manufacturer ? ` · ${String(etoBatch.manufacturer)}` : ''}
              {etoBatch.expiryDate ? ` · Exp ${formatDate(String(etoBatch.expiryDate))}` : ''}
              {etoBatch.usedAt ? ` · Selected ${formatDate(String(etoBatch.usedAt))}` : ''}
            </div>
          )}

          {sections.length === 0 && (
            <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
              This template has no manual-entry fields, tables, images or signatures.
            </p>
          )}

          {sections.map((section) => (
            <div key={section.id} className="space-y-2 rounded-xl border border-line p-3">
              <h3 className="text-xs font-semibold text-brand-950">{section.title}</h3>

              {section.images.length > 0 && (
                <div className="flex flex-wrap gap-3">
                  {section.images.map((el) => {
                    const url = imageUrlOf(el, data);
                    return (
                      <div key={el.id} className="space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                          {String(el.props?.label || el.props?.alt || el.type)}
                        </p>
                        {url ? (
                          <img
                            src={url}
                            alt={String(el.props?.label || 'BMR image')}
                            className="max-h-32 rounded border border-line bg-white object-contain p-1"
                          />
                        ) : (
                          <p className="text-[11px] text-muted">No image uploaded</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {section.fields.length > 0 && (
                <div className="grid gap-x-4 gap-y-1 text-[11px] sm:grid-cols-2">
                  {section.fields.map((el) => {
                    const raw = data[el.id] ?? el.props?.defaultValue;
                    return (
                      <p key={el.id} className="flex gap-2">
                        <span className="shrink-0 font-medium text-slate-600">
                          {resolveBmrText(String(el.props?.label || el.type), ctx, undefined, fieldSopSelections(el.props, 'label'))}:
                        </span>
                        <span className="text-ink">
                          {resolveBmrText(yesNo(raw), ctx, undefined, el.props?.sopSelection as string | undefined)}
                        </span>
                      </p>
                    );
                  })}
                </div>
              )}

              {section.tables.map((table) => {
                const p = table.props ?? {};
                const view = resolveTableView(table, data[table.id], ctx);
                return (
                  <div key={table.id} className="overflow-x-auto rounded-lg border border-line">
                    <table className="w-full min-w-[420px] border-collapse text-[10.5px]">
                      <thead>
                        <tr className="bg-surface/70 text-left uppercase tracking-wide text-slate-500">
                          {view.columns.map((c) =>
                            c.isRowNumber ? (
                              <th key="__rownum" className="border-b border-line px-2 py-1 text-center">
                                {c.label}
                              </th>
                            ) : (
                              <th key={c.id} className="border-b border-line px-2 py-1">
                                {c.label}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {view.rows.map((row, ri) => (
                          <tr key={ri} className="border-b border-line last:border-b-0">
                            {view.columns.map((c) =>
                              c.isRowNumber ? (
                                <td key="__rownum" className="px-2 py-1 text-center text-muted">
                                  {formatRowNumber(ri + 1 + (Number(p.rowNumberStart) || 0), String(p.rowNumberFormat || 'plain'))}
                                </td>
                              ) : (
                                <td key={c.id} className="px-2 py-1 text-ink">
                                  {row?.[c.key] === undefined || row?.[c.key] === null || row?.[c.key] === ''
                                    ? '—'
                                    : resolveBmrText(String(row[c.key]), ctx)}
                                </td>
                              ),
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}

              {section.signatures.length > 0 && (
                <div className="grid gap-2 text-[11px] sm:grid-cols-2">
                  {section.signatures.map((el) => {
                    const sig = data[el.id];
                    const obj = sig && typeof sig === 'object' ? (sig as Record<string, any>) : {};
                    return (
                      <p key={el.id} className="rounded border border-line bg-surface/40 px-2 py-1.5">
                        <span className="font-semibold text-slate-600">
                          {String(el.props?.label || 'Signature')}:
                        </span>{' '}
                        {obj.name ? (
                          <>
                            {String(obj.name)}
                            {obj.employeeId ? ` (${String(obj.employeeId)})` : ''}
                            {obj.signedAt ? ` | ${formatDate(String(obj.signedAt))}` : ''}
                          </>
                        ) : (
                          <span className="text-muted">Not signed</span>
                        )}
                      </p>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
