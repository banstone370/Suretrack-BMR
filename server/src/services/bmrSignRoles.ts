/**
 * Sign-off role helpers shared by template normalization, batch stage records,
 * propagation and the stage controller.
 *
 * Legacy templates only stored `signatureMode` plus `doneByUserId` /
 * `checkedByUserId`. Newer templates store an ordered `signRoles` list so an
 * administrator can configure arbitrary roles (Verified By, Issued By, ...).
 * Legacy fields stay mirrored for built-in roles so existing batches keep
 * working unchanged.
 */

export type LegacySignatureMode = 'DONE_BY' | 'CHECKED_BY' | 'BOTH';

export interface SignRoleDef {
  id: string;
  label: string;
  userId?: string;
}

export const BUILTIN_SIGN_ROLE_LABELS: Record<string, string> = {
  DONE_BY: 'Done By',
  CHECKED_BY: 'Checked By',
};

export function normalizeLegacySignatureMode(value: unknown): LegacySignatureMode {
  return value === 'DONE_BY' || value === 'CHECKED_BY' || value === 'BOTH' ? value : 'BOTH';
}

export function sanitizeSignRoleId(value: unknown): string {
  const raw = String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  if (!raw) return '';
  return /^[0-9]/.test(raw) ? `ROLE_${raw}` : raw;
}

function titleCaseRole(id: string): string {
  return id
    .replace(/^ROLE_/, '')
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0) + part.slice(1).toLowerCase())
    .join(' ') || 'Sign-Off';
}

export function defaultSignRoleLabel(id: string): string {
  return BUILTIN_SIGN_ROLE_LABELS[id] ?? titleCaseRole(id);
}

export function normalizeSignRoles(src: {
  signRoles?: unknown;
  signatureMode?: unknown;
  doneByUserId?: unknown;
  checkedByUserId?: unknown;
}): SignRoleDef[] {
  const legacyMode = normalizeLegacySignatureMode(src.signatureMode);
  const legacyDoneBy = String(src.doneByUserId ?? '').trim();
  const legacyCheckedBy = String(src.checkedByUserId ?? '').trim();
  const legacyFallback = (id: string): string =>
    id === 'DONE_BY' ? legacyDoneBy : id === 'CHECKED_BY' ? legacyCheckedBy : '';

  if (Array.isArray(src.signRoles) && src.signRoles.length > 0) {
    const seen = new Set<string>();
    const out: SignRoleDef[] = [];
    for (const raw of src.signRoles) {
      if (out.length >= 12) break;
      const item = (raw && typeof raw === 'object' ? raw : { id: raw }) as Record<string, unknown>;
      const id = sanitizeSignRoleId(item.id ?? item.role ?? item.key);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const hasExplicitUser =
        Object.prototype.hasOwnProperty.call(item, 'userId') ||
        Object.prototype.hasOwnProperty.call(item, 'assignedUserId');
      const rawUser = item.userId ?? item.assignedUserId;
      const label =
        String(item.label ?? item.title ?? '').trim().slice(0, 80) || defaultSignRoleLabel(id);
      out.push({
        id,
        label,
        userId: hasExplicitUser ? String(rawUser ?? '').trim().slice(0, 80) : legacyFallback(id),
      });
    }
    if (out.length > 0) return out;
  }

  if (legacyMode === 'DONE_BY') return [{ id: 'DONE_BY', label: 'Done By', userId: legacyDoneBy }];
  if (legacyMode === 'CHECKED_BY') {
    return [{ id: 'CHECKED_BY', label: 'Checked By', userId: legacyCheckedBy }];
  }
  return [
    { id: 'DONE_BY', label: 'Done By', userId: legacyDoneBy },
    { id: 'CHECKED_BY', label: 'Checked By', userId: legacyCheckedBy },
  ];
}

export function legacySignatureModeFromRoles(roles: SignRoleDef[]): LegacySignatureMode {
  if (roles.length === 1 && roles[0].id === 'DONE_BY') return 'DONE_BY';
  if (roles.length === 1 && roles[0].id === 'CHECKED_BY') return 'CHECKED_BY';
  return 'BOTH';
}

export function legacyAssigneesFromRoles(roles: SignRoleDef[]): {
  doneByUserId: string;
  checkedByUserId: string;
} {
  return {
    doneByUserId: roles.find((r) => r.id === 'DONE_BY')?.userId ?? '',
    checkedByUserId: roles.find((r) => r.id === 'CHECKED_BY')?.userId ?? '',
  };
}

/** Signature element types that participate in sequential numbering. */
export const NUMBERED_SIGNATURE_TYPES = new Set<string>([
  'signature',
  'authorizedSignature',
  'preparedBy',
  'checkedBy',
  'verifiedBy',
  'approvedBy',
  'digitalSignature',
]);

export function normalizeRoleText(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function elementLabelText(el: any): string {
  return String(el?.props?.label ?? el?.props?.roleLabel ?? el?.props?.title ?? '');
}

function columnLabelText(col: any): string {
  return `${String(col?.key ?? '')} ${String(col?.label ?? '')}`;
}

function elementRoleCandidates(el: any, roles: SignRoleDef[]): SignRoleDef[] {
  const norm = normalizeRoleText(elementLabelText(el));
  if (!norm) return [];
  const exact = roles.filter((r) => normalizeRoleText(r.label) === norm);
  if (exact.length > 0) return exact;
  return roles.filter((r) => normalizeRoleText(r.id.replace(/^ROLE_/, '')) === norm);
}

function columnRoleCandidates(col: any, roles: SignRoleDef[]): SignRoleDef[] {
  const hay = normalizeRoleText(columnLabelText(col));
  if (!hay) return [];
  return roles.filter((role) => {
    const label = normalizeRoleText(role.label);
    const idText = normalizeRoleText(role.id.replace(/^ROLE_/, ''));
    return Boolean((label && hay.includes(label)) || (idText && hay.includes(idText)));
  });
}

function legacyElementRole(el: any, roles: SignRoleDef[]): string | null {
  const label = elementLabelText(el);
  if (roles.some((r) => r.id === 'CHECKED_BY') && /check|verif|\bqa\b|quality|approv|authoriz/i.test(label)) {
    return roles.find((r) => r.id === 'CHECKED_BY')!.id;
  }
  if (roles.some((r) => r.id === 'DONE_BY') && /done/i.test(label)) {
    return roles.find((r) => r.id === 'DONE_BY')!.id;
  }
  return null;
}

function legacyColumnRole(col: any, roles: SignRoleDef[]): string | null {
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
 * Pick the sign-off role for one signature occurrence.
 *
 * - A stale explicit role whose label no longer matches the component is
 *   ignored when the component label matches a configured role.
 * - Among matching roles, earlier occurrences claim roles in workflow order,
 *   so a second "Checked By" component maps to the second "Checked By" role.
 * - Explicit selection wins when it matches one of the label candidates.
 */
function chooseRole(
  explicitRaw: unknown,
  candidates: SignRoleDef[],
  roles: SignRoleDef[],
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

/**
 * Resolve which configured sign-off role a signature element belongs to.
 * Kept for callers that only need a stateless label/explicit match.
 */
export function signatureRoleForElement(el: any, roles: SignRoleDef[]): string | null {
  return chooseRole(
    el?.props?.signatureRole,
    elementRoleCandidates(el, roles),
    roles,
    new Set(),
    () => legacyElementRole(el, roles),
  );
}

/** Match a table column to a configured sign-off role (label/key, then explicit id). */
export function signatureRoleForColumn(col: any, roles: SignRoleDef[]): string | null {
  return chooseRole(
    col?.signatureRole,
    columnRoleCandidates(col, roles),
    roles,
    new Set(),
    () => legacyColumnRole(col, roles),
  );
}

/** A signature table column is auto-filled by role sign-off instead of manual entry. */
export function isSignatureTableColumnDef(col: any, roles: SignRoleDef[]): boolean {
  const type = String(col?.type ?? '').trim();
  if (type === 'signature' || NUMBERED_SIGNATURE_TYPES.has(type)) return true;
  return signatureRoleForColumn(col, roles) !== null;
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
 * occurrence and resolving the sign-off role for each one. Mirrors the client
 * helper so batch filling, template preview, signing and table auto-fill agree.
 */
export function resolveSectionSignatureBindings(
  elements: unknown,
  roles: SignRoleDef[],
): SectionSignatureBindings {
  const sequence: SignatureSequence = { elements: {}, columns: {}, count: 0 };
  const elementRoles: Record<string, string> = {};
  const columnRoles: Record<string, Record<string, string>> = {};
  const used = new Set<string>();
  const visit = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const el = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
      const type = String(el.type ?? '');
      if (type === 'columns') {
        for (const col of Array.isArray(el.columns) ? el.columns : []) visit(col?.elements);
        continue;
      }
      if (type === 'container') {
        visit(el.elements);
        continue;
      }
      if (type === 'table') {
        const tableId = String(el.id ?? '');
        const cols = Array.isArray(el.props?.columns) ? (el.props.columns as Array<Record<string, any>>) : [];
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

export function buildSignatureSequence(elements: unknown, roles: SignRoleDef[]): SignatureSequence {
  return resolveSectionSignatureBindings(elements, roles).sequence;
}
