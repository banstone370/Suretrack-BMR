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
  normalizeSignatureMode,
  requiredSignatureRoles,
  templateWorkflow,
  templateSectionsForBatch,
  type TemplateSignatureMode,
} from '../workflow/templateStages.js';
import { isBlank, resolveTable } from '../services/bmrDocument.js';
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

type SignatureRole = 'DONE_BY' | 'CHECKED_BY';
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

function signatureRoleOf(el: AnyEl): SignatureRole {
  const explicit = String(el?.props?.signatureRole ?? '').toUpperCase();
  if (explicit === 'DONE_BY' || explicit === 'CHECKED_BY') return explicit;
  const label = String(el?.props?.label ?? el?.props?.roleLabel ?? el?.props?.title ?? '');
  if (/check|verif|\bqa\b|quality|approv|authoriz/i.test(label)) return 'CHECKED_BY';
  return 'DONE_BY';
}

function isAdmin(user: AuthUser) {
  return hasPermission(user.role, 'products:manage');
}

function isStageRecordComplete(current: Record<string, any>) {
  return String(current.lockState ?? 'OPEN') === 'COMPLETE';
}

function roleKey(role: SignatureRole): 'doneBy' | 'checkedBy' {
  return role === 'DONE_BY' ? 'doneBy' : 'checkedBy';
}

function assignmentKey(role: SignatureRole): 'doneByUserId' | 'checkedByUserId' {
  return role === 'DONE_BY' ? 'doneByUserId' : 'checkedByUserId';
}

function roleLabel(role: SignatureRole): string {
  return role === 'DONE_BY' ? 'Done By' : 'Checked By';
}

function effectiveAssignee(
  section: { signatureMode?: string; defaultDoneByUserId?: string; defaultCheckedByUserId?: string },
  current: Record<string, any>,
  role: SignatureRole,
): string {
  const key = assignmentKey(role);
  if (current[key] !== undefined && current[key] !== null) return String(current[key] || '');
  const fallback = role === 'DONE_BY' ? section.defaultDoneByUserId : section.defaultCheckedByUserId;
  return String(fallback ?? '');
}

/** Entries lock once the final required signer has signed, or after Done By signs pending Checked By review. */
function isDataLockedForSignatures(mode: TemplateSignatureMode, current: Record<string, any>): boolean {
  if (mode === 'BOTH' && current.doneBy) return true;
  const roles = requiredSignatureRoles(mode);
  const lastRole = roles[roles.length - 1];
  return Boolean(lastRole && current[roleKey(lastRole)]);
}

function canEditStageData(
  user: AuthUser,
  section: { signatureMode?: string; defaultDoneByUserId?: string; defaultCheckedByUserId?: string },
  current: Record<string, any>,
): boolean {
  if (isDataLockedForSignatures(normalizeSignatureMode(section.signatureMode), current)) return false;
  if (isAdmin(user)) return true;
  if (hasPermission(user.role, 'batches:edit_production')) return true;
  const firstRole = requiredSignatureRoles(normalizeSignatureMode(section.signatureMode))[0];
  const uid = String(user.id);
  const assigned = effectiveAssignee(section, current, firstRole);
  return Boolean(assigned && assigned === uid);
}

function canCompleteStage(
  user: AuthUser,
  section: { signatureMode?: string; defaultDoneByUserId?: string; defaultCheckedByUserId?: string },
  current: Record<string, any>,
): boolean {
  if (isAdmin(user)) return true;
  if (hasPermission(user.role, 'batches:edit_production')) return true;
  const uid = String(user.id);
  return requiredSignatureRoles(normalizeSignatureMode(section.signatureMode)).some(
    (role) => effectiveAssignee(section, current, role) === uid,
  );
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

/** Returns labels/details of every mandatory field/table cell that is still blank. */
function missingRequiredEntries(batch: IBatch, sectionId: string): string[] {
  const bmrData = (batch.bmrData ?? {}) as Record<string, any>;
  const missing: string[] = [];
  for (const el of sectionElements(batch, sectionId)) {
    const props = el.props ?? {};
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
    const requiredCols = (Array.isArray(props.columns) ? props.columns : []).filter(
      (c: any) => c?.required === true && c.type !== 'calculated',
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

/** Match table columns whose key/label explicitly refers to Done By / Checked By. */
function columnSignatureRole(col: Record<string, any>): SignatureRole | null {
  const text = `${String(col?.key ?? '')} ${String(col?.label ?? '')}`.toLowerCase();
  if (/(^|[\s_])checked?[\s_]+by([\s_]|$)/.test(text)) return 'CHECKED_BY';
  if (/(^|[\s_])done[\s_]+by([\s_]|$)/.test(text)) return 'DONE_BY';
  return null;
}

function tableSignatureColumns(batch: IBatch, sectionId: string, role: SignatureRole) {
  const out: Array<{ tableId: string; columns: Array<Record<string, any>> }> = [];
  for (const el of sectionElements(batch, sectionId)) {
    if (el.type !== 'table') continue;
    const source = String(el.props?.dataSource ?? 'manual').trim() || 'manual';
    if (source !== 'manual') continue;
    const cols = (Array.isArray(el.props?.columns) ? el.props.columns : []).filter(
      (c: any) => columnSignatureRole(c) === role,
    );
    if (cols.length > 0) out.push({ tableId: String(el.id), columns: cols });
  }
  return out;
}

/** Auto-fill the signer's name/designation into matching Done By / Checked By table columns. */
function applySignatureToSectionTables(batch: IBatch, sectionId: string, role: SignatureRole, sig: Record<string, any>) {
  const targets = tableSignatureColumns(batch, sectionId, role);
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
        row[String(col.key)] = { ...sig, role, signatureRole: role };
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

function clearSignatureFromSectionTables(batch: IBatch, sectionId: string, role: SignatureRole) {
  const targets = tableSignatureColumns(batch, sectionId, role);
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

function buildRoleSignature(user: AuthUser, role: SignatureRole, statement?: string) {
  const sig = makeSignature(
    user,
    statement?.trim() ||
      `I confirm that I have ${role === 'DONE_BY' ? 'completed' : 'checked and verified'} this section and its entries are accurate.`,
  );
  return { ...sig, role, signatureRole: role };
}

/** Mirror the stage-level role signature into every matching signature element and table column of this section. */
function mirrorRoleSignature(batch: IBatch, sectionId: string, role: SignatureRole, sig: Record<string, any>) {
  const elements = sectionElements(batch, sectionId);
  const data = { ...((batch.bmrData ?? {}) as Record<string, any>) };
  let changed = false;
  for (const el of elements) {
    if (!SIGNATURE_TYPES.has(String(el.type))) continue;
    if (signatureRoleOf(el) !== role) continue;
    data[el.id] = {
      ...sig,
      signatureRole: role,
      role,
      label: String(el.props?.label ?? roleLabel(role)),
    };
    changed = true;
  }
  if (changed) {
    batch.bmrData = data;
    batch.markModified('bmrData');
  }
  applySignatureToSectionTables(batch, sectionId, role, sig);
  return changed;
}

function clearRoleSignature(batch: IBatch, sectionId: string, role: SignatureRole) {
  const elements = sectionElements(batch, sectionId);
  const data = { ...((batch.bmrData ?? {}) as Record<string, any>) };
  let changed = false;
  for (const el of elements) {
    if (!SIGNATURE_TYPES.has(String(el.type))) continue;
    if (signatureRoleOf(el) !== role) continue;
    if (data[el.id] !== undefined) {
      delete data[el.id];
      changed = true;
    }
  }
  if (changed) {
    batch.bmrData = data;
    batch.markModified('bmrData');
  }
  clearSignatureFromSectionTables(batch, sectionId, role);
}

function stagesState(batch: IBatch) {
  const stages = { ...((batch.stages ?? {}) as Record<string, any>) };
  const templateStages = { ...((stages.templateStages ?? {}) as Record<string, any>) };
  return { stages, templateStages };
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
 * Admin-only: assign the system users who may sign Done By / Checked By for a section.
 * Reassigning a role clears an existing signature for that role to avoid stale sign-offs.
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
    };
    const { stages, templateStages } = stagesState(batch);
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    if (isStageRecordComplete(current)) {
      throw new AppError(400, 'INVALID_STATE', 'Reopen the completed stage before changing assigned signers');
    }
    const oldRecord = { ...current };
    const requiredRoles = requiredSignatureRoles(section.signatureMode);

    const roles: Array<[SignatureRole, string | null | undefined]> = [
      ['DONE_BY', body.doneByUserId],
      ['CHECKED_BY', body.checkedByUserId],
    ];
    for (const [role, raw] of roles) {
      if (raw === undefined || !requiredRoles.includes(role)) continue;
      const aKey = assignmentKey(role);
      const rKey = roleKey(role);
      const nextId = raw === null || raw === '' ? '' : String(raw);
      const prevId = effectiveAssignee(section, current, role);
      if (nextId === prevId) continue;
      if (nextId) {
        const user = await resolveAssignableUser(nextId);
        current[aKey] = String(user._id);
      } else {
        // Explicit empty string overrides a template default with "unassigned".
        current[aKey] = '';
      }
      // A changed assignee invalidates any previous signature for that role.
      if (current[rKey]) {
        delete current[rKey];
        clearRoleSignature(batch, section.sectionId, role);
      }
    }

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
        doneByUserId: effectiveAssignee(section, oldRecord, 'DONE_BY'),
        checkedByUserId: effectiveAssignee(section, oldRecord, 'CHECKED_BY'),
      },
      newValue: {
        sectionId: section.sectionId,
        title: section.title,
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

/** Sign a single role (Done By or Checked By) for a template section stage. */
export async function signTemplateStage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    if (LOCKED.has(batch.status)) {
      throw new AppError(400, 'INVALID_STATE', `Stages cannot be edited while the batch is ${batch.status}`);
    }
    const body = (req.body ?? {}) as { role?: string; password?: string; statement?: string };
    const role = String(body.role ?? '').toUpperCase();
    if (role !== 'DONE_BY' && role !== 'CHECKED_BY') {
      throw new AppError(400, 'VALIDATION_ERROR', 'role must be DONE_BY or CHECKED_BY');
    }
    const sigRole = role as SignatureRole;
    const requiredRoles = requiredSignatureRoles(section.signatureMode);
    if (!requiredRoles.includes(sigRole)) {
      throw new AppError(
        400,
        'INVALID_STATE',
        `${roleLabel(sigRole)} signature is not enabled for section "${section.title}" (configured mode: ${section.signatureMode}).`,
      );
    }
    const { stages, templateStages } = stagesState(batch);
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    if (isStageRecordComplete(current)) {
      throw new AppError(400, 'INVALID_STATE', 'Reopen the completed stage before changing signatures');
    }
    const admin = isAdmin(req.user!);
    if (!admin) {
      const assignedId = effectiveAssignee(section, current, sigRole);
      if (!assignedId || assignedId !== String(req.user!.id)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          `You are not assigned as ${roleLabel(sigRole)} for this section. Ask an administrator to assign you.`,
        );
      }
    }
    if (current[roleKey(sigRole)]) {
      throw new AppError(400, 'INVALID_STATE', `${roleLabel(sigRole)} has already signed this section.`);
    }
    if (sigRole === 'CHECKED_BY' && requiredRoles.includes('DONE_BY') && !current.doneBy) {
      throw new AppError(
        400,
        'INVALID_STATE',
        'Done By must sign this section before Checked By can review or sign it.',
      );
    }
    if (sigRole === 'DONE_BY' && current.checkedBy) {
      throw new AppError(400, 'INVALID_STATE', 'This section has already been checked by Checked By.');
    }
    assertRequiredEntriesComplete(
      batch,
      section.sectionId,
      `${roleLabel(sigRole)} signs the section`,
    );
    await verifyESign(req.user!, String(body.password ?? ''));

    const signature = {
      ...buildRoleSignature(req.user!, sigRole, body.statement),
      designation: actorRoleLabel(req.user!),
    };
    current[roleKey(sigRole)] = signature;
    if (sigRole === 'DONE_BY') {
      delete current.throwbackReason;
      delete current.thrownBackAt;
      delete current.thrownBackBy;
    }
    templateStages[section.sectionId] = current;
    stages.templateStages = templateStages;
    batch.stages = stages;
    batch.markModified('stages');
    mirrorRoleSignature(batch, section.sectionId, sigRole, signature);

    await batch.save();

    await writeAudit({
      actor: req.user,
      action: 'SIGN_TEMPLATE_STAGE',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: { sectionId: section.sectionId, title: section.title, role: sigRole },
      newValue: {
        sectionId: section.sectionId,
        title: section.title,
        role: sigRole,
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
 * Checked By returns a section to Done By for correction. Signatures for both
 * roles are cleared, entries are preserved and become editable by Done By again.
 */
export async function throwbackTemplateStage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    if (LOCKED.has(batch.status)) {
      throw new AppError(400, 'INVALID_STATE', `Stages cannot be edited while the batch is ${batch.status}`);
    }
    const mode = normalizeSignatureMode(section.signatureMode);
    if (mode !== 'BOTH') {
      throw new AppError(
        400,
        'INVALID_STATE',
        'Throw back to Done By is only available for sections configured with both Done By and Checked By.',
      );
    }
    const reason = String((req.body ?? {}).reason ?? '').trim();
    if (!reason) throw new AppError(400, 'VALIDATION_ERROR', 'A reason is required to throw the section back');

    const { stages, templateStages } = stagesState(batch);
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    if (isStageRecordComplete(current)) {
      throw new AppError(400, 'INVALID_STATE', 'Completed stages must be reopened before they can be thrown back');
    }
    if (!current.doneBy) {
      throw new AppError(400, 'INVALID_STATE', 'Done By has not signed this section yet, so it cannot be thrown back.');
    }
    if (!isAdmin(req.user!)) {
      const checkedById = effectiveAssignee(section, current, 'CHECKED_BY');
      if (!checkedById || checkedById !== String(req.user!.id)) {
        throw new AppError(403, 'FORBIDDEN', 'Only the assigned Checked By user or an administrator can throw back this section.');
      }
    }
    const oldRecord = { ...current, doneBy: current.doneBy, checkedBy: current.checkedBy };
    delete current.doneBy;
    delete current.checkedBy;
    delete current.signature;
    delete current.completedAt;
    delete current.completedBy;
    current.lockState = 'OPEN';
    current.throwbackReason = reason;
    current.thrownBackAt = new Date().toISOString();
    current.thrownBackBy = { userId: req.user!.id, name: req.user!.name, role: req.user!.role };
    clearRoleSignature(batch, section.sectionId, 'DONE_BY');
    clearRoleSignature(batch, section.sectionId, 'CHECKED_BY');

    templateStages[section.sectionId] = current;
    stages.templateStages = templateStages;
    batch.stages = stages;
    batch.markModified('stages');
    await batch.save();

    await writeAudit({
      actor: req.user,
      action: 'THROWBACK_TEMPLATE_STAGE',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: {
        sectionId: section.sectionId,
        title: section.title,
        doneBy: oldRecord.doneBy,
        checkedBy: oldRecord.checkedBy,
      },
      newValue: {
        sectionId: section.sectionId,
        title: section.title,
        returnedTo: 'DONE_BY',
        thrownBackByName: req.user!.name,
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
    if (!canEditStageData(req.user!, section, current)) {
      if (isDataLockedForSignatures(normalizeSignatureMode(section.signatureMode), current)) {
        throw new AppError(
          400,
          'INVALID_STATE',
          'This section is locked for review. Checked By must sign it or throw it back to Done By before entries can change.',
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

    if (body.data !== undefined && !canEditStageData(req.user!, section, current)) {
      if (isDataLockedForSignatures(normalizeSignatureMode(section.signatureMode), current)) {
        throw new AppError(
          400,
          'INVALID_STATE',
          'This section is locked for review. Checked By must sign it or throw it back to Done By before entries can change.',
        );
      }
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to enter data for this section');
    }
    if ((body.completed === true || body.completed === false) && !canCompleteStage(req.user!, section, current)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to complete or reopen this section');
    }

    const oldData = batch.bmrData ?? {};
    const oldStatus = current.lockState;

    if (body.data !== undefined) {
      batch.bmrData = { ...(batch.bmrData ?? {}), ...body.data };
      batch.markModified('bmrData');
    }

    if (body.completed === true) {
      if (isStageRecordComplete(current)) {
        throw new AppError(400, 'INVALID_STATE', 'This stage is already completed');
      }
      const requiredRoles = requiredSignatureRoles(section.signatureMode);
      assertRequiredEntriesComplete(batch, section.sectionId, 'completing the section');
      await verifyESign(req.user!, String(body.signature?.password ?? ''));
      const admin = isAdmin(req.user!);
      const statement = body.signature?.statement?.trim() || undefined;

      for (const role of requiredRoles) {
        if (current[roleKey(role)]) continue;
        if (role === 'CHECKED_BY' && requiredRoles.includes('DONE_BY') && !current.doneBy) continue;
        const assignedId = effectiveAssignee(section, current, role);
        const canAutoSign = admin || (assignedId && assignedId === String(req.user!.id));
        if (!canAutoSign) continue;
        const sig = {
          ...buildRoleSignature(req.user!, role, statement),
          designation: actorRoleLabel(req.user!),
        };
        current[roleKey(role)] = sig;
        mirrorRoleSignature(batch, section.sectionId, role, sig);
      }

      const missing = requiredRoles.filter((role) => !current[roleKey(role)]);
      if (missing.length > 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `${missing.map(roleLabel).join(' and ')} e-signature${missing.length > 1 ? 's are' : ' is'} required before this stage can be completed.`,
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
      delete current.doneBy;
      delete current.checkedBy;
      delete current.throwbackReason;
      delete current.thrownBackAt;
      delete current.thrownBackBy;
      clearRoleSignature(batch, section.sectionId, 'DONE_BY');
      clearRoleSignature(batch, section.sectionId, 'CHECKED_BY');
    }

    templateStages[section.sectionId] = current;
    stages.templateStages = templateStages;
    batch.stages = stages;
    batch.markModified('stages');
    await batch.save();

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
      },
      reason: body.reason?.trim() || undefined,
      req,
    });

    res.json(ok(serializeBatch(batch)));
  } catch (err) {
    next(err);
  }
}
