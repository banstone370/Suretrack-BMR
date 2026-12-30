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

export interface SignRole {
  id: string;
  label: string;
  userId?: string;
}

export const BUILTIN_SIGN_ROLE_LABELS: Record<string, string> = {
  DONE_BY: 'Done By',
  CHECKED_BY: 'Checked By',
};

export function defaultSignRoleLabel(id: string): string {
  if (BUILTIN_SIGN_ROLE_LABELS[id]) return BUILTIN_SIGN_ROLE_LABELS[id];
  return (
    id
      .replace(/^ROLE_/, '')
      .split('_')
      .filter(Boolean)
      .map((p) => p.charAt(0) + p.slice(1).toLowerCase())
      .join(' ') || 'Sign-Off'
  );
}

export function sanitizeSignRoleId(value: string): string {
  const raw = String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  if (!raw) return '';
  return /^[0-9]/.test(raw) ? `ROLE_${raw}` : raw;
}

export function normalizeRoleText(value: string): string {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Resolve which configured sign-off role a signature element belongs to. */
export function signatureRoleOf(el: SnapEl, roles: SignRole[]): string | null {
  const explicit = String(el?.props?.signatureRole ?? '').trim().toUpperCase();
  const label = String(el?.props?.label ?? el?.props?.roleLabel ?? el?.props?.title ?? '');
  const norm = normalizeRoleText(label);
  // An explicitly configured custom sign-off role whose label matches the
  // element takes precedence over the legacy built-in signatureRole mapping.
  if (norm) {
    const customMatch = roles.find(
      (r) => r.id !== 'DONE_BY' && r.id !== 'CHECKED_BY' && normalizeRoleText(r.label) === norm,
    );
    if (customMatch) return customMatch.id;
  }
  if (explicit && roles.some((r) => r.id === explicit)) return explicit;
  if (!norm) return null;
  const exact = roles.find((r) => normalizeRoleText(r.label) === norm);
  if (exact) return exact.id;
  const idMatch = roles.find((r) => normalizeRoleText(r.id.replace(/^ROLE_/, '')) === norm);
  if (idMatch) return idMatch.id;
  // Legacy fallback for templates saved before roles were configurable.
  if (roles.some((r) => r.id === 'CHECKED_BY') && /check|verif|\bqa\b|quality|approv|authoriz/i.test(label)) {
    return 'CHECKED_BY';
  }
  if (roles.some((r) => r.id === 'DONE_BY') && /done/i.test(label)) return 'DONE_BY';
  return null;
}

export function roleLabelOf(roles: SignRole[], roleId: string): string {
  return roles.find((r) => r.id === roleId)?.label || defaultSignRoleLabel(roleId);
}

/** A signature table column is auto-filled by role sign-off instead of manual entry. */
export function isSignatureTableColumn(
  col: { key?: string; label?: string; type?: string },
  roles: SignRole[],
): boolean {
  const type = String(col?.type ?? '').trim();
  if (type === 'signature' || SIGNATURE_TYPES.has(type)) return true;
  return columnRoleId(col, roles) !== null;
}

/** Match a table column key/label to a configured role id. */
export function columnRoleId(col: { key?: string; label?: string }, roles: SignRole[]): string | null {
  const text = `${String(col?.key ?? '')} ${String(col?.label ?? '')}`;
  const hay = normalizeRoleText(text);
  for (const role of roles) {
    const label = normalizeRoleText(role.label);
    const idText = normalizeRoleText(role.id.replace(/^ROLE_/, ''));
    if (label && hay.includes(label)) return role.id;
    if (idText && hay.includes(idText)) return role.id;
  }
  const raw = text.toLowerCase();
  if (roles.some((r) => r.id === 'CHECKED_BY') && /(^|[\s_])checked?[\s_]+by([\s_]|$)/.test(raw)) {
    return 'CHECKED_BY';
  }
  if (roles.some((r) => r.id === 'DONE_BY') && /(^|[\s_])done[\s_]+by([\s_]|$)/.test(raw)) {
    return 'DONE_BY';
  }
  return null;
}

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

/** Template prefilled/default value: fixed and read-only while filling a batch. */
export function hasFixedDefault(obj: Record<string, any> | undefined): boolean {
  const value = obj?.defaultValue;
  return value !== undefined && value !== null && String(value) !== '';
}

/** True when a table column is the source used by "Add rows from column". */
export function isRowsFromColumnMatch(
  tableProps: Record<string, any> | undefined,
  col: { id?: string; key?: string; label?: string },
): boolean {
  const source = String(tableProps?.rowsFromColumn ?? '').trim();
  if (!source) return false;
  return (
    source === String(col?.key ?? '') ||
    source === String(col?.id ?? '') ||
    source === String(col?.label ?? '')
  );
}

/** Template-assigned signer role (`signRoles[].userId`) is locked in batch filling. */
export function isTemplateAssignedRole(role: { userId?: string } | undefined): boolean {
  return Boolean(String(role?.userId ?? '').trim());
}

export const STATIC_SECTION_TEXT_TYPES = new Set([
  'heading',
  'subheading',
  'paragraph',
  'richText',
  'instructions',
  'notes',
  'bulletList',
  'numberedList',
]);

export function isSectionInstructionElement(el: SnapEl): boolean {
  return STATIC_SECTION_TEXT_TYPES.has(el.type);
}

export function isManualTable(el: SnapEl): boolean {
  if (el.type !== 'table') return false;
  const src = String(el.props?.dataSource ?? 'manual').trim();
  return !src || src === 'manual';
}

export function isEditableImage(el: SnapEl): boolean {
  return IMAGE_TYPES.has(el.type);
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
export function resolveTableView(
  el: SnapEl,
  stored: unknown,
  ctx: Record<string, any> = {},
): TableView {
  const resolved = resolveTable(el, ctx);
  const columns = resolved.columns;
  const dataColumns = columns.filter((c) => !c.isRowNumber);
  const generated = resolved.rows.map((r) => {
    const obj: Record<string, any> = {};
    columns.forEach((c, i) => {
      if (c.isRowNumber) return;
      const cell = r.cells[i];
      if (!cell) return;
      const rawValue = cell.raw;
      // Generated values containing placeholders display their resolved text;
      // other values keep their original scalar type for inputs/checkboxes.
      const rawText = rawValue !== undefined && rawValue !== null ? String(rawValue) : cell.text;
      obj[c.key] =
        rawValue !== undefined && rawValue !== null && !/\{[^}]+\}/.test(rawText)
          ? rawValue
          : cell.text;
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
