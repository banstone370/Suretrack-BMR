import { API_ORIGIN } from '../../lib/api';
import { resolveTable, type ResolvedColumn } from '../bmr-templates/resolve';

export interface SnapEl {
  id: string;
  type: string;
  props?: Record<string, any>;
  columns?: Array<{ id: string; elements: SnapEl[] }>;
  elements?: SnapEl[];
  hidden?: boolean;
}

export const FIELD_TYPES = new Set([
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

export const SIGNATURE_TYPES = new Set([
  'signature',
  'authorizedSignature',
  'preparedBy',
  'checkedBy',
  'verifiedBy',
  'approvedBy',
  'digitalSignature',
]);

export const IMAGE_TYPES = new Set(['image', 'imageCaption', 'productLabel']);

export const LOCKED_STATUSES = new Set([
  'RELEASED',
  'DISPATCHED',
  'CANCELLED',
  'ARCHIVED',
  'REJECTED',
]);

export type SignatureRole = 'DONE_BY' | 'CHECKED_BY';

export function walkElements(elements: SnapEl[] | undefined, out: SnapEl[]) {
  for (const el of elements ?? []) {
    if (!el || typeof el !== 'object') continue;
    out.push(el);
    if (el.type === 'columns') {
      for (const c of el.columns ?? []) walkElements(c.elements, out);
    } else if (el.type === 'container') {
      walkElements(el.elements, out);
    }
  }
}

export function sectionElements(
  doc: { sections?: Array<{ id: string; title?: string; elements?: SnapEl[] }> } | undefined,
  sectionId?: string,
): SnapEl[] {
  const out: SnapEl[] = [];
  for (const s of doc?.sections ?? []) {
    if (sectionId && s.id !== sectionId) continue;
    walkElements(s.elements, out);
  }
  return out;
}

export function isManualField(el: SnapEl): boolean {
  if (!FIELD_TYPES.has(el.type)) return false;
  if (el.type === 'calculated') return false;
  return !String(el.props?.binding ?? '').trim();
}

export function isManualTable(el: SnapEl): boolean {
  if (el.type !== 'table') return false;
  const src = String(el.props?.dataSource ?? 'manual').trim();
  return !src || src === 'manual';
}

export function isEditableImage(el: SnapEl): boolean {
  return IMAGE_TYPES.has(el.type);
}

export function signatureRoleOf(el: SnapEl): SignatureRole {
  const explicit = String(el?.props?.signatureRole ?? '').toUpperCase();
  if (explicit === 'DONE_BY' || explicit === 'CHECKED_BY') return explicit as SignatureRole;
  const label = String(el?.props?.label ?? el?.props?.roleLabel ?? el?.props?.title ?? '');
  if (/check|verif|\bqa\b|quality|approv|authoriz/i.test(label)) return 'CHECKED_BY';
  return 'DONE_BY';
}

export function roleLabel(role: SignatureRole): string {
  return role === 'DONE_BY' ? 'Done By' : 'Checked By';
}

export function formatRowNumber(value: number, format?: string): string {
  if (format === 'paddedDot') return `${String(value).padStart(2, '0')}.`;
  if (format === 'padded') return String(value).padStart(2, '0');
  return String(value);
}

export interface TableView {
  columns: ResolvedColumn[];
  /** Data rows keyed by column key (never includes the automatic row-number column). */
  rows: Array<Record<string, any>>;
  /** Columns excluding automatic row number, in display order. */
  dataColumns: ResolvedColumn[];
}

/**
 * Resolve table columns (including automatic row-number column) and rows.
 * Stored batch rows win; otherwise rows generated from the selected column /
 * defaults / blank row count are used, matching the PDF resolver.
 */
export function resolveTableView(el: SnapEl, stored: unknown): TableView {
  const resolved = resolveTable(el, {});
  const columns = resolved.columns;
  const dataColumns = columns.filter((c) => !c.isRowNumber);
  const generated = resolved.rows.map((r) => {
    const obj: Record<string, any> = {};
    columns.forEach((c, i) => {
      if (c.isRowNumber) return;
      const cell = r.cells[i];
      if (!cell) return;
      const rawValue = cell.raw;
      obj[c.key] = rawValue !== undefined && rawValue !== null ? rawValue : cell.text;
    });
    return obj;
  });
  const rows =
    Array.isArray(stored) && stored.length > 0
      ? (stored as Array<Record<string, any>>).map((row) => ({ ...(row ?? {}) }))
      : generated;
  return { columns, rows, dataColumns };
}

export function blankTableRow(dataColumns: ResolvedColumn[]): Record<string, any> {
  const row: Record<string, any> = {};
  for (const c of dataColumns) row[c.key] = '';
  return row;
}

export function imageUrlOf(el: SnapEl, data: Record<string, any>): string {
  const uploaded = data?.[el.id];
  let raw = '';
  if (typeof uploaded === 'string') raw = uploaded;
  else if (uploaded && typeof uploaded === 'object') raw = String(uploaded.url ?? uploaded.src ?? '');
  if (!raw) raw = String(el.props?.src ?? '');
  if (!raw) return '';
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw;
  return `${API_ORIGIN}${raw.startsWith('/') ? '' : '/'}${raw}`;
}

export function cleanBmrData(data: Record<string, any>): Record<string, any> {
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === '' || v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      const rows = v.filter(
        (r) =>
          r &&
          typeof r === 'object' &&
          Object.values(r).some((x) => x !== '' && x !== undefined && x !== null && x !== false),
      );
      if (rows.length > 0) cleaned[k] = rows;
    } else if (typeof v === 'object') {
      if (Object.values(v).some((x) => x !== '' && x !== undefined && x !== null)) cleaned[k] = v;
    } else {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

export function errMessage(e: unknown, fallback: string): string {
  return (
    (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback
  );
}
