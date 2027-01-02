import {
  Barcode as BarcodeIcon,
  Image as ImageIcon,
  ImageUp,
  Loader2,
  Plus,
  QrCode as QrIcon,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { formatDate } from '../../lib/utils';
import {
  evalCondition,
  formatDateValue,
  countSopOccurrences,
  fieldSopSelections,
  resolveBmrText,
  resolveField,
  resolveSignature,
} from '../bmr-templates/resolve';
import {
  SIGNATURE_TYPES,
  blankTableRow,
  formatRowNumber,
  hasFixedDefault,
  imageUrlOf,
  isManualField,
  isManualTable,
  isRowsFromColumnMatch,
  numberedSignatureLabel,
  resolveTableView,
  roleDisplayLabel,
  type SectionSignatureBindings,
  type SignRole,
  type SnapEl,
} from './bmrSectionUtils';

export interface BmrStageDateBounds {
  lower: Date | null;
  now: Date;
}

interface BmrStageLayoutBase {
  ctx: Record<string, any>;
  sectionHint: string;
  data: Record<string, any>;
  roles: SignRole[];
  signatureBindings: SectionSignatureBindings;
  editable: boolean;
  dateBounds: BmrStageDateBounds;
  setField: (id: string, value: unknown) => void;
  onUploadImage: (el: SnapEl, file: File) => void;
  uploadingElementId?: string;
  canSignRole: (roleId: string) => boolean;
  signDisabledReason: (roleId: string) => string;
  isRoleSigned: (roleId: string) => boolean;
  onSignRole: (roleId: string) => void;
}

export interface BmrStageLayoutProps extends BmrStageLayoutBase {
  elements: SnapEl[];
}

const inputCls =
  'w-full rounded-md border border-line bg-white px-2 py-1 text-xs text-ink outline-none focus:border-accent-500 focus:ring-1 focus:ring-accent-300 disabled:bg-slate-50 disabled:text-slate-500';

const pad2 = (n: number) => String(n).padStart(2, '0');
const localDateStr = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const localTimeStr = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const localDateTimeStr = (d: Date) => `${localDateStr(d)}T${localTimeStr(d)}`;
const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function dateTimeAttrs(
  kind: 'date' | 'time' | 'datetime',
  bounds: BmrStageDateBounds,
): { min?: string; max?: string } {
  const { lower, now } = bounds;
  if (kind === 'date') {
    return {
      ...(lower ? { min: localDateStr(lower) } : {}),
      max: localDateStr(now),
    };
  }
  if (kind === 'time') {
    return {
      ...(lower && sameLocalDay(lower, now) ? { min: localTimeStr(lower) } : {}),
      max: localTimeStr(now),
    };
  }
  return {
    ...(lower ? { min: localDateTimeStr(lower) } : {}),
    max: localDateTimeStr(now),
  };
}

function cellDisplayValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') {
    const obj = value as Record<string, any>;
    const label = obj.name ?? obj.label ?? obj.title ?? obj.value;
    if (label !== undefined && label !== null && typeof label !== 'object') return String(label);
    return '';
  }
  return String(value);
}

const SIG_DEFAULT_LABELS: Record<string, string> = {
  signature: 'Signature',
  authorizedSignature: 'Authorized Signatory',
  preparedBy: 'Prepared By',
  checkedBy: 'Checked By',
  verifiedBy: 'Verified By',
  approvedBy: 'Approved By',
  designation: 'Designation',
  approvalDate: 'Approval Date',
  digitalSignature: 'Digital Signature',
};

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
  'productInfo',
  'batchInfo',
]);

/**
 * Batch-filling renderer that mirrors the BMR visual template layout:
 * columns, containers, static text, fields, tables, images, attachments,
 * codes and numbered signature blocks render in template order.
 */
export function BmrStageLayout({ elements, ...rest }: BmrStageLayoutProps) {
  return <LayoutElements elements={elements} {...rest} />;
}

interface ElementsProps extends BmrStageLayoutBase {
  elements: SnapEl[];
}

type LayoutElementProps = BmrStageLayoutBase & { el: SnapEl };

function LayoutElements({ elements, ...rest }: ElementsProps) {
  return (
    <div className="space-y-2">
      {elements.map((el) => (
        <LayoutElement key={el.id} el={el} {...rest} />
      ))}
    </div>
  );
}

function LayoutElement({ el, ...rest }: LayoutElementProps) {
  if (!el || typeof el !== 'object') return null;
  const p = el.props ?? {};
  if ((el as { hidden?: boolean }).hidden === true) return null;
  if (p.visibleWhen?.field && !evalCondition(p.visibleWhen, rest.ctx)) return null;

  const type = el.type;
  if (type === 'columns') {
    const cols = el.columns ?? [];
    return (
      <div className="flex items-start" style={{ gap: p.gap ?? 8 }}>
        {cols.map((col, ci) => {
          const fallback = 100 / Math.max(1, cols.length);
          const width = Number(p.widths?.[ci] ?? fallback);
          return (
            <div key={col.id} style={{ width: `${width}%`, flex: '0 0 auto', minWidth: 0 }}>
              <LayoutElements elements={col.elements ?? []} {...rest} />
            </div>
          );
        })}
      </div>
    );
  }
  if (type === 'container') {
    return (
      <div
        style={{
          padding: p.padding ?? 6,
          border: `${p.borderWidth ?? 0}px solid ${p.borderColor || '#c3ced7'}`,
          background: p.bg || undefined,
        }}
        className="rounded"
      >
        <LayoutElements elements={el.elements ?? []} {...rest} />
      </div>
    );
  }

  const sop = (value: unknown, field = 'text', occurrenceOffset = 0) =>
    resolveBmrText(value, rest.ctx, rest.sectionHint, fieldSopSelections(p, field), occurrenceOffset);
  const style: CSSProperties = {
    fontFamily: p.fontFamily || undefined,
    fontSize: p.fontSize ? `${p.fontSize * 1.333}px` : undefined,
    fontWeight: p.bold ? 700 : undefined,
    fontStyle: p.italic ? 'italic' : undefined,
    textDecoration: p.underline ? 'underline' : undefined,
    textAlign: (p.align as CSSProperties['textAlign']) || undefined,
    color: p.color || undefined,
  };
  const box: CSSProperties = {
    background: p.bg || undefined,
    border: p.borderWidth ? `${p.borderWidth}px solid ${p.borderColor || '#d5dee5'}` : undefined,
    padding: p.padding ? `${p.padding}px` : undefined,
  };

  switch (type) {
    case 'heading':
      return (
        <div style={{ ...style, color: p.color || '#0b4f6c', fontSize: `${(p.fontSize ?? 13.5) * 1.333}px` }} className="font-bold">
          {sop(p.text ?? '')}
        </div>
      );
    case 'subheading':
      return (
        <div style={{ ...style, fontSize: `${(p.fontSize ?? 11) * 1.333}px` }} className="font-semibold">
          {sop(p.text ?? '')}
        </div>
      );
    case 'paragraph':
      return <div style={{ ...style, ...box }} className="whitespace-pre-wrap text-[12px] leading-5">{sop(p.text ?? '')}</div>;
    case 'richText':
      return (
        <div
          style={{ ...style, ...box }}
          className="bmr-richtext text-[12px] leading-5 [&_p]:my-0.5"
          dangerouslySetInnerHTML={{ __html: sop(p.text || '') }}
        />
      );
    case 'bulletList':
    case 'numberedList': {
      let offset = 0;
      const items: string[] = Array.isArray(p.items)
        ? p.items.map((it: unknown) => {
            const raw = String(it ?? '');
            const resolved = sop(raw, 'items', offset);
            offset += countSopOccurrences(raw);
            return resolved;
          })
        : [];
      return (
        <ul style={{ ...style, ...box }} className={`${type === 'bulletList' ? 'list-disc' : 'list-decimal'} pl-5 text-[12px] leading-5`}>
          {items.map((it, i) => (
            <li key={i}>{it}</li>
          ))}
        </ul>
      );
    }
    case 'instructions':
      return (
        <div
          className="whitespace-pre-wrap text-[11px] italic"
          style={{
            background: p.bg || '#f3f7fa',
            border: `1px solid ${p.borderColor || '#d9e2ea'}`,
            color: p.color || '#3f4c57',
            padding: p.padding ?? 6,
            ...style,
          }}
        >
          {sop(p.text ?? '')}
        </div>
      );
    case 'notes':
      return (
        <div
          className="whitespace-pre-wrap text-[11px] italic"
          style={{
            background: p.bg || '#fff8e6',
            border: `1px solid ${p.borderColor || '#e8cf94'}`,
            color: p.color || '#6b4e16',
            padding: p.padding ?? 6,
            ...style,
          }}
        >
          {sop(p.text ?? '')}
        </div>
      );
    case 'divider':
      return <div style={{ borderTop: `${p.borderWidth || 1}px solid ${p.borderColor || p.color || '#9fb0bd'}`, marginTop: 4, marginBottom: 4 }} />;
    case 'spacer':
      return <div style={{ height: p.height ?? 14 }} />;
    case 'pageBreak':
      return (
        <div className="flex items-center gap-2 py-2 text-[10px] font-medium uppercase tracking-wide text-slate-400">
          <span className="h-px flex-1 border-t border-dashed border-slate-400" />
          Page break
          <span className="h-px flex-1 border-t border-dashed border-slate-400" />
        </div>
      );
    case 'table':
      return <LayoutTable el={el} {...rest} />;
    case 'image':
    case 'imageCaption':
    case 'productLabel':
      return <LayoutImage el={el} {...rest} />;
    case 'imageGallery':
      return <LayoutGallery el={el} ctx={rest.ctx} />;
    case 'attachment':
    case 'pdfAttachment':
      return <LayoutAttachment el={el} ctx={rest.ctx} />;
    case 'qrCode':
    case 'barcode':
      return <LayoutCode el={el} ctx={rest.ctx} />;
    default:
      break;
  }

  if (type === 'designation' || type === 'approvalDate' || SIGNATURE_TYPES.has(type)) {
    return <LayoutSignature el={el} {...rest} />;
  }
  if (FIELD_TYPES.has(type)) {
    return <LayoutField el={el} {...rest} />;
  }
  return null;
}

function LayoutField({ el, ctx, sectionHint, data, editable, dateBounds, setField }: LayoutElementProps) {
  const p = el.props ?? {};
  const type = el.type;
  const label = resolveBmrText(String(p.label || ''), ctx, sectionHint, fieldSopSelections(p, 'label'));
  const widthStyle: CSSProperties | undefined = p.width
    ? { width: `${Math.min(100, Math.max(10, Number(p.width)))}%` }
    : undefined;

  if (!isManualField(el)) {
    const display = resolveField(el, { ...ctx, ...data, bmrData: data });
    const stacked = p.layout === 'stacked' || p.layout === 'boxed';
    const requiredStar = p.required === true ? <span className="text-rose-600"> *</span> : null;
    if (type === 'productInfo' || type === 'batchInfo') {
      return (
        <div style={widthStyle} className="text-[11px]">
          {label && (
            <div className="text-[10.5px] font-medium text-slate-600">
              {label}
              {requiredStar}
            </div>
          )}
          <div className="whitespace-pre-wrap text-xs text-slate-800">
            {display.hasValue ? display.text : <span className="italic text-slate-400">—</span>}
          </div>
        </div>
      );
    }
    return (
      <div style={widthStyle} className={stacked ? 'text-[11px]' : 'flex items-end gap-1.5 text-[11px]'}>
        {label && (
          <span className="shrink-0 text-[10.5px] font-medium text-slate-600">
            {label}
            {requiredStar}
          </span>
        )}
        <span className="min-w-0 flex-1 whitespace-pre-wrap text-xs text-slate-800">
          {display.hasValue ? display.text : <span className="inline-block w-full border-b border-slate-300">&nbsp;</span>}
        </span>
      </div>
    );
  }

  const fixedDefault = hasFixedDefault(p);
  const rawFieldValue = fixedDefault ? p.defaultValue : data[el.id];
  const value = fixedDefault
    ? resolveBmrText(String(rawFieldValue ?? ''), ctx, sectionHint, p.sopSelection)
    : rawFieldValue;
  const disabled = !editable || fixedDefault;

  let input: ReactNode;
  if (type === 'checkbox') {
    input = (
      <label className="flex items-center gap-2 text-xs text-slate-700">
        <input
          type="checkbox"
          disabled={disabled}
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
        rows={Math.min(8, Math.max(2, Number(p.rows) || 3))}
        disabled={disabled}
        className={inputCls}
        value={value ?? ''}
        onChange={(e) => setField(el.id, e.target.value)}
      />
    );
  } else if (type === 'select' || type === 'radio') {
    const options: string[] = Array.isArray(p.options) ? p.options.map(String) : [];
    input = (
      <select disabled={disabled} className={inputCls} value={value ?? ''} onChange={(e) => setField(el.id, e.target.value)}>
        <option value="">-- Select --</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  } else if (type === 'yesno') {
    input = (
      <select disabled={disabled} className={inputCls} value={value ?? ''} onChange={(e) => setField(el.id, e.target.value)}>
        <option value="">-- Select --</option>
        <option value="Yes">Yes</option>
        <option value="No">No</option>
      </select>
    );
  } else if (type === 'passfail') {
    input = (
      <select disabled={disabled} className={inputCls} value={value ?? ''} onChange={(e) => setField(el.id, e.target.value)}>
        <option value="">-- Select --</option>
        <option value="PASS">PASS</option>
        <option value="FAIL">FAIL</option>
      </select>
    );
  } else if (type === 'date' || type === 'time' || type === 'datetime') {
    const attrs = dateTimeAttrs(type, dateBounds);
    input = (
      <input
        type={type === 'date' ? 'date' : type === 'time' ? 'time' : 'datetime-local'}
        min={attrs.min}
        max={attrs.max}
        disabled={disabled}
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
        disabled={disabled}
        className={inputCls}
        value={value ?? ''}
        onChange={(e) => setField(el.id, e.target.value)}
      />
    );
  }

  return (
    <label style={widthStyle} className="block space-y-1">
      <span className="block text-[10.5px] font-medium text-slate-600">
        {label || 'Field'}
        {p.required === true && !fixedDefault ? <span className="text-rose-600"> *</span> : null}
        {fixedDefault ? (
          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-500">
            Template (locked)
          </span>
        ) : null}
      </span>
      {input}
    </label>
  );
}

function LayoutTable({
  el,
  ctx,
  sectionHint,
  data,
  roles,
  signatureBindings,
  editable,
  dateBounds,
  setField,
  canSignRole,
  signDisabledReason,
  isRoleSigned,
  onSignRole,
}: LayoutElementProps) {
  const p = el.props ?? {};
  const view = resolveTableView(el, data[el.id], ctx);
  const templateView = resolveTableView(el, undefined, ctx);
  const rows = view.rows;
  const headerMerges = view.headerMerges;
  const merges = view.merges;
  const manual = isManualTable(el);
  const canEditCells = editable && manual;
  const rowsFromColumn = String(p.rowsFromColumn ?? '').trim();
  const rowLocked = p.lockRows === true || Boolean(rowsFromColumn);
  const canChangeRows = canEditCells && !rowLocked;
  const hs = p.headerStyle ?? {};
  const fontSize = p.fontSize ?? 8.5;
  const pad = p.cellPadding ?? 4;
  const bw = p.borderWidth ?? 0.6;
  const borderColor = p.borderColor || '#7b8790';
  const widthStyle = { width: `${Math.min(100, Math.max(10, Number(p.width ?? 100)))}%` };
  const colDefs: Array<Record<string, any>> = Array.isArray(p.columns) ? p.columns : [];
  const findColumnDef = (c: { id?: string; key?: string }) =>
    colDefs.find((pc) => String(pc.key) === String(c.key) || String(pc.id) === String(c.id));
  const tableId = String(el.id);
  const seqMap = signatureBindings.sequence.columns[tableId] ?? {};
  const roleMap = signatureBindings.columnRoles[tableId] ?? {};
  const boundColumnRole = (c: { id?: string; key?: string }): string | null =>
    roleMap[String(c.id ?? '')] ?? roleMap[String(c.key ?? '')] ?? null;
  const isSignatureColumn = (c: { id?: string; key?: string }, type: unknown): boolean => {
    const colType = String(type ?? '').trim();
    return colType === 'signature' || SIGNATURE_TYPES.has(colType) || boundColumnRole(c) !== null;
  };
  const headerMerged = new Set<number>();
  for (const m of headerMerges) for (let c = m.col + 1; c < m.col + m.colSpan; c += 1) headerMerged.add(c);

  const setRows = (next: Array<Record<string, any>>) => setField(el.id, next);
  const setRowCell = (rowIdx: number, key: string, value: unknown) => {
    setRows(rows.map((r, i) => (i === rowIdx ? { ...r, [key]: value } : r)));
  };

  const title = p.title ? resolveBmrText(p.title, ctx, sectionHint, fieldSopSelections(p, 'title')) : '';

  return (
    <div style={widthStyle}>
      {(title || canChangeRows) && (
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          {title ? <div className="text-[11.5px] font-bold text-slate-800">{title}</div> : <span />}
          {canChangeRows && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setRows([...rows, blankTableRow(view.dataColumns)])}
                className="inline-flex items-center gap-1 rounded border border-line bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-surface"
              >
                <Plus size={10} /> Add row
              </button>
              <button
                type="button"
                disabled={rows.length <= 1}
                onClick={() => setRows(rows.slice(0, -1))}
                className="inline-flex items-center gap-1 rounded border border-line bg-white px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40"
              >
                <Trash2 size={10} /> Remove last
              </button>
            </div>
          )}
        </div>
      )}
      {rowLocked && canEditCells && (
        <p className="mb-1 text-[10px] text-muted">
          Row count is locked{p.rowsFromColumn ? ` (rows generated from ${String(p.rowsFromColumn)})` : ''}.
        </p>
      )}
      <div className="overflow-x-auto">
        <table
          className="w-full table-fixed border-collapse"
          style={{ fontSize: `${fontSize * 1.2}px`, color: p.color || '#14212b' }}
        >
          <colgroup>
            {view.columns.map((c) => (
              <col key={c.id} style={{ width: `${c.width}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {view.columns.map((c, ci) => {
                if (headerMerged.has(ci)) return null;
                const merge = headerMerges.find((m) => m.col === ci);
                const columnDef = findColumnDef({ id: c.id, key: c.key });
                const columnMeta = {
                  ...(columnDef ?? {}),
                  id: columnDef?.id ?? c.id,
                  key: c.key,
                  label: columnDef?.label ?? c.label,
                  type: columnDef?.type ?? c.type,
                };
                const autoFilled =
                  !c.isRowNumber && isSignatureColumn(columnMeta, columnMeta.type);
                const boundRoleId = c.isRowNumber ? null : boundColumnRole(columnMeta);
                const roleLabel = boundRoleId ? roleDisplayLabel(roles, boundRoleId) : '';
                const roleSigned = boundRoleId ? isRoleSigned(boundRoleId) : false;
                const canSign = boundRoleId ? canSignRole(boundRoleId) : false;
                const signTitle = boundRoleId
                  ? roleSigned
                    ? `${roleLabel} has signed this section`
                    : canSign
                      ? `Sign as ${roleLabel}`
                      : signDisabledReason(boundRoleId)
                  : 'No sign-off role is mapped to this column';
                const fixedColumn = hasFixedDefault(columnDef) || isRowsFromColumnMatch(p, columnMeta);
                const seqNo = c.isRowNumber ? 0 : seqMap[c.id] ?? seqMap[c.key] ?? 0;
                const headerLabel = numberedSignatureLabel(seqNo, c.label);
                return (
                  <th
                    key={c.id}
                    colSpan={merge?.colSpan}
                    className="align-middle"
                    style={{
                      background: hs.bg || '#e8eef3',
                      color: hs.color || '#14212b',
                      fontWeight: hs.bold !== false ? 700 : 400,
                      fontSize: `${(hs.fontSize ?? 8.5) * 1.2}px`,
                      border: `${bw}px solid ${borderColor}`,
                      padding: pad,
                      textAlign: (c.align as CSSProperties['textAlign']) || 'left',
                    }}
                  >
                    <span className="block">
                      {headerLabel}
                      {columnDef?.required === true && !autoFilled && !fixedColumn ? (
                        <span className="text-rose-600"> *</span>
                      ) : null}
                    </span>
                    {autoFilled && (
                      <button
                        type="button"
                        disabled={!boundRoleId || roleSigned || !canSign}
                        title={signTitle}
                        onClick={() => {
                          if (boundRoleId && !roleSigned && canSign) onSignRole(boundRoleId);
                        }}
                        className={`mt-1 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9.5px] font-semibold ${
                          roleSigned
                            ? 'cursor-default border-emerald-300 bg-emerald-50 text-emerald-700'
                            : 'border-accent-600 bg-white text-accent-700 hover:bg-accent-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-white disabled:text-slate-400 disabled:hover:bg-white'
                        }`}
                      >
                        <UserCheck size={10} /> {roleSigned ? 'Signed' : 'Sign'}
                      </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => {
              const covered = new Set<number>();
              for (const m of merges) {
                if (m.row !== ri) continue;
                for (let c = m.col + 1; c < m.col + m.colSpan; c += 1) covered.add(c);
              }
              return (
                <tr key={ri}>
                  {view.columns.map((c, ci) => {
                    if (covered.has(ci)) return null;
                    const merge = merges.find((m) => m.row === ri && m.col === ci);
                    const cellStyle: CSSProperties = {
                      border: `${bw}px solid ${borderColor}`,
                      padding: pad,
                      verticalAlign: 'middle',
                      wordBreak: 'break-word',
                      textAlign: (c.align as CSSProperties['textAlign']) || 'left',
                    };
                    if (c.isRowNumber) {
                      const number = ri + 1 + (Number(p.rowNumberStart) || 0);
                      return (
                        <td key={c.id} colSpan={merge?.colSpan} style={cellStyle} className="text-center text-[10.5px]">
                          {formatRowNumber(number, String(p.rowNumberFormat || 'plain'))}
                        </td>
                      );
                    }
                    const key = c.key;
                    const val = row?.[key];
                    const ctype = c.type;
                    const options: string[] = Array.isArray(c.options) ? c.options.map(String) : [];
                    const columnDef = findColumnDef({ id: c.id, key });
                    const columnMeta = {
                      ...(columnDef ?? {}),
                      id: columnDef?.id ?? c.id,
                      key,
                      label: columnDef?.label ?? c.label,
                      type: columnDef?.type ?? c.type,
                    };
                    const autoFilled = isSignatureColumn(columnMeta, columnMeta.type);
                    const generatedColumn = isRowsFromColumnMatch(p, columnMeta);
                    const fixedColumn = generatedColumn || hasFixedDefault(columnDef);
                    const isFilledSignature =
                      val && typeof val === 'object' && ('name' in val || 'signedAt' in val);

                    if (autoFilled || isFilledSignature) {
                      return (
                        <td key={c.id} colSpan={merge?.colSpan} style={{ ...cellStyle, padding: 4 }}>
                          {isFilledSignature ? (
                            <span
                              title={
                                (val as any).designation
                                  ? `${String((val as any).name)} - ${String((val as any).designation)}`
                                  : String((val as any).name ?? 'Signed')
                              }
                              className="block rounded bg-emerald-50/70 px-1.5 py-1 text-[10.5px] font-medium leading-4 text-emerald-900"
                            >
                              {String((val as any).name ?? '')}
                              {(val as any).signedAt ? (
                                <span className="block text-[9px] font-normal text-emerald-700">
                                  {formatDate(String((val as any).signedAt))}
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span
                              title="Sign once in the column header to fill the whole column"
                              className="block px-1.5 py-1 text-center text-[10px] text-muted"
                            >
                              —
                            </span>
                          )}
                        </td>
                      );
                    }
                    if (fixedColumn || !canEditCells) {
                      let lockedValue: unknown;
                      if (generatedColumn) {
                        lockedValue = templateView.rows[ri]?.[key] ?? val ?? '';
                      } else if (hasFixedDefault(columnDef)) {
                        lockedValue = columnDef?.defaultValue ?? '';
                      } else {
                        lockedValue = val ?? '';
                      }
                      return (
                        <td key={c.id} colSpan={merge?.colSpan} style={cellStyle}>
                          <span className="block min-h-[1.35rem] whitespace-pre-wrap text-[10.5px] text-slate-700">
                            {resolveBmrText(cellDisplayValue(lockedValue), ctx, sectionHint) || '—'}
                          </span>
                        </td>
                      );
                    }
                    return (
                      <td key={c.id} colSpan={merge?.colSpan} style={{ ...cellStyle, padding: 4 }}>
                        {ctype === 'checkbox' ? (
                          <input
                            type="checkbox"
                            disabled={!canEditCells}
                            checked={val === true || val === 'true' || val === 'Yes'}
                            onChange={(e) => setRowCell(ri, key, e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#0b4f6c]"
                          />
                        ) : ctype === 'select' || ctype === 'dropdown' ? (
                          <select
                            disabled={!canEditCells}
                            className={inputCls}
                            value={val ?? ''}
                            onChange={(e) => setRowCell(ri, key, e.target.value)}
                          >
                            <option value="">--</option>
                            {options.map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </select>
                        ) : ctype === 'textarea' ? (
                          <textarea
                            rows={2}
                            disabled={!canEditCells}
                            className={inputCls}
                            value={val ?? ''}
                            onChange={(e) => setRowCell(ri, key, e.target.value)}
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
                            min={
                              ctype === 'date' || ctype === 'time' || ctype === 'datetime'
                                ? dateTimeAttrs(ctype, dateBounds).min
                                : undefined
                            }
                            max={
                              ctype === 'date' || ctype === 'time' || ctype === 'datetime'
                                ? dateTimeAttrs(ctype, dateBounds).max
                                : undefined
                            }
                            disabled={!canEditCells}
                            className={inputCls}
                            value={val ?? ''}
                            onChange={(e) => setRowCell(ri, key, e.target.value)}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <div className="mt-1 text-[10px] italic text-slate-400">No rows available.</div>
      )}
    </div>
  );
}

function LayoutImage({
  el,
  ctx,
  data,
  editable,
  onUploadImage,
  uploadingElementId,
}: LayoutElementProps) {
  const p = el.props ?? {};
  const url = imageUrlOf(el, data);
  const uploaded = data[el.id] && typeof data[el.id] === 'object' ? (data[el.id] as Record<string, any>) : undefined;
  const isUploading = uploadingElementId === el.id;
  const requiredImage = p.required === true;
  const width = `${Math.min(100, Math.max(10, Number(p.width ?? 60)))}%`;
  const align = p.align === 'center' ? 'mx-auto' : p.align === 'right' ? 'ml-auto' : '';
  const caption = p.caption ? resolveBmrText(p.caption, ctx) : '';
  const description = p.description ? resolveBmrText(p.description, ctx) : '';

  return (
    <div style={{ width }} className={align}>
      <div
        className={`space-y-2 rounded-xl border bg-surface/40 p-2.5 ${
          requiredImage && !url ? 'border-rose-300' : 'border-line'
        }`}
      >
        {(p.label || p.alt || p.placeholder || requiredImage) && (
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
              {resolveBmrText(String(p.label || p.alt || p.placeholder || el.type), ctx)}
              {requiredImage ? <span className="text-rose-600"> *</span> : null}
            </p>
            <div className="flex flex-wrap items-center gap-1">
              {requiredImage && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    url ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  {url ? 'Required · added' : 'Required'}
                </span>
              )}
              {uploaded && (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  Uploaded
                </span>
              )}
            </div>
          </div>
        )}
        <div className="flex min-h-[110px] items-center justify-center overflow-hidden rounded-lg border border-dashed border-line bg-white p-2">
          {url ? (
            <img src={url} alt={String(p.label || caption || 'Section image')} className="max-h-64 w-full object-contain" />
          ) : (
            <div className="flex flex-col items-center gap-1 text-slate-400">
              <ImageIcon size={22} />
              <span className={`text-[11px] ${requiredImage ? 'font-medium text-rose-600' : 'text-muted'}`}>
                {requiredImage ? 'Required image not uploaded' : 'No image uploaded'}
              </span>
            </div>
          )}
        </div>
        {requiredImage && !url && (
          <p className="text-[10px] font-medium text-rose-600">
            This image is mandatory. Upload it before signing or completing this section.
          </p>
        )}
        {uploaded && (
          <p className="text-[10px] text-muted">
            {String(uploaded.originalName ?? 'Image')}
            {uploaded.uploadedByName ? ` | Uploaded by ${String(uploaded.uploadedByName)}` : ''}
            {uploaded.uploadedAt ? ` | ${formatDate(String(uploaded.uploadedAt))}` : ''}
          </p>
        )}
        {editable ? (
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-surface">
            {isUploading ? <Loader2 size={12} className="animate-spin" /> : <ImageUp size={12} />}
            {isUploading ? 'Uploading...' : uploaded ? 'Replace image' : 'Upload image'}
            <input
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              disabled={isUploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                onUploadImage(el, file);
              }}
            />
          </label>
        ) : null}
        {caption && <div className="text-center text-[10px] italic text-slate-600">{caption}</div>}
        {description && <div className="text-center text-[9.5px] text-slate-500">{description}</div>}
      </div>
    </div>
  );
}

function LayoutGallery({ el, ctx }: { el: SnapEl; ctx: Record<string, any> }) {
  const p = el.props ?? {};
  const cols = Math.max(1, Math.min(4, Number(p.columns ?? 2)));
  let items: Array<{ src?: string; caption?: string }> = Array.isArray(p.images) ? p.images : [];
  if (items.length === 0) {
    const att: Array<Record<string, any>> = Array.isArray(ctx.attachments?.list) ? ctx.attachments.list : [];
    items = att
      .filter((a) => String(a.mimeType ?? '').startsWith('image/'))
      .slice(0, Number(p.limit) || 8)
      .map((a) => ({ src: String(a.url || ''), caption: String(a.originalName ?? '') }));
  }
  if (items.length === 0) return null;
  return (
    <div>
      {p.caption && <div className="mb-1 text-[10px] italic text-slate-600">{resolveBmrText(p.caption, ctx)}</div>}
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {items.map((it, i) => (
          <div key={i}>
            {it.src ? (
              <img
                src={imageUrlOf({ id: `gallery_${i}`, type: 'image', props: { src: it.src } }, {})}
                alt={it.caption || `image ${i + 1}`}
                className="h-24 w-full rounded border border-slate-200 object-contain"
              />
            ) : (
              <div className="flex h-24 w-full flex-col items-center justify-center gap-1 rounded border border-dashed border-slate-300 bg-slate-50 text-[10px] text-slate-400">
                <ImageIcon size={18} />
                <span className="max-w-full truncate px-1">{it.caption || 'Image'}</span>
              </div>
            )}
            {it.caption && <div className="mt-0.5 truncate text-center text-[9px] italic text-slate-500">{it.caption}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function LayoutAttachment({ el, ctx }: { el: SnapEl; ctx: Record<string, any> }) {
  const p = el.props ?? {};
  const pdfOnly = el.type === 'pdfAttachment' || p.filter === 'pdf';
  const filter: string = pdfOnly ? 'pdf' : String(p.filter ?? 'all');
  const all: Array<Record<string, any>> = Array.isArray(ctx.attachments?.list) ? ctx.attachments.list : [];
  const list = all
    .filter((a) => {
      const mime = String(a.mimeType ?? '');
      if (filter === 'pdf') return mime === 'application/pdf';
      if (filter === 'images') return mime.startsWith('image/');
      return true;
    })
    .slice(0, Number(p.limit) || 20);
  const title = resolveBmrText(p.title || (pdfOnly ? 'Attached PDF Documents' : 'Attachments'), ctx);
  return (
    <div className="overflow-hidden rounded border border-slate-300">
      <div className="bg-[#eef2f5] px-2 py-1 text-[10.5px] font-bold text-[#0b4f6c]">{title}</div>
      {list.length === 0 ? (
        <div className="px-2 py-2 text-[10px] italic text-slate-400">{p.emptyText || 'No attachments recorded.'}</div>
      ) : (
        <ol className="divide-y divide-slate-100">
          {list.map((a, i) => (
            <li key={a.id ?? i} className="px-2 py-1 text-[10px]">
              <div className="font-medium text-slate-700">
                {i + 1}. {a.originalName ?? a.name ?? 'Attachment'}
              </div>
              <div className="text-[8.5px] italic text-slate-500">
                {[a.mimeType, a.stageSlug, a.createdAt].filter(Boolean).join('  |  ')}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function LayoutCode({ el, ctx }: { el: SnapEl; ctx: Record<string, any> }) {
  const p = el.props ?? {};
  const isQr = el.type === 'qrCode';
  const binding = typeof p.binding === 'string' ? p.binding.trim() : '';
  const raw = binding ? getPathSafe(ctx, binding) : undefined;
  const value = resolveBmrText(
    String(p.value || (raw === undefined || raw === null ? '' : String(raw)) || p.fallbackValue || ''),
    ctx,
  );
  const boxSize = isQr ? Math.max(56, (Number(p.size) || 24) * 3) : 0;
  const align = p.align === 'center' ? 'mx-auto' : p.align === 'right' ? 'ml-auto' : '';
  return (
    <div className={align} style={{ width: isQr ? boxSize : `${Math.min(100, Number(p.width ?? 52))}%` }}>
      <div
        className="flex flex-col items-center justify-center gap-1 rounded border border-slate-300 bg-slate-50 text-slate-500"
        style={{ height: isQr ? boxSize : 56, width: isQr ? boxSize : '100%' }}
      >
        {isQr ? <QrIcon size={boxSize * 0.42} /> : <BarcodeIcon size={34} />}
        <span className="max-w-full truncate px-1 text-[9px]">{value || (isQr ? 'QR Code' : 'Barcode')}</span>
      </div>
      {p.caption && <div className="mt-0.5 text-center text-[9px] text-slate-500">{resolveBmrText(p.caption, ctx)}</div>}
    </div>
  );
}

function getPathSafe(source: unknown, path: string): unknown {
  let cur: any = source;
  for (const part of path.split('.')) {
    if (cur === undefined || cur === null) return undefined;
    cur = cur[part];
  }
  return cur;
}

function LayoutSignature({
  el,
  ctx,
  sectionHint,
  data,
  roles,
  signatureBindings,
  canSignRole,
  signDisabledReason,
  onSignRole,
}: LayoutElementProps) {
  const p = el.props ?? {};
  const compact = el.type === 'designation' || el.type === 'approvalDate';
  const resolvedSig = resolveSignature(el, ctx);
  const manual = data[el.id];
  let sig = resolvedSig;
  if ((!sig.hasValue || !sig.name) && manual && typeof manual === 'object') {
    const v = manual as Record<string, any>;
    const name = String(v.name ?? '');
    const signedAtRaw = v.signedAt;
    const signedAt = signedAtRaw ? formatDateValue(signedAtRaw, 'datetime') : '';
    sig = {
      label: resolvedSig.label,
      name,
      designation: String(v.designation ?? ''),
      employeeId: String(v.employeeId ?? ''),
      signedAt,
      method: String(v.method ?? ''),
      statement: String(v.statement ?? ''),
      hasValue: Boolean(name || signedAt),
    };
  }
  const roleId = signatureBindings.elementRoles[String(el.id ?? '')] ?? null;
  const baseLabel =
    String(resolveBmrText(p.label ?? '', ctx, sectionHint, fieldSopSelections(p, 'label'))).trim() ||
    sig.label ||
    SIG_DEFAULT_LABELS[el.type] ||
    'Signature';
  const label = compact
    ? baseLabel
    : numberedSignatureLabel(signatureBindings.sequence.elements[el.id], baseLabel);
  const width = `${Math.min(100, Math.max(15, Number(p.width ?? 100)))}%`;

  if (compact) {
    const value = el.type === 'designation' ? sig.designation || sig.name : sig.signedAt;
    return (
      <div style={{ width }} className="text-[10.5px]">
        {value ? (
          <span className="text-slate-800">{value}</span>
        ) : (
          <span className="block border-b border-slate-400 pb-0.5 italic text-slate-400">({label})</span>
        )}
      </div>
    );
  }

  const pendingRole = roleId ? roleDisplayLabel(roles, roleId) : '';
  const canSign = roleId ? canSignRole(roleId) : false;
  const signTitle = roleId
    ? canSign
      ? `Sign as ${pendingRole}`
      : signDisabledReason(roleId)
    : 'No sign-off role is mapped to this signature block';
  return (
    <div
      style={{
        width,
        background: p.bg || undefined,
        border: `${p.borderWidth ?? 0.8}px solid ${p.borderColor || '#9fb0bd'}`,
      }}
      className="overflow-hidden rounded-[2px] text-[10.5px]"
    >
      <div
        className="px-2 py-1 text-[9.5px] font-bold uppercase tracking-wide"
        style={{ background: p.headerBg || '#eef2f5', color: p.headerColor || '#0b4f6c' }}
      >
        {label}
      </div>
      <div className="px-2 py-1.5">
        {sig.hasValue ? (
          <>
            <div className="font-bold text-slate-800">{sig.name || 'Signed'}</div>
            {(sig.designation || sig.employeeId) && (
              <div className="text-[9.5px] text-slate-600">
                {[sig.designation, sig.employeeId ? `(${sig.employeeId})` : ''].filter(Boolean).join(' ')}
              </div>
            )}
            <div className="text-[9px] text-slate-500">
              {[
                sig.signedAt,
                el.type === 'digitalSignature' && sig.method ? `e-Signature (${sig.method})` : '',
              ]
                .filter(Boolean)
                .join('  |  ')}
            </div>
            {el.type === 'digitalSignature' && sig.statement && (
              <div className="mt-1 text-[9px] italic text-slate-500">“{sig.statement}”</div>
            )}
            {el.type !== 'digitalSignature' && p.showStatement === true && sig.statement && (
              <div className="mt-1 text-[9px] italic text-slate-500">{sig.statement}</div>
            )}
          </>
        ) : (
          <>
            <div className="mt-3 flex items-end gap-3">
              <div className="flex-1 border-b border-slate-400 pb-0.5 text-[8px] text-slate-500">Signature</div>
              <div className="w-16 border-b border-slate-400 pb-0.5 text-[8px] text-slate-500">Date</div>
            </div>
            {pendingRole && (
              <div className="mt-1 text-[8.5px] italic text-slate-400">Pending sign-off: {pendingRole}</div>
            )}
            <button
              type="button"
              disabled={!roleId || !canSign}
              title={signTitle}
              onClick={() => {
                if (roleId && canSign) onSignRole(roleId);
              }}
              className="mt-1.5 inline-flex items-center gap-1 rounded border border-accent-600 bg-white px-2 py-1 text-[9.5px] font-semibold text-accent-700 hover:bg-accent-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400 disabled:hover:bg-white"
            >
              <UserCheck size={10} /> Sign{pendingRole ? ` as ${pendingRole}` : ''}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

