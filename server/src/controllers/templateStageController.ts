import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { Batch, type IBatch } from '../models/Batch.js';
import { User } from '../models/User.js';
import { Product } from '../models/Product.js';
import { resolveBmrTemplateForProduct } from '../services/bmrTemplateService.js';
import { writeAudit } from '../audit/auditLogger.js';
import { batchProgressPercent, buildTimeline } from '../workflow/batchStateMachine.js';
import { makeSignature } from '../workflow/stageConfig.js';
import {
  templateWorkflow,
  templateSectionsForBatch,
  resolveRoleAssignment,
  resolveRoleSignature,
} from '../workflow/templateStages.js';
import { isBlank, resolveTable } from '../services/bmrDocument.js';
import {
  isEtoRelevantSection,
  isEtoStockEnabled,
  reconcileEtoSelection,
  type ReconcileEtoResult,
} from '../services/etoStockService.js';
import { defaultSignRoleLabel, type SignRoleDef } from '../services/bmrSignRoles.js';
import { hasPermission } from '../workflow/permissions.js';
import { verifyPassword } from '../utils/authTokens.js';
import { AppError, ok } from '../utils/errors.js';
import { BatchStatus } from '../types/enums.js';
import { ASSET_URL_PREFIX, BMR_ASSET_ROOT } from '../pdf/bmrDocumentEngine.js';
import type { AuthUser } from '../types/express.js';

const LOCKED = new Set<string>([
  BatchStatus.RELEASED,
  BatchStatus.DISPATCHED,
  BatchStatus.CANCELLED,
  BatchStatus.ARCHIVED,
  BatchStatus.REJECTED,
]);

const SIGNATURE_TYPES = new Set<string>([
  'signature',
  'authorizedSignature',
  'preparedBy',
  'checkedBy',
  'verifiedBy',
  'approvedBy',
  'digitalSignature',
]);

const IMAGE_TYPES = new Set<string>(['image', 'imageCaption', 'productLabel']);

type AnyEl = Record<string, any>;

if (!fs.existsSync(BMR_ASSET_ROOT)) {
  fs.mkdirSync(BMR_ASSET_ROOT, { recursive: true });
}

const stageImageStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, BMR_ASSET_ROOT),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() === '.jpg' ? '.jpg' : '.png';
    cb(null, `${crypto.randomBytes(16).toString('hex')}${ext}`);
  },
});

export const uploadStageImage = multer({
  storage: stageImageStorage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/jpg'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new AppError(400, 'VALIDATION_ERROR', 'Only PNG and JPEG images are supported for PDF-safe image uploads'));
  },
});

function serializeBatch(batch: InstanceType<typeof Batch>) {
  const obj = batch.toObject();
  const workflow = templateWorkflow(batch);
  return {
    ...obj,
    id: batch.id,
    progressPercent:
      workflow.progressPercent !== null ? workflow.progressPercent : batchProgressPercent(batch.status),
    timeline: workflow.timeline.length > 0 ? workflow.timeline : buildTimeline(batch.status),
    processStages: workflow.processStages,
    templateStagesEnabled: workflow.templateStagesEnabled,
  };
}

async function loadBatch(batchId: string) {
  if (!Types.ObjectId.isValid(batchId)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid batch id');
  const batch = await Batch.findById(batchId);
  if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
  const existing = batch.bmrTemplateSnapshot as { document?: { sections?: unknown[] } } | undefined;
  if (!(Array.isArray(existing?.document?.sections) && existing!.document!.sections!.length > 0)) {
    const product = await Product.findById(batch.productId);
    if (product) {
      const resolved = await resolveBmrTemplateForProduct(product);
      if (resolved && Array.isArray(resolved.document?.sections) && resolved.document.sections.length > 0) {
        batch.bmrTemplateSnapshot = {
          ...resolved.meta,
          capturedAt: new Date().toISOString(),
          override: resolved.override,
          document: resolved.document,
        } as typeof batch.bmrTemplateSnapshot;
      }
    }
  }
  return batch;
}

async function verifyESign(user: AuthUser, password: string) {
  if (!password) throw new AppError(400, 'VALIDATION_ERROR', 'Electronic signature password is required');
  const dbUser = await User.findById(user.id);
  if (!dbUser || !dbUser.isActive) throw new AppError(401, 'UNAUTHORIZED', 'User not found');
  const valid = await verifyPassword(password, dbUser.passwordHash);
  if (!valid) throw new AppError(401, 'INVALID_SIGNATURE', 'Electronic signature password is incorrect');
}

function findSection(batch: IBatch, sectionId: string) {
  return templateSectionsForBatch(batch).find((s) => s.sectionId === sectionId);
}

function collectElements(elements: AnyEl[] | undefined, out: AnyEl[]) {
  for (const el of elements ?? []) {
    if (!el || typeof el !== 'object') continue;
    out.push(el);
    if (el.type === 'columns') {
      for (const col of el.columns ?? []) collectElements(col.elements, out);
    } else if (el.type === 'container') {
      collectElements(el.elements, out);
    }
  }
}

function sectionElements(batch: IBatch, sectionId: string): AnyEl[] {
  const snap = batch.bmrTemplateSnapshot as { document?: { sections?: AnyEl[] } } | undefined;
  const section = (snap?.document?.sections ?? []).find((s) => String(s?.id ?? '') === sectionId);
  const out: AnyEl[] = [];
  collectElements(section?.elements, out);
  return out;
}

function normalizeRoleText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function roleLabelOf(section: { signRoles?: SignRoleDef[] }, roleId: string): string {
  return section.signRoles?.find((r) => r.id === roleId)?.label || defaultSignRoleLabel(roleId);
}

/** Resolve which configured sign-off role a signature element belongs to. */
function signatureRoleOf(el: AnyEl, roles: SignRoleDef[]): string | null {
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

function isAdmin(user: AuthUser) {
  return hasPermission(user.role, 'products:manage');
}

function isStageRecordComplete(current: Record<string, any>) {
  return String(current.lockState ?? 'OPEN') === 'COMPLETE';
}

function legacyAssignmentKey(roleId: string): 'doneByUserId' | 'checkedByUserId' | '' {
  if (roleId === 'DONE_BY') return 'doneByUserId';
  if (roleId === 'CHECKED_BY') return 'checkedByUserId';
  return '';
}

function legacySignatureKey(roleId: string): 'doneBy' | 'checkedBy' | '' {
  if (roleId === 'DONE_BY') return 'doneBy';
  if (roleId === 'CHECKED_BY') return 'checkedBy';
  return '';
}

function effectiveAssignee(
  section: { signRoles?: SignRoleDef[] },
  current: Record<string, any>,
  roleId: string,
): string {
  const role = section.signRoles?.find((r) => r.id === roleId) ?? { id: roleId, label: roleId };
  return resolveRoleAssignment(current, role);
}

function setRoleAssignment(current: Record<string, any>, roleId: string, userId: string) {
  const map =
    current.signerAssignments && typeof current.signerAssignments === 'object'
      ? { ...(current.signerAssignments as Record<string, string>) }
      : {};
  map[roleId] = userId;
  current.signerAssignments = map;
  const legacyKey = legacyAssignmentKey(roleId);
  if (legacyKey) current[legacyKey] = userId;
}

function setRoleSignature(current: Record<string, any>, roleId: string, sig: Record<string, any>) {
  const map =
    current.roleSignatures && typeof current.roleSignatures === 'object'
      ? { ...(current.roleSignatures as Record<string, Record<string, any>>) }
      : {};
  map[roleId] = sig;
  current.roleSignatures = map;
  const legacyKey = legacySignatureKey(roleId);
  if (legacyKey) current[legacyKey] = sig;
}

function deleteRoleSignature(current: Record<string, any>, roleId: string) {
  if (current.roleSignatures && typeof current.roleSignatures === 'object') {
    const map = { ...(current.roleSignatures as Record<string, Record<string, any>>) };
    delete map[roleId];
    if (Object.keys(map).length > 0) current.roleSignatures = map;
    else delete current.roleSignatures;
  }
  const legacyKey = legacySignatureKey(roleId);
  if (legacyKey) delete current[legacyKey];
}

function effectiveRoleSignature(current: Record<string, any>, roleId: string): Record<string, any> | undefined {
  return resolveRoleSignature(current, roleId);
}

/** Entries lock as soon as any configured role has signed (pending review or final). */
function isDataLockedForSignatures(roles: SignRoleDef[], current: Record<string, any>): boolean {
  return roles.some((role) => Boolean(effectiveRoleSignature(current, role.id)));
}

function canEditStageData(
  user: AuthUser,
  section: { signRoles: SignRoleDef[] },
  current: Record<string, any>,
): boolean {
  if (isDataLockedForSignatures(section.signRoles, current)) return false;
  if (isAdmin(user)) return true;
  if (hasPermission(user.role, 'batches:edit_production')) return true;
  const firstRole = section.signRoles[0];
  if (!firstRole) return false;
  const uid = String(user.id);
  const assigned = effectiveAssignee(section, current, firstRole.id);
  return Boolean(assigned && assigned === uid);
}

function canCompleteStage(
  user: AuthUser,
  section: { signRoles: SignRoleDef[] },
  current: Record<string, any>,
): boolean {
  if (isAdmin(user)) return true;
  if (hasPermission(user.role, 'batches:edit_production')) return true;
  const uid = String(user.id);
  return section.signRoles.some((role) => effectiveAssignee(section, current, role.id) === uid);
}

const REQUIRED_FIELD_TYPES = new Set<string>([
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
]);

function hasFixedDefault(obj: Record<string, any> | undefined): boolean {
  const value = obj?.defaultValue;
  return value !== undefined && value !== null && String(value) !== '';
}

function normalizeTableRows(rows: unknown): Array<Record<string, any>> {
  if (!Array.isArray(rows)) return [];
  return rows.map((raw) =>
    raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, any>) } : {},
  );
}

function isSignatureColumnDef(col: Record<string, any>, roles: SignRoleDef[]): boolean {
  const type = String(col?.type ?? '').trim();
  if (type === 'signature' || SIGNATURE_TYPES.has(type)) return true;
  return columnSignatureRole(col, roles) !== null;
}

function rowsFromColumnMatches(props: Record<string, any>, col: Record<string, any>): boolean {
  const source = String(props?.rowsFromColumn ?? '').trim();
  if (!source) return false;
  return (
    source === String(col?.key ?? '') ||
    source === String(col?.id ?? '') ||
    source === String(col?.label ?? '')
  );
}

/** Template-only rows generated by `resolveTable` (defaults / rowsFromColumn). */
function baselineTableRows(el: AnyEl): Array<Record<string, any>> {
  const resolved = resolveTable(el, {}, {});
  return resolved.rows.map((row) => {
    const obj: Record<string, any> = {};
    resolved.columns.forEach((col, index) => {
      if (col.isRowNumber) return;
      const cell = row.cells[index];
      obj[col.key] = cell?.raw !== undefined && cell?.raw !== null ? cell.raw : cell?.text ?? '';
    });
    return obj;
  });
}

/**
 * Template-governed writer for section entries. Only manual, non-defaulted
 * fields/cells may be changed from batch filling. Template defaults,
 * rowsFromColumn-generated rows/cells, locked row counts and signer table
 * columns are authoritative and always overlaid on the stored data.
 */
function sanitizeSectionData(
  batch: IBatch,
  section: { sectionId: string; signRoles: SignRoleDef[] },
  incoming: Record<string, any>,
): Record<string, any> {
  const existing = { ...((batch.bmrData ?? {}) as Record<string, any>) };
  const next = { ...existing };
  // Reserved server-managed key `__etoBatch`: never trust client-supplied ETO
  // details. Only template element ids are copied below; the canonical
  // selection is reconciled separately against EtoCartridge stock.
  const roles = section.signRoles ?? [];
  for (const el of sectionElements(batch, section.sectionId)) {
    const props = el.props ?? {};
    const id = String(el.id);
    const type = String(el.type);
    if (type === 'table') {
      const source = String(props.dataSource ?? 'manual').trim() || 'manual';
      if (source !== 'manual') continue;
      const hasIncoming = Object.prototype.hasOwnProperty.call(incoming, id);
      const existingRows = Array.isArray(existing[id]) ? normalizeTableRows(existing[id]) : null;
      const incomingRows =
        hasIncoming && Array.isArray(incoming[id]) ? normalizeTableRows(incoming[id]) : null;
      if (!existingRows && !incomingRows) continue;
      let rows = incomingRows ?? existingRows ?? [];
      const baselineRows = baselineTableRows(el);
      const colDefs = Array.isArray(props.columns)
        ? (props.columns as Array<Record<string, any>>)
        : [];
      const rowsFromColumn = String(props.rowsFromColumn ?? '').trim();
      const rowLocked = props.lockRows === true || Boolean(rowsFromColumn);
      if (rowLocked) {
        const expected = rowsFromColumn
          ? baselineRows.length
          : baselineRows.length || Math.max(0, Number(props.rows) || 0);
        if (expected > 0) {
          if (rows.length > expected) rows = rows.slice(0, expected);
          while (rows.length < expected) {
            rows.push(
              baselineRows[rows.length] ? { ...baselineRows[rows.length] } : {},
            );
          }
        }
      }
      rows = rows.map((rawRow, rowIndex) => {
        const row = rawRow && typeof rawRow === 'object' && !Array.isArray(rawRow) ? { ...rawRow } : {};
        for (const col of colDefs) {
          const key = String(col.key ?? '');
          if (!key) continue;
          if (isSignatureColumnDef(col, roles)) {
            // Signer columns are written only by role sign-off.
            const previous = existingRows?.[rowIndex]?.[key];
            if (previous !== undefined) row[key] = previous;
            else delete row[key];
            continue;
          }
          if (rowsFromColumnMatches(props, col)) {
            const base = baselineRows[rowIndex]?.[key];
            if (base !== undefined) row[key] = base;
            else if (col.defaultValue !== undefined) row[key] = col.defaultValue;
            continue;
          }
          if (hasFixedDefault(col)) {
            row[key] = col.defaultValue;
          }
        }
        return row;
      });
      next[id] = rows;
      continue;
    }
    if (SIGNATURE_TYPES.has(type) || IMAGE_TYPES.has(type)) continue;
    if (!REQUIRED_FIELD_TYPES.has(type)) continue;
    const binding = String(props.binding ?? '').trim();
    if (binding) continue;
    if (hasFixedDefault(props)) {
      next[id] = props.defaultValue;
    } else if (Object.prototype.hasOwnProperty.call(incoming, id)) {
      next[id] = incoming[id];
    }
  }
  return next;
}

/** Returns labels/details of every mandatory field/table cell that is still blank. */
function missingRequiredEntries(batch: IBatch, sectionId: string): string[] {
  const bmrData = (batch.bmrData ?? {}) as Record<string, any>;
  const section = findSection(batch, sectionId);
  const roles = section?.signRoles ?? [];
  const missing: string[] = [];
  for (const el of sectionElements(batch, sectionId)) {
    const props = el.props ?? {};
    if (IMAGE_TYPES.has(String(el.type))) {
      if (props.required !== true) continue;
      const uploaded = bmrData[el.id];
      const uploadedUrl =
        typeof uploaded === 'string'
          ? uploaded.trim()
          : uploaded && typeof uploaded === 'object'
            ? String(
                (uploaded as Record<string, any>).url ?? (uploaded as Record<string, any>).src ?? '',
              ).trim()
            : '';
      const directSrc = String(props.src ?? '').trim();
      const binding = String(props.binding ?? '').trim();
      if (!uploadedUrl && !directSrc && !binding) {
        missing.push(
          `${String(props.label || props.alt || props.placeholder || 'Image')} (required image)`,
        );
      }
      continue;
    }
    if (REQUIRED_FIELD_TYPES.has(String(el.type))) {
      if (props.required !== true) continue;
      if (String(props.binding ?? '').trim()) continue;
      const value = bmrData[el.id] !== undefined ? bmrData[el.id] : props.defaultValue;
      if (isBlank(value)) missing.push(String(props.label || el.id));
      continue;
    }
    if (el.type !== 'table') continue;
    const source = String(props.dataSource ?? 'manual').trim() || 'manual';
    if (source !== 'manual') continue;
    // Signature columns are filled automatically when the matching sign-off role
    // signs the section, so they must never block signing as manual entries.
    const requiredCols = (Array.isArray(props.columns) ? props.columns : []).filter(
      (c: any) =>
        c?.required === true &&
        c.type !== 'calculated' &&
        c.type !== 'signature' &&
        !SIGNATURE_TYPES.has(String(c.type ?? '')) &&
        columnSignatureRole(c, roles) === null,
    );
    if (requiredCols.length === 0) continue;
    const resolved = resolveTable(el, {}, bmrData);
    const colIndex = new Map<string, number>();
    resolved.columns.forEach((c, i) => colIndex.set(String(c.id), i));
    for (const col of requiredCols) {
      const idx = colIndex.get(String(col.id));
      if (idx === undefined) continue;
      if (resolved.rows.length === 0) {
        missing.push(`${props.title || 'Table'} - ${col.label || col.key}`);
        continue;
      }
      resolved.rows.forEach((row, ri) => {
        const cell = row.cells[idx];
        if (isBlank(cell?.raw)) {
          missing.push(`${props.title || 'Table'} - ${col.label || col.key} (row ${ri + 1})`);
        }
      });
    }
  }
  return missing;
}

function assertRequiredEntriesComplete(batch: IBatch, sectionId: string, action: string) {
  const missing = missingRequiredEntries(batch, sectionId);
  if (missing.length > 0) {
    const shown = missing.slice(0, 6).join(', ');
    const suffix = missing.length > 6 ? ` (+${missing.length - 6} more)` : '';
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Complete all mandatory fields before ${action}: ${shown}${suffix}`,
    );
  }
}

/** Match table columns whose key/label explicitly refers to one of the section's roles. */
function columnSignatureRole(col: Record<string, any>, roles: SignRoleDef[]): string | null {
  const text = `${String(col?.key ?? '')} ${String(col?.label ?? '')}`.toLowerCase();
  for (const role of roles) {
    const label = normalizeRoleText(role.label);
    const idText = normalizeRoleText(role.id.replace(/^ROLE_/, ''));
    const hay = normalizeRoleText(text);
    if (label && hay.includes(label)) return role.id;
    if (idText && hay.includes(idText)) return role.id;
  }
  // Legacy fallback for the two built-in roles.
  if (roles.some((r) => r.id === 'CHECKED_BY') && /(^|[\s_])checked?[\s_]+by([\s_]|$)/.test(text)) {
    return 'CHECKED_BY';
  }
  if (roles.some((r) => r.id === 'DONE_BY') && /(^|[\s_])done[\s_]+by([\s_]|$)/.test(text)) {
    return 'DONE_BY';
  }
  return null;
}

function tableSignatureColumns(batch: IBatch, sectionId: string, roles: SignRoleDef[], roleId: string) {
  const out: Array<{ tableId: string; columns: Array<Record<string, any>> }> = [];
  for (const el of sectionElements(batch, sectionId)) {
    if (el.type !== 'table') continue;
    const source = String(el.props?.dataSource ?? 'manual').trim() || 'manual';
    if (source !== 'manual') continue;
    const cols = (Array.isArray(el.props?.columns) ? el.props.columns : []).filter(
      (c: any) => columnSignatureRole(c, roles) === roleId,
    );
    if (cols.length > 0) out.push({ tableId: String(el.id), columns: cols });
  }
  return out;
}

/** Auto-fill the signer's name/designation into matching table columns for a role. */
function applySignatureToSectionTables(
  batch: IBatch,
  sectionId: string,
  roles: SignRoleDef[],
  roleId: string,
  sig: Record<string, any>,
) {
  const targets = tableSignatureColumns(batch, sectionId, roles, roleId);
  if (targets.length === 0) return;
  const data = { ...((batch.bmrData ?? {}) as Record<string, any>) };
  let changed = false;
  for (const el of sectionElements(batch, sectionId)) {
    const target = targets.find((t) => t.tableId === String(el.id));
    if (!target) continue;
    const resolved = resolveTable(el, {}, data);
    const rows = resolved.rows.map((r) => {
      const obj: Record<string, any> = {};
      resolved.columns.forEach((c, i) => {
        if (c.isRowNumber) return;
        const cell = r.cells[i];
        obj[c.key] = cell?.raw !== undefined && cell?.raw !== null ? cell.raw : cell?.text ?? '';
      });
      return obj;
    });
    for (const row of rows) {
      for (const col of target.columns) {
        row[String(col.key)] = { ...sig, role: roleId, signatureRole: roleId };
      }
    }
    data[target.tableId] = rows;
    changed = true;
  }
  if (changed) {
    batch.bmrData = data;
    batch.markModified('bmrData');
  }
}

function clearSignatureFromSectionTables(
  batch: IBatch,
  sectionId: string,
  roles: SignRoleDef[],
  roleId: string,
) {
  const targets = tableSignatureColumns(batch, sectionId, roles, roleId);
  if (targets.length === 0) return;
  const data = { ...((batch.bmrData ?? {}) as Record<string, any>) };
  let changed = false;
  for (const target of targets) {
    const existing = data[target.tableId];
    if (!Array.isArray(existing) || existing.length === 0) continue;
    data[target.tableId] = existing.map((rawRow: any) => {
      const row = rawRow && typeof rawRow === 'object' ? { ...rawRow } : {};
      for (const col of target.columns) row[String(col.key)] = '';
      return row;
    });
    changed = true;
  }
  if (changed) {
    batch.bmrData = data;
    batch.markModified('bmrData');
  }
}

function buildRoleSignature(user: AuthUser, role: SignRoleDef, statement?: string) {
  const sig = makeSignature(
    user,
    statement?.trim() ||
      `I confirm that I have reviewed and signed this section as ${role.label || defaultSignRoleLabel(role.id)} and its entries are accurate.`,
  );
  return { ...sig, role: role.id, signatureRole: role.id };
}

/** Mirror the stage-level role signature into every matching signature element and table column of this section. */
function mirrorRoleSignature(
  batch: IBatch,
  sectionId: string,
  section: { signRoles: SignRoleDef[] },
  roleId: string,
  sig: Record<string, any>,
) {
  const roles = section.signRoles;
  const elements = sectionElements(batch, sectionId);
  const data = { ...((batch.bmrData ?? {}) as Record<string, any>) };
  let changed = false;
  for (const el of elements) {
    if (!SIGNATURE_TYPES.has(String(el.type))) continue;
    if (signatureRoleOf(el, roles) !== roleId) continue;
    data[el.id] = {
      ...sig,
      signatureRole: roleId,
      role: roleId,
      label: String(el.props?.label ?? roleLabelOf(section, roleId)),
    };
    changed = true;
  }
  if (changed) {
    batch.bmrData = data;
    batch.markModified('bmrData');
  }
  applySignatureToSectionTables(batch, sectionId, roles, roleId, sig);
  return changed;
}

function clearRoleSignature(
  batch: IBatch,
  sectionId: string,
  section: { signRoles: SignRoleDef[] },
  roleId: string,
) {
  const roles = section.signRoles;
  const elements = sectionElements(batch, sectionId);
  const data = { ...((batch.bmrData ?? {}) as Record<string, any>) };
  let changed = false;
  for (const el of elements) {
    if (!SIGNATURE_TYPES.has(String(el.type))) continue;
    if (signatureRoleOf(el, roles) !== roleId) continue;
    if (data[el.id] !== undefined) {
      delete data[el.id];
      changed = true;
    }
  }
  if (changed) {
    batch.bmrData = data;
    batch.markModified('bmrData');
  }
  clearSignatureFromSectionTables(batch, sectionId, roles, roleId);
}

function stagesState(batch: IBatch) {
  const stages = { ...((batch.stages ?? {}) as Record<string, any>) };
  const templateStages = { ...((stages.templateStages ?? {}) as Record<string, any>) };
  return { stages, templateStages };
}

/** Find a section's position in the ordered process stages. */
function stagePosition(batch: IBatch, sectionId: string) {
  const stages = templateWorkflow(batch).processStages;
  const index = stages.findIndex((s) => s.sectionId === sectionId);
  return { stages, index, target: index >= 0 ? stages[index] : undefined };
}

/** Stages must be worked strictly in template order. */
function assertStageIsCurrent(batch: IBatch, sectionId: string, action: string) {
  const { stages, index, target } = stagePosition(batch, sectionId);
  if (index < 0 || !target) return;
  if (target.state === 'complete') {
    throw new AppError(400, 'INVALID_STATE', `This stage is completed. Reopen it before ${action}.`);
  }
  const currentIndex = stages.findIndex((s) => s.state !== 'complete');
  if (currentIndex !== index) {
    const blocker = stages[currentIndex];
    throw new AppError(
      400,
      'INVALID_STATE',
      `Stages must be completed in order. Complete "${blocker?.title ?? blocker?.label ?? 'the current stage'}" before ${action} this stage.`,
    );
  }
}

/** Reopening must not leave a later stage complete while this stage is open. */
function assertCanReopenStage(batch: IBatch, sectionId: string) {
  const { stages, index, target } = stagePosition(batch, sectionId);
  if (index < 0 || !target) return;
  if (target.state !== 'complete') {
    throw new AppError(400, 'INVALID_STATE', 'Only a completed stage can be reopened');
  }
  const earlierIncomplete = stages.slice(0, index).filter((s) => s.state !== 'complete');
  if (earlierIncomplete.length > 0) {
    throw new AppError(
      400,
      'INVALID_STATE',
      `Complete earlier stage "${earlierIncomplete[0]?.title ?? earlierIncomplete[0]?.label ?? ''}" before reopening this stage.`,
    );
  }
  const laterComplete = stages.slice(index + 1).filter((s) => s.state === 'complete');
  if (laterComplete.length > 0) {
    throw new AppError(
      400,
      'INVALID_STATE',
      `Reopen later stage "${laterComplete[laterComplete.length - 1]?.title ?? laterComplete[laterComplete.length - 1]?.label ?? ''}" first to preserve stage order.`,
    );
  }
}

function parseLocalDateOnly(value: string): Date | null {
  const v = value.trim();
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return null;
}

function parseLocalDateTime(value: string): Date | null {
  const v = value.trim();
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    return new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6] ?? 0),
    );
  }
  m = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})[ T](\d{1,2}):(\d{2})$/);
  if (m) {
    return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]));
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseTimeOfDay(value: string): { minutes: number } | null {
  const m = value.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return { minutes: h * 60 + min };
}

function formatBoundLabel(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Lower bound = previous completed stage (or manufacturing date), upper bound = now. */
function stageDateTimeBounds(batch: IBatch, sectionId: string): { lower: Date | null; now: Date } {
  const { stages, index } = stagePosition(batch, sectionId);
  const now = new Date();
  let lower: Date | null = null;
  if (index > 0) {
    for (let i = index - 1; i >= 0; i -= 1) {
      const completedAt = stages[i]?.completedAt;
      if (!completedAt) continue;
      const d = new Date(completedAt);
      if (!Number.isNaN(d.getTime())) {
        lower = d;
        break;
      }
    }
  }
  if (!lower && batch.manufacturingDate) {
    const d = new Date(batch.manufacturingDate as unknown as string | Date);
    if (!Number.isNaN(d.getTime())) {
      lower = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
  }
  return { lower, now };
}

function validateStageDateTimeEntries(batch: IBatch, sectionId: string, data: Record<string, any>) {
  const { lower, now } = stageDateTimeBounds(batch, sectionId);
  const errors: string[] = [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const lowerDay = lower ? new Date(lower.getFullYear(), lower.getMonth(), lower.getDate()) : null;

  const checkValue = (label: string, kind: string, raw: unknown) => {
    if (raw === undefined || raw === null) return;
    const value = String(raw).trim();
    if (!value) return;
    if (kind === 'date') {
      const d = parseLocalDateOnly(value);
      if (!d) return;
      if (d.getTime() > today.getTime()) {
        errors.push(`${label} cannot be later than today`);
      }
      if (lowerDay && d.getTime() < lowerDay.getTime()) {
        errors.push(`${label} cannot be earlier than ${formatBoundLabel(lower!)} (earlier stage / manufacturing date)`);
      }
    } else if (kind === 'datetime') {
      const d = parseLocalDateTime(value);
      if (!d) return;
      if (d.getTime() > now.getTime() + 60_000) {
        errors.push(`${label} cannot be later than the current date/time`);
      }
      if (lower && d.getTime() < lower.getTime() - 60_000) {
        errors.push(`${label} cannot be earlier than ${formatBoundLabel(lower)} (earlier stage / manufacturing date)`);
      }
    } else if (kind === 'time') {
      const t = parseTimeOfDay(value);
      if (!t) return;
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      if (t.minutes > nowMinutes) {
        errors.push(`${label} cannot be later than the current time`);
      }
      if (lower) {
        const lowerIsToday =
          lower.getFullYear() === now.getFullYear() &&
          lower.getMonth() === now.getMonth() &&
          lower.getDate() === now.getDate();
        if (lowerIsToday) {
          const lowerMinutes = lower.getHours() * 60 + lower.getMinutes();
          if (t.minutes < lowerMinutes) {
            errors.push(`${label} cannot be earlier than ${formatBoundLabel(lower)} (earlier stage)`);
          }
        }
      }
    }
  };

  for (const el of sectionElements(batch, sectionId)) {
    const type = String(el.type);
    if (type === 'date' || type === 'time' || type === 'datetime') {
      checkValue(String(el.props?.label || el.id), type, data[el.id]);
    } else if (type === 'table') {
      const cols = Array.isArray(el.props?.columns) ? (el.props!.columns as Array<Record<string, any>>) : [];
      const rows = Array.isArray(data[el.id]) ? (data[el.id] as Array<Record<string, any>>) : [];
      rows.forEach((row, ri) => {
        if (!row || typeof row !== 'object') return;
        for (const col of cols) {
          const colType = String(col.type ?? '');
          if (colType !== 'date' && colType !== 'time' && colType !== 'datetime') continue;
          const key = String(col.key ?? col.id ?? '');
          checkValue(`${String(el.props?.title || 'Table')} row ${ri + 1} - ${String(col.label || key)}`, colType, row[key]);
        }
      });
    }
  }

  if (errors.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', errors[0]);
  }
}

function actorRoleLabel(user: AuthUser): string {
  const labels: Record<string, string> = {
    ADMIN: 'Administrator',
    PRODUCTION_CHEMIST: 'Production Engineer',
    QC_OFFICER: 'Quality Control Officer',
    PACKING_OPERATOR: 'Packing Operator',
    STERILIZATION_OPERATOR: 'Sterilization Operator',
    QA_APPROVER: 'Quality Assurance / Authorized Signatory',
    DISPATCH_USER: 'Dispatch User',
  };
  return labels[user.role] ?? user.role;
}

async function resolveAssignableUser(userId: string) {
  if (!Types.ObjectId.isValid(userId)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid user id');
  const user = await User.findById(userId).select('name employeeId role isActive');
  if (!user || !user.isActive) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Assigned signer must be an active system user');
  }
  return user;
}

export async function getTemplateStage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    const workflow = templateWorkflow(batch);
    const stage = workflow.processStages.find((s) => s.sectionId === section.sectionId);
    res.json(
      ok({
        batchId: batch.id,
        batchNo: batch.batchNo,
        status: batch.status,
        progressPercent: workflow.progressPercent ?? 0,
        sectionId: section.sectionId,
        label: section.title,
        stage,
        bmrData: batch.bmrData ?? {},
        bmrTemplateSnapshot: batch.bmrTemplateSnapshot,
      }),
    );
  } catch (err) {
    next(err);
  }
}

/**
 * Admin-only: assign the system users who may sign each configured role of a
 * section. Reassigning a role clears an existing signature for that role to
 * avoid stale sign-offs.
 */
export async function assignTemplateStage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    if (!isAdmin(req.user!)) {
      throw new AppError(403, 'FORBIDDEN', 'Only an administrator can assign section signers');
    }
    if (LOCKED.has(batch.status)) {
      throw new AppError(400, 'INVALID_STATE', `Stages cannot be edited while the batch is ${batch.status}`);
    }
    const body = (req.body ?? {}) as {
      doneByUserId?: string | null;
      checkedByUserId?: string | null;
      roleAssignments?: Record<string, string | null>;
      signerAssignments?: Record<string, string | null>;
    };
    const { stages, templateStages } = stagesState(batch);
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    if (isStageRecordComplete(current)) {
      throw new AppError(400, 'INVALID_STATE', 'Reopen the completed stage before changing assigned signers');
    }
    assertStageIsCurrent(batch, section.sectionId, 'assigning signers to');
    const oldRecord = { ...current };
    const roles = section.signRoles;
    const requested: Record<string, string | null | undefined> = {
      ...(body.roleAssignments ?? {}),
      ...(body.signerAssignments ?? {}),
    };
    if (body.doneByUserId !== undefined) requested.DONE_BY = body.doneByUserId;
    if (body.checkedByUserId !== undefined) requested.CHECKED_BY = body.checkedByUserId;

    for (const role of roles) {
      const raw = requested[role.id];
      if (raw === undefined) continue;
      const nextId = raw === null || raw === '' ? '' : String(raw);
      const templateUserId = String(role.userId ?? '').trim();
      if (templateUserId) {
        // A signer configured on the BMR template section is authoritative and
        // cannot be changed/reassigned/unassigned from batch filling.
        if (nextId !== templateUserId) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            `${roleLabelOf(section, role.id)} is assigned in the BMR template and cannot be reassigned or unassigned from batch filling.`,
          );
        }
        continue;
      }
      const prevId = effectiveAssignee(section, current, role.id);
      if (nextId === prevId) continue;
      if (nextId) {
        const user = await resolveAssignableUser(nextId);
        setRoleAssignment(current, role.id, String(user._id));
      } else {
        // Explicit empty string overrides a template default with "unassigned".
        setRoleAssignment(current, role.id, '');
      }
      // A changed assignee invalidates any previous signature for that role.
      if (effectiveRoleSignature(current, role.id)) {
        deleteRoleSignature(current, role.id);
        clearRoleSignature(batch, section.sectionId, section, role.id);
      }
    }

    const snapshotAssignments = (rec: Record<string, any>) =>
      Object.fromEntries(roles.map((r) => [r.id, effectiveAssignee(section, rec, r.id)]));

    templateStages[section.sectionId] = current;
    stages.templateStages = templateStages;
    batch.stages = stages;
    batch.markModified('stages');
    await batch.save();

    await writeAudit({
      actor: req.user,
      action: 'ASSIGN_TEMPLATE_STAGE_SIGNERS',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: {
        sectionId: section.sectionId,
        title: section.title,
        assignments: snapshotAssignments(oldRecord),
        doneByUserId: effectiveAssignee(section, oldRecord, 'DONE_BY'),
        checkedByUserId: effectiveAssignee(section, oldRecord, 'CHECKED_BY'),
      },
      newValue: {
        sectionId: section.sectionId,
        title: section.title,
        assignments: snapshotAssignments(current),
        doneByUserId: effectiveAssignee(section, current, 'DONE_BY'),
        checkedByUserId: effectiveAssignee(section, current, 'CHECKED_BY'),
      },
      req,
    });

    res.json(ok(serializeBatch(batch)));
  } catch (err) {
    next(err);
  }
}

/** Sign a single configured role for a template section stage. */
export async function signTemplateStage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    if (LOCKED.has(batch.status)) {
      throw new AppError(400, 'INVALID_STATE', `Stages cannot be edited while the batch is ${batch.status}`);
    }
    const body = (req.body ?? {}) as { role?: string; password?: string; statement?: string };
    const roleId = String(body.role ?? '').trim().toUpperCase();
    const role = section.signRoles.find((r) => r.id === roleId);
    if (!role) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `role must be one of the configured sign-off roles: ${section.signRoles.map((r) => r.id).join(', ') || '(none)'}`,
      );
    }
    const label = roleLabelOf(section, role.id);
    const { stages, templateStages } = stagesState(batch);
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    if (isStageRecordComplete(current)) {
      throw new AppError(400, 'INVALID_STATE', 'Reopen the completed stage before changing signatures');
    }
    assertStageIsCurrent(batch, section.sectionId, 'signing');
    const admin = isAdmin(req.user!);
    if (!admin) {
      const assignedId = effectiveAssignee(section, current, role.id);
      if (!assignedId || assignedId !== String(req.user!.id)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          `You are not assigned as ${label} for this section. Ask an administrator to assign you.`,
        );
      }
    }
    if (effectiveRoleSignature(current, role.id)) {
      throw new AppError(400, 'INVALID_STATE', `${label} has already signed this section.`);
    }
    const roleIndex = section.signRoles.findIndex((r) => r.id === role.id);
    const missingBefore = section.signRoles
      .slice(0, roleIndex)
      .filter((r) => !effectiveRoleSignature(current, r.id));
    if (missingBefore.length > 0) {
      throw new AppError(
        400,
        'INVALID_STATE',
        `${missingBefore.map((r) => roleLabelOf(section, r.id)).join(', ')} must sign this section before ${label} can sign it.`,
      );
    }
    if (section.signRoles.slice(roleIndex + 1).some((r) => effectiveRoleSignature(current, r.id))) {
      throw new AppError(400, 'INVALID_STATE', `A later sign-off role has already signed this section.`);
    }
    assertRequiredEntriesComplete(batch, section.sectionId, `${label} signs the section`);
    validateStageDateTimeEntries(batch, section.sectionId, (batch.bmrData ?? {}) as Record<string, any>);
    await verifyESign(req.user!, String(body.password ?? ''));

    const signature = {
      ...buildRoleSignature(req.user!, role, body.statement),
      designation: actorRoleLabel(req.user!),
    };
    setRoleSignature(current, role.id, signature);
    if (roleIndex === 0) {
      delete current.throwbackReason;
      delete current.thrownBackAt;
      delete current.thrownBackBy;
    }
    templateStages[section.sectionId] = current;
    stages.templateStages = templateStages;
    batch.stages = stages;
    batch.markModified('stages');
    mirrorRoleSignature(batch, section.sectionId, section, role.id, signature);

    await batch.save();

    await writeAudit({
      actor: req.user,
      action: 'SIGN_TEMPLATE_STAGE',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: { sectionId: section.sectionId, title: section.title, role: role.id },
      newValue: {
        sectionId: section.sectionId,
        title: section.title,
        role: role.id,
        roleLabel: label,
        signedBy: req.user!.name,
        employeeId: req.user!.employeeId,
        signedAt: signature.signedAt,
      },
      req,
    });

    res.json(ok(serializeBatch(batch)));
  } catch (err) {
    next(err);
  }
}

/**
 * A later sign-off role returns a section to the first role for correction.
 * Signatures for all roles are cleared, entries are preserved and become
 * editable by the first role again.
 */
export async function throwbackTemplateStage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    if (LOCKED.has(batch.status)) {
      throw new AppError(400, 'INVALID_STATE', `Stages cannot be edited while the batch is ${batch.status}`);
    }
    if (section.signRoles.length < 2) {
      throw new AppError(
        400,
        'INVALID_STATE',
        'Throw back is only available for sections configured with at least two sign-off roles.',
      );
    }
    const body = (req.body ?? {}) as { reason?: string; role?: string };
    const reason = String(body.reason ?? '').trim();
    if (!reason) throw new AppError(400, 'VALIDATION_ERROR', 'A reason is required to throw the section back');

    const { stages, templateStages } = stagesState(batch);
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    if (isStageRecordComplete(current)) {
      throw new AppError(400, 'INVALID_STATE', 'Completed stages must be reopened before they can be thrown back');
    }
    assertStageIsCurrent(batch, section.sectionId, 'throwing back');
    const firstRole = section.signRoles[0];
    if (!effectiveRoleSignature(current, firstRole.id)) {
      throw new AppError(
        400,
        'INVALID_STATE',
        `${roleLabelOf(section, firstRole.id)} has not signed this section yet, so it cannot be thrown back.`,
      );
    }
    const actor = req.user!;
    const admin = isAdmin(actor);
    const requestedRoleId = String(body.role ?? '').trim().toUpperCase();
    const requestedRole = requestedRoleId
      ? section.signRoles.find((r) => r.id === requestedRoleId)
      : undefined;
    const canThrowBack =
      admin ||
      section.signRoles.some(
        (role) =>
          role.id !== firstRole.id &&
          effectiveAssignee(section, current, role.id) === String(actor.id) &&
          (!requestedRole || requestedRole.id === role.id),
      ) ||
      (section.signRoles.length >= 2 &&
        effectiveAssignee(section, current, section.signRoles[1].id) === String(actor.id));
    if (!canThrowBack) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Only an assigned downstream signer or an administrator can throw back this section.',
      );
    }

    const oldRecord = {
      signerAssignments: current.signerAssignments,
      roleSignatures: current.roleSignatures,
      doneBy: current.doneBy,
      checkedBy: current.checkedBy,
    };
    for (const role of section.signRoles) deleteRoleSignature(current, role.id);
    delete current.signature;
    delete current.completedAt;
    delete current.completedBy;
    current.lockState = 'OPEN';
    current.throwbackReason = reason;
    current.thrownBackAt = new Date().toISOString();
    current.thrownBackBy = { userId: actor.id, name: actor.name, role: actor.role };
    for (const role of section.signRoles) {
      clearRoleSignature(batch, section.sectionId, section, role.id);
    }

    templateStages[section.sectionId] = current;
    stages.templateStages = templateStages;
    batch.stages = stages;
    batch.markModified('stages');
    await batch.save();

    await writeAudit({
      actor,
      action: 'THROWBACK_TEMPLATE_STAGE',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: {
        sectionId: section.sectionId,
        title: section.title,
        ...oldRecord,
      },
      newValue: {
        sectionId: section.sectionId,
        title: section.title,
        returnedTo: firstRole.id,
        thrownBackByName: actor.name,
        thrownBackAt: current.thrownBackAt,
      },
      reason,
      req,
    });

    res.json(ok(serializeBatch(batch)));
  } catch (err) {
    next(err);
  }
}

/** Upload / replace an image for an image-type element in a template section stage. */
export async function uploadTemplateStageImage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    if (LOCKED.has(batch.status)) {
      throw new AppError(400, 'INVALID_STATE', `Stages cannot be edited while the batch is ${batch.status}`);
    }
    const { stages, templateStages } = stagesState(batch);
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    if (isStageRecordComplete(current)) {
      throw new AppError(400, 'INVALID_STATE', 'Reopen the completed stage before uploading images');
    }
    assertStageIsCurrent(batch, section.sectionId, 'uploading images to');
    if (!canEditStageData(req.user!, section, current)) {
      if (isDataLockedForSignatures(section.signRoles, current)) {
        throw new AppError(
          400,
          'INVALID_STATE',
          'This section is locked for review. A downstream sign-off role must sign it or throw it back before entries can change.',
        );
      }
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to enter data for this section');
    }
    if (!req.file) throw new AppError(400, 'VALIDATION_ERROR', 'Image file is required');
    const elementId = String(req.params.elementId ?? '');
    const element = sectionElements(batch, section.sectionId).find((el) => String(el.id) === elementId);
    if (!element) throw new AppError(404, 'NOT_FOUND', 'Image element not found in this section');
    if (!IMAGE_TYPES.has(String(element.type))) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Only image elements can receive uploaded images');
    }

    const url = `${ASSET_URL_PREFIX}${req.file.filename}`;
    const imageMeta = {
      url,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      uploadedAt: new Date().toISOString(),
      uploadedById: req.user!.id,
      uploadedByName: req.user!.name,
    };
    const oldData = { ...((batch.bmrData ?? {}) as Record<string, any>) };
    batch.bmrData = { ...oldData, [elementId]: imageMeta };
    batch.markModified('bmrData');
    stages.templateStages = templateStages;
    batch.stages = stages;
    await batch.save();

    await writeAudit({
      actor: req.user,
      action: 'UPLOAD_TEMPLATE_STAGE_IMAGE',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: { sectionId: section.sectionId, elementId, previous: oldData[elementId] },
      newValue: { sectionId: section.sectionId, elementId, image: imageMeta },
      req,
    });

    res.status(201).json(ok({ ...serializeBatch(batch), uploadedImage: imageMeta, elementId }));
  } catch (err) {
    next(err);
  }
}

/**
 * Save optional partial BMR data for one section and/or mark the section's
 * process stage complete or open it again.
 *
 * Completing requires both Done By and Checked By e-signatures. Administrators
 * may supply a password to auto-sign any missing role(s); assigned users may
 * auto-sign a missing role assigned to them. Reopening clears the signatures.
 */
export async function updateTemplateStage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    if (LOCKED.has(batch.status)) {
      throw new AppError(400, 'INVALID_STATE', `Stages cannot be edited while the batch is ${batch.status}`);
    }

    const body = (req.body ?? {}) as {
      data?: Record<string, unknown>;
      completed?: boolean;
      signature?: { password?: string; statement?: string };
      reason?: string;
    };
    if (body.data !== undefined) {
      if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'data must be an object');
      }
    }

    const { stages, templateStages } = stagesState(batch);
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    const oldStage = { ...current };

    if (body.data !== undefined) {
      assertStageIsCurrent(batch, section.sectionId, 'editing entries in');
    }
    if (body.completed === true) {
      assertStageIsCurrent(batch, section.sectionId, 'completing');
    }
    if (body.completed === false) {
      assertCanReopenStage(batch, section.sectionId);
    }
    if (body.data !== undefined && !canEditStageData(req.user!, section, current)) {
      if (isDataLockedForSignatures(section.signRoles, current)) {
        throw new AppError(
          400,
          'INVALID_STATE',
          'This section is locked for review. A downstream sign-off role must sign it or throw it back before entries can change.',
        );
      }
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to enter data for this section');
    }
    if ((body.completed === true || body.completed === false) && !canCompleteStage(req.user!, section, current)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to complete or reopen this section');
    }

    const oldData = batch.bmrData ?? {};
    const oldStatus = current.lockState;
    const incomingData = body.data === undefined ? undefined : (body.data as Record<string, any>);
    const rawTemplateDocument = (batch.bmrTemplateSnapshot as { document?: Record<string, any> } | undefined)?.document;
    const rawSections = Array.isArray(rawTemplateDocument?.sections)
      ? (rawTemplateDocument!.sections as Array<Record<string, any>>)
      : [];
    const rawSection = rawSections.find(
      (s) => String(s?.id ?? '') === section.sectionId || String(s?.key ?? '') === section.sectionId,
    );
    const etoApplicable =
      Boolean(incomingData) &&
      isEtoStockEnabled(rawTemplateDocument) &&
      isEtoRelevantSection({
        sectionId: section.sectionId,
        key: section.key,
        title: section.title,
        instructions: rawSection?.instructions,
      });

    if (body.data !== undefined) {
      batch.bmrData = sanitizeSectionData(batch, section, body.data as Record<string, any>);
      batch.markModified('bmrData');
    }

    if (body.data !== undefined || body.completed === true) {
      validateStageDateTimeEntries(batch, section.sectionId, (batch.bmrData ?? {}) as Record<string, any>);
    }

    if (body.completed === true) {
      if (isStageRecordComplete(current)) {
        throw new AppError(400, 'INVALID_STATE', 'This stage is already completed');
      }
      const roles = section.signRoles;
      assertRequiredEntriesComplete(batch, section.sectionId, 'completing the section');
      await verifyESign(req.user!, String(body.signature?.password ?? ''));
      const admin = isAdmin(req.user!);
      const statement = body.signature?.statement?.trim() || undefined;

      for (const role of roles) {
        if (effectiveRoleSignature(current, role.id)) continue;
        const roleIndex = roles.findIndex((r) => r.id === role.id);
        const earlierSigned = roles
          .slice(0, roleIndex)
          .every((r) => Boolean(effectiveRoleSignature(current, r.id)));
        if (!earlierSigned) continue;
        const assignedId = effectiveAssignee(section, current, role.id);
        const canAutoSign = admin || (assignedId && assignedId === String(req.user!.id));
        if (!canAutoSign) continue;
        const sig = {
          ...buildRoleSignature(req.user!, role, statement),
          designation: actorRoleLabel(req.user!),
        };
        setRoleSignature(current, role.id, sig);
        mirrorRoleSignature(batch, section.sectionId, section, role.id, sig);
      }

      const missing = roles.filter((role) => !effectiveRoleSignature(current, role.id));
      if (missing.length > 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `${missing.map((r) => roleLabelOf(section, r.id)).join(' and ')} e-signature${missing.length > 1 ? 's are' : ' is'} required before this stage can be completed.`,
        );
      }

      const signature = makeSignature(
        req.user!,
        statement || `I confirm that section "${section.title}" has been completed and its entries are accurate.`,
      );
      current.lockState = 'COMPLETE';
      current.completedAt = new Date().toISOString();
      current.completedBy = signature;
      current.signature = signature;
    } else if (body.completed === false) {
      if (!String(body.reason ?? '').trim()) {
        throw new AppError(400, 'VALIDATION_ERROR', 'A reason is required to reopen a completed stage');
      }
      current.lockState = 'OPEN';
      current.reopenedAt = new Date().toISOString();
      current.reopenedBy = { userId: req.user!.id, name: req.user!.name, role: req.user!.role };
      current.reopenReason = String(body.reason).trim();
      delete current.completedAt;
      delete current.completedBy;
      delete current.signature;
      delete current.throwbackReason;
      delete current.thrownBackAt;
      delete current.thrownBackBy;
      for (const role of section.signRoles) {
        deleteRoleSignature(current, role.id);
        clearRoleSignature(batch, section.sectionId, section, role.id);
      }
    }

    templateStages[section.sectionId] = current;
    stages.templateStages = templateStages;
    batch.stages = stages;
    batch.markModified('stages');

    // Reconcile ETO cartridge stock as late as possible, after all section
    // validation/signature checks have passed, so failed requests never move stock.
    let etoReconcile: ReconcileEtoResult | null = null;
    if (etoApplicable && incomingData) {
      const requestedSelection = Object.prototype.hasOwnProperty.call(incomingData, '__etoBatch')
        ? incomingData.__etoBatch
        : null;
      etoReconcile = await reconcileEtoSelection({
        batchId: batch._id as Types.ObjectId,
        batchNo: batch.batchNo,
        sectionId: section.sectionId,
        oldSelection: oldData.__etoBatch,
        requestedSelection,
      });
      const nextBmrData = { ...((batch.bmrData ?? {}) as Record<string, any>) };
      if (etoReconcile.selection) nextBmrData.__etoBatch = etoReconcile.selection;
      else delete nextBmrData.__etoBatch;
      batch.bmrData = nextBmrData;
      batch.markModified('bmrData');
    }

    try {
      await batch.save();
    } catch (err) {
      if (etoReconcile) await etoReconcile.revert();
      throw err;
    }
    etoReconcile?.commit();

    await writeAudit({
      actor: req.user,
      action:
        body.completed === true
          ? 'COMPLETE_TEMPLATE_STAGE'
          : body.completed === false
            ? 'REOPEN_TEMPLATE_STAGE'
            : 'SAVE_TEMPLATE_STAGE',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: { sectionId: section.sectionId, title: section.title, lockState: oldStatus, bmrData: oldData },
      newValue: {
        sectionId: section.sectionId,
        title: section.title,
        lockState: current.lockState,
        ...(body.completed === true ? { completedAt: current.completedAt } : {}),
        ...(body.data !== undefined ? { bmrData: batch.bmrData } : {}),
        ...(etoReconcile?.changed ? { etoStockChanges: etoReconcile.changes } : {}),
      },
      reason: body.reason?.trim() || undefined,
      req,
    });

    if (etoReconcile?.changed) {
      for (const change of etoReconcile.changes) {
        try {
          await writeAudit({
            actor: req.user,
            action: String(change.action ?? 'ETO_STOCK_ADJUSTED'),
            entityType: 'EtoCartridge',
            entityId: String(change.cartridgeId ?? ''),
            batchId: batch.id,
            newValue: change,
            reason: `ETO batch selection updated in section "${section.title}" for batch ${batch.batchNo}`,
            req,
          });
        } catch {
          /* audit failure must not fail an already-committed section save */
        }
      }
    }

    res.json(ok(serializeBatch(batch)));
  } catch (err) {
    next(err);
  }
}
