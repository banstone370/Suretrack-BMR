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

function elementLabelText(el: SnapEl): string {
  return String(el?.props?.label ?? el?.props?.roleLabel ?? el?.props?.title ?? '');
}

function columnLabelText(col: { key?: string; label?: string }): string {
  return `${String(col?.key ?? '')} ${String(col?.label ?? '')}`;
}

function elementRoleCandidates(el: SnapEl, roles: SignRole[]): SignRole[] {
  const norm = normalizeRoleText(elementLabelText(el));
  if (!norm) return [];
  const exact = roles.filter((r) => normalizeRoleText(r.label) === norm);
  if (exact.length > 0) return exact;
  return roles.filter((r) => normalizeRoleText(r.id.replace(/^ROLE_/, '')) === norm);
}

function columnRoleCandidates(
  col: { key?: string; label?: string; id?: string },
  roles: SignRole[],
): SignRole[] {
  const hay = normalizeRoleText(columnLabelText(col));
  if (!hay) return [];
  return roles.filter((role) => {
    const label = normalizeRoleText(role.label);
    const idText = normalizeRoleText(role.id.replace(/^ROLE_/, ''));
    return Boolean((label && hay.includes(label)) || (idText && hay.includes(idText)));
  });
}

function legacyElementRole(el: SnapEl, roles: SignRole[]): string | null {
  const label = elementLabelText(el);
  if (roles.some((r) => r.id === 'CHECKED_BY') && /check|verif|\bqa\b|quality|approv|authoriz/i.test(label)) {
    return roles.find((r) => r.id === 'CHECKED_BY')!.id;
  }
  if (roles.some((r) => r.id === 'DONE_BY') && /done/i.test(label)) {
    return roles.find((r) => r.id === 'DONE_BY')!.id;
  }
  return null;
}

function legacyColumnRole(
  col: { key?: string; label?: string },
  roles: SignRole[],
): string | null {
  const raw = columnLabelText(col).toLowerCase();
  if (roles.some((r) => r.id === 'CHECKED_BY') && /(^|[\s_])checked?[\s_]+by([\s_]|$)/.test(raw)) {
    return roles.find((r) => r.id === 'CHECKED_BY')!.id;
  }
  if (roles.some((r) => r.id === 'DONE_BY') && /(^|[\s_])done[\s_]+by([\s_]|$)/.test(raw)) {
    return roles.find((r) => r.id === 'DONE_BY')!.id;
  }
  return null;
}

/**
 * Pick the sign-off role for one signature occurrence. Matches the server
 * helper: stale explicit IDs yield to label matches, and earlier occurrences
 * claim matching roles in workflow order so duplicate labels resolve in turn.
 */
function chooseRole(
  explicitRaw: unknown,
  candidates: SignRole[],
  roles: SignRole[],
  used: Set<string>,
  legacy: () => string | null,
): string | null {
  const explicitId = String(explicitRaw ?? '').trim().toUpperCase();
  const explicitRole = explicitId
    ? roles.find((r) => r.id.toUpperCase() === explicitId)
    : undefined;
  if (explicitRole) {
    const explicitMatchesLabel = candidates.some((r) => r.id === explicitRole.id);
    if (explicitMatchesLabel || candidates.length === 0) return explicitRole.id;
  }
  if (candidates.length > 0) {
    const unused = candidates.find((r) => !used.has(r.id));
    return (unused ?? candidates[0]).id;
  }
  if (explicitRole) return explicitRole.id;
  return legacy();
}

/** Resolve which configured sign-off role a signature element belongs to. */
export function signatureRoleOf(el: SnapEl, roles: SignRole[]): string | null {
  return chooseRole(
    el?.props?.signatureRole,
    elementRoleCandidates(el, roles),
    roles,
    new Set(),
    () => legacyElementRole(el, roles),
  );
}

export function roleLabelOf(roles: SignRole[], roleId: string): string {
  return roles.find((r) => r.id === roleId)?.label || defaultSignRoleLabel(roleId);
}

/** Role label for UI display, disambiguated with the role id when labels are duplicated. */
export function roleDisplayLabel(roles: SignRole[], roleId: string): string {
  const label = roleLabelOf(roles, roleId);
  const norm = label.trim().toLowerCase();
  const duplicates = roles.filter(
    (r) => (r.label || defaultSignRoleLabel(r.id)).trim().toLowerCase() === norm,
  );
  return duplicates.length > 1 ? `${label} (${roleId})` : label;
}

/** Resolve the ordered sign-off roles configured on a template section. */
export function rolesForSection(section:
  | {
      signRoles?: SignRole[];
      signatureMode?: string;
      doneByUserId?: string;
      checkedByUserId?: string;
    }
  | null
  | undefined): SignRole[] {
  if (!section) return [];
  if (Array.isArray(section.signRoles) && section.signRoles.length > 0) return section.signRoles;
  const mode = section.signatureMode ?? 'BOTH';
  if (mode === 'DONE_BY') return [{ id: 'DONE_BY', label: 'Done By', userId: section.doneByUserId ?? '' }];
  if (mode === 'CHECKED_BY') return [{ id: 'CHECKED_BY', label: 'Checked By', userId: section.checkedByUserId ?? '' }];
  return [
    { id: 'DONE_BY', label: 'Done By', userId: section.doneByUserId ?? '' },
    { id: 'CHECKED_BY', label: 'Checked By', userId: section.checkedByUserId ?? '' },
  ];
}

/** Signature element types that participate in sequential numbering. */
export const NUMBERED_SIGNATURE_TYPES = SIGNATURE_TYPES;

/** A signature table column is auto-filled by role sign-off instead of manual entry. */
export function isSignatureTableColumn(
  col: { id?: string; key?: string; label?: string; type?: string; signatureRole?: string },
  roles: SignRole[],
): boolean {
  const type = String(col?.type ?? '').trim();
  if (type === 'signature' || SIGNATURE_TYPES.has(type)) return true;
  return columnRoleId(col, roles) !== null;
}

/** Match a table column to a configured role id. */
export function columnRoleId(
  col: { id?: string; key?: string; label?: string; signatureRole?: string },
  roles: SignRole[],
): string | null {
  return chooseRole(
    col?.signatureRole,
    columnRoleCandidates(col, roles),
    roles,
    new Set(),
    () => legacyColumnRole(col, roles),
  );
}

export interface SignatureSequence {
  /** Signature element id -> sequential occurrence number (1-based). */
  elements: Record<string, number>;
  /** Table element id -> (column id/key -> sequential occurrence number). */
  columns: Record<string, Record<string, number>>;
  count: number;
}

export interface SectionSignatureBindings {
  sequence: SignatureSequence;
  /** Signature element id -> resolved sign-off role id. */
  elementRoles: Record<string, string>;
  /** Table element id -> (column id/key -> resolved sign-off role id). */
  columnRoles: Record<string, Record<string, string>>;
}

/**
 * Walk a section's elements in visual layout order, numbering every signature
 * occurrence and resolving the sign-off role for each one. Mirrors
 * server/src/services/bmrSignRoles.ts resolveSectionSignatureBindings.
 */
export function resolveSectionSignatureBindings(
  elements: SnapEl[] | undefined,
  roles: SignRole[],
): SectionSignatureBindings {
  const sequence: SignatureSequence = { elements: {}, columns: {}, count: 0 };
  const elementRoles: Record<string, string> = {};
  const columnRoles: Record<string, Record<string, string>> = {};
  const used = new Set<string>();
  const visit = (list: SnapEl[] | undefined) => {
    for (const el of list ?? []) {
      if (!el || typeof el !== 'object') continue;
      const type = String(el.type ?? '');
      if (type === 'columns') {
        for (const col of el.columns ?? []) visit(col?.elements);
        continue;
      }
      if (type === 'container') {
        visit(el.elements);
        continue;
      }
      if (type === 'table') {
        const tableId = String(el.id ?? '');
        const cols: Array<Record<string, any>> = Array.isArray(el.props?.columns)
          ? (el.props!.columns as Array<Record<string, any>>)
          : [];
        for (const col of cols) {
          const colType = String(col?.type ?? '').trim();
          const typedSignature = colType === 'signature' || NUMBERED_SIGNATURE_TYPES.has(colType);
          const roleId = chooseRole(
            col?.signatureRole,
            columnRoleCandidates(col, roles),
            roles,
            used,
            () => legacyColumnRole(col, roles),
          );
          if (!typedSignature && !roleId) continue;
          sequence.count += 1;
          if (!sequence.columns[tableId]) sequence.columns[tableId] = {};
          if (!columnRoles[tableId]) columnRoles[tableId] = {};
          if (col.id !== undefined && col.id !== null) {
            sequence.columns[tableId][String(col.id)] = sequence.count;
            if (roleId) columnRoles[tableId][String(col.id)] = roleId;
          }
          if (col.key !== undefined && col.key !== null) {
            sequence.columns[tableId][String(col.key)] = sequence.count;
            if (roleId) columnRoles[tableId][String(col.key)] = roleId;
          }
          if (roleId) used.add(roleId);
        }
        continue;
      }
      if (NUMBERED_SIGNATURE_TYPES.has(type)) {
        sequence.count += 1;
        const elId = String(el.id ?? '');
        sequence.elements[elId] = sequence.count;
        const roleId = chooseRole(
          el?.props?.signatureRole,
          elementRoleCandidates(el, roles),
          roles,
          used,
          () => legacyElementRole(el, roles),
        );
        if (roleId) {
          elementRoles[elId] = roleId;
          used.add(roleId);
        }
      }
    }
  };
  visit(elements);
  return { sequence, elementRoles, columnRoles };
}

export function buildSignatureSequence(
  elements: SnapEl[] | undefined,
  roles: SignRole[],
): SignatureSequence {
  return resolveSectionSignatureBindings(elements, roles).sequence;
}

export function numberedSignatureLabel(sequenceNo: number | undefined, label: string): string {
  return sequenceNo && sequenceNo > 0 ? `${sequenceNo}) ${label}` : label;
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
  headerMerges: Array<{ col: number; colSpan: number }>;
  merges: Array<{ row: number; col: number; colSpan: number }>;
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
  return {
    columns,
    rows,
    dataColumns,
    headerMerges: resolved.headerMerges,
    merges: resolved.merges,
  };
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
