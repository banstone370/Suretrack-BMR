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

/**
 * Resolve which configured sign-off role a signature element belongs to.
 * Explicit role selection wins so two roles with the same label stay
 * distinguishable; label/key matching is only the backwards-compatible
 * fallback for templates authored before explicit role mapping existed.
 */
export function signatureRoleForElement(el: any, roles: SignRoleDef[]): string | null {
  const explicit = String(el?.props?.signatureRole ?? '').trim().toUpperCase();
  if (explicit && roles.some((r) => r.id.toUpperCase() === explicit)) {
    return roles.find((r) => r.id.toUpperCase() === explicit)!.id;
  }
  const label = String(el?.props?.label ?? el?.props?.roleLabel ?? el?.props?.title ?? '');
  const norm = normalizeRoleText(label);
  if (!norm) return null;
  const exact = roles.find((r) => normalizeRoleText(r.label) === norm);
  if (exact) return exact.id;
  const idMatch = roles.find((r) => normalizeRoleText(r.id.replace(/^ROLE_/, '')) === norm);
  if (idMatch) return idMatch.id;
  // Legacy fallback for templates saved before roles were configurable.
  if (roles.some((r) => r.id === 'CHECKED_BY') && /check|verif|\bqa\b|quality|approv|authoriz/i.test(label)) {
    return roles.find((r) => r.id === 'CHECKED_BY')!.id;
  }
  if (roles.some((r) => r.id === 'DONE_BY') && /done/i.test(label)) {
    return roles.find((r) => r.id === 'DONE_BY')!.id;
  }
  return null;
}

/** Match a table column to a configured sign-off role (explicit id first, then key/label). */
export function signatureRoleForColumn(col: any, roles: SignRoleDef[]): string | null {
  const explicit = String(col?.signatureRole ?? '').trim().toUpperCase();
  if (explicit && roles.some((r) => r.id.toUpperCase() === explicit)) {
    return roles.find((r) => r.id.toUpperCase() === explicit)!.id;
  }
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
    return roles.find((r) => r.id === 'CHECKED_BY')!.id;
  }
  if (roles.some((r) => r.id === 'DONE_BY') && /(^|[\s_])done[\s_]+by([\s_]|$)/.test(raw)) {
    return roles.find((r) => r.id === 'DONE_BY')!.id;
  }
  return null;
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

/**
 * Walk a section's elements in visual layout order and number every signature
 * occurrence: signature blocks first where they appear, and signature table
 * columns in column order at the table's position. Mirrors the client helper
 * so the batch view, template preview and generated PDF all agree.
 */
export function buildSignatureSequence(elements: unknown, roles: SignRoleDef[]): SignatureSequence {
  const out: SignatureSequence = { elements: {}, columns: {}, count: 0 };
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
          if (!isSignatureTableColumnDef(col, roles)) continue;
          out.count += 1;
          if (!out.columns[tableId]) out.columns[tableId] = {};
          if (col.id !== undefined && col.id !== null) out.columns[tableId][String(col.id)] = out.count;
          if (col.key !== undefined && col.key !== null) out.columns[tableId][String(col.key)] = out.count;
        }
        continue;
      }
      if (NUMBERED_SIGNATURE_TYPES.has(type)) {
        out.count += 1;
        out.elements[String(el.id ?? '')] = out.count;
      }
    }
  };
  visit(elements);
  return out;
}

export function numberedSignatureLabel(number: number, label: string): string {
  return number > 0 ? `${number}) ${label}` : label;
}
