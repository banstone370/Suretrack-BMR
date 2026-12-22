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
