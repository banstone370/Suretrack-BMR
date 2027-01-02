import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { BMRTemplate } from '../models/BMRTemplate.js';
import { BMRTemplateVersion } from '../models/BMRTemplateVersion.js';
import { BMRProductAssignment } from '../models/BMRProductAssignment.js';
import { BMRTemplateApproval } from '../models/BMRTemplateApproval.js';
import { BMRContentBlock } from '../models/BMRContentBlock.js';
import { Product } from '../models/Product.js';
import { Batch } from '../models/Batch.js';
import { Attachment } from '../models/Attachment.js';
import { User } from '../models/User.js';
import { writeAudit } from '../audit/auditLogger.js';
import { AppError, ok } from '../utils/errors.js';
import { verifyPassword } from '../utils/authTokens.js';
import { emptyDocument, normalizeDocument, normalizeElements, normalizeSection } from '../services/bmrDocument.js';
import { propagateBmrTemplateToActiveBatches } from '../services/bmrTemplatePropagation.js';
import { buildBmrComponentWorkbook, safeSheetFilename } from '../services/bmrComponentSheet.js';
import {
  ASSET_URL_PREFIX,
  BMR_ASSET_ROOT,
  renderBmrDocumentPdf,
} from '../pdf/bmrDocumentEngine.js';
import {
  approveBmrTemplateSchema,
  assignBmrTemplateSchema,
  bmrBlockSchema,
  createBmrTemplateSchema,
  duplicateBmrTemplateSchema,
  overrideBmrTemplateSchema,
  previewBmrTemplateSchema,
  publishBmrTemplateSchema,
  rejectBmrTemplateSchema,
  updateBmrBlockSchema,
  updateBmrTemplateSchema,
} from '../validators/bmrTemplateSchemas.js';
import type { IBMRTemplate } from '../models/BMRTemplate.js';
import type { IBMRTemplateVersion } from '../models/BMRTemplateVersion.js';

type AuthUser = NonNullable<Request['user']>;

if (!fs.existsSync(BMR_ASSET_ROOT)) {
  fs.mkdirSync(BMR_ASSET_ROOT, { recursive: true });
}

const assetStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, BMR_ASSET_ROOT),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() === '.jpg' ? '.jpg' : '.png';
    cb(null, `${crypto.randomBytes(16).toString('hex')}${ext}`);
  },
});

export const uploadBmrAsset = multer({
  storage: assetStorage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/png', 'image/jpeg', 'image/jpg'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only PNG and JPEG images are supported for PDF-safe image assets'));
  },
});

const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Administrator',
  PRODUCTION_CHEMIST: 'Production Engineer',
  QC_OFFICER: 'Quality Control Officer',
  PACKING_OPERATOR: 'Packing Operator',
  STERILIZATION_OPERATOR: 'Sterilization Operator',
  QA_APPROVER: 'Quality Assurance / Authorized Signatory',
  DISPATCH_USER: 'Dispatch User',
};

function actorDesignation(user: AuthUser, override?: string): string {
  if (override?.trim()) return override.trim();
  return ROLE_LABELS[user.role] ?? user.role;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function versionSummary(v: Record<string, any> | IBMRTemplateVersion) {
  const src = typeof (v as any).toObject === 'function' ? (v as any).toObject() : v;
  return {
    id: String(src._id ?? src.id),
    version: src.version,
    revisionNo: src.revisionNo,
    issueNo: src.issueNo,
    docId: src.docId,
    effectiveDate: src.effectiveDate,
    status: src.status,
    name: src.name,
    changeNote: src.changeNote,
    createdByName: src.createdByName,
    createdAt: src.createdAt,
    submittedAt: src.submittedAt,
    approvedByName: src.approvedByName,
    approvedAt: src.approvedAt,
    publishedAt: src.publishedAt,
  };
}

function serializeTemplateSummary(
  t: IBMRTemplate,
  assignments: { productIds: string[]; overrides: string[] },
) {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    status: t.status,
    docId: t.docId,
    issueNo: t.issueNo,
    revisionNo: t.revisionNo,
    effectiveDate: t.effectiveDate,
    version: t.version,
    publishedVersionId: t.publishedVersionId ? String(t.publishedVersionId) : undefined,
    approvedVersionId: t.approvedVersionId ? String(t.approvedVersionId) : undefined,
    archivedAt: t.archivedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    sectionCount: Array.isArray((t.document as any)?.sections) ? (t.document as any).sections.length : 0,
    elementCount: countElements((t.document as any)?.sections ?? []),
    assignedProductIds: assignments.productIds,
    assignedCount: assignments.productIds.length,
    overrideProductIds: assignments.overrides,
  };
}

function countElements(sections: any[]): number {
  let n = 0;
  const walk = (els: any[]) => {
    for (const el of els ?? []) {
      n += 1;
      if (el?.type === 'columns') for (const c of el.columns ?? []) walk(c.elements ?? []);
      else if (el?.type === 'container') walk(el.elements ?? []);
    }
  };
  for (const s of sections ?? []) walk(s.elements ?? []);
  return n;
}

async function assignmentsFor(templateIds: string[]) {
  const rows = await BMRProductAssignment.find({ templateId: { $in: templateIds } }).lean();
  const map = new Map<string, { productIds: string[]; overrides: string[] }>();
  for (const id of templateIds) map.set(id, { productIds: [], overrides: [] });
  for (const r of rows) {
    const entry = map.get(String(r.templateId));
    if (!entry) continue;
    entry.productIds.push(String(r.productId));
    if (r.overrideDocument) entry.overrides.push(String(r.productId));
  }
  return map;
}

async function serializeTemplateDetail(t: IBMRTemplate) {
  const [map, versions, approvals, assignments] = await Promise.all([
    assignmentsFor([t.id]),
    BMRTemplateVersion.find({ templateId: t._id }).sort({ version: -1 }).lean(),
    BMRTemplateApproval.find({ templateId: t._id }).sort({ decidedAt: -1 }).limit(100).lean(),
    BMRProductAssignment.find({ templateId: t._id }).lean(),
  ]);
  const assign = map.get(t.id) ?? { productIds: [], overrides: [] };
  return {
    ...serializeTemplateSummary(t, assign),
    document: normalizeDocument(t.document, t.name),
    versions: versions.map(versionSummary),
    approvals: approvals.map((a) => ({
      id: String(a._id),
      version: a.version,
      revisionNo: a.revisionNo,
      action: a.action,
      role: a.role,
      designation: a.designation,
      userName: a.userName,
      employeeId: a.employeeId,
      comment: a.comment,
      statement: a.statement,
      method: a.method,
      decidedAt: a.decidedAt,
    })),
    assignments: assignments.map((a) => ({
      productId: String(a.productId),
      hasOverride: Boolean(a.overrideDocument),
      assignedAt: a.assignedAt,
    })),
  };
}

/** Create a new immutable version snapshot for the template's current state. */
async function snapshotVersion(
  template: IBMRTemplate,
  actor: AuthUser,
  status: IBMRTemplateVersion['status'],
  changeNote?: string,
): Promise<IBMRTemplateVersion> {
  template.version = (template.version ?? 0) + 1;
  const version = await BMRTemplateVersion.create({
    templateId: template._id,
    version: template.version,
    revisionNo: template.revisionNo,
    issueNo: template.issueNo,
    docId: template.docId,
    effectiveDate: template.effectiveDate,
    status,
    name: template.name,
    document: JSON.parse(JSON.stringify(template.document ?? {})),
    changeNote: changeNote?.trim() || undefined,
    createdBy: actor.id,
    createdByName: actor.name,
  });
  return version;
}

async function loadTemplateOrThrow(id: string): Promise<IBMRTemplate> {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid template id');
  const template = await BMRTemplate.findById(id);
  if (!template) throw new AppError(404, 'NOT_FOUND', 'BMR template not found');
  return template;
}

async function loadVersionByNumber(templateId: string, versionParam: string) {
  const versionNo = Number(versionParam);
  if (!Number.isFinite(versionNo)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid version number');
  const version = await BMRTemplateVersion.findOne({ templateId, version: versionNo });
  if (!version) throw new AppError(404, 'NOT_FOUND', 'Template version not found');
  return version;
}

async function verifyUserPassword(user: AuthUser, password: string) {
  const dbUser = await User.findById(user.id);
  if (!dbUser || !dbUser.isActive) throw new AppError(401, 'UNAUTHORIZED', 'User not found');
  const valid = await verifyPassword(password, dbUser.passwordHash);
  if (!valid) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Electronic signature password is incorrect');
  }
  return dbUser;
}

// ---------------------------------------------------------------------------
// Template CRUD
// ---------------------------------------------------------------------------

export async function listBmrTemplates(req: Request, res: Response, next: NextFunction) {
  try {
    const q = String(req.query.q ?? '').trim();
    const status = String(req.query.status ?? '').trim();
    const filter: Record<string, unknown> = {};
    if (status && status !== 'ALL') filter.status = status;
    else if (status !== 'ALL') filter.status = { $ne: 'ARCHIVED' };
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      filter.$or = [{ name: rx }, { docId: rx }, { description: rx }];
    }
    const templates = await BMRTemplate.find(filter).sort({ updatedAt: -1 }).limit(500);
    const map = await assignmentsFor(templates.map((t) => t.id));
    res.json(
      ok(
        templates.map((t) => serializeTemplateSummary(t, map.get(t.id) ?? { productIds: [], overrides: [] })),
      ),
    );
  } catch (err) {
    next(err);
  }
}

export async function getBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function createBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const body = req.body as z.infer<typeof createBmrTemplateSchema>;
    const document = normalizeDocument(body.document ?? emptyDocument(body.name), body.name);
    const issueNo = body.issueNo?.trim() || '01';
    const template = await BMRTemplate.create({
      name: body.name,
      description: body.description || undefined,
      status: 'DRAFT',
      docId: body.docId || undefined,
      issueNo,
      revisionNo: 1,
      effectiveDate: body.effectiveDate || undefined,
      document,
      version: 0,
      createdBy: req.user!.id,
      updatedBy: req.user!.id,
    });
    const version = await snapshotVersion(template, req.user!, 'DRAFT', 'Initial draft');
    template.draftVersionId = version._id as Types.ObjectId;
    await template.save();

    await writeAudit({
      actor: req.user,
      action: 'CREATE_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      newValue: { name: template.name, revisionNo: template.revisionNo, issueNo, version: template.version },
      req,
    });
    res.status(201).json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function updateBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status === 'ARCHIVED') {
      throw new AppError(400, 'INVALID_STATE', 'Archived templates cannot be edited. Restore it first.');
    }
    const body = req.body as z.infer<typeof updateBmrTemplateSchema>;
    const previousDocument = JSON.parse(JSON.stringify(template.document ?? {}));
    const oldState = {
      name: template.name,
      docId: template.docId,
      issueNo: template.issueNo,
      effectiveDate: template.effectiveDate,
      status: template.status,
      revisionNo: template.revisionNo,
      version: template.version,
    };

    // Controlled document: editing an approved/published template starts a new draft revision.
    // The previously published snapshot remains in force for existing and new batches.
    const startingNewRevision = template.status === 'APPROVED' || template.status === 'PUBLISHED';
    if (startingNewRevision) {
      template.revisionNo = (template.revisionNo ?? 1) + 1;
      template.status = 'DRAFT';
      template.draftVersionId = undefined;
      template.approvedVersionId = undefined;
    } else if (template.status === 'IN_REVIEW') {
      template.status = 'DRAFT';
    }

    if (body.name !== undefined) template.name = body.name;
    if (body.description !== undefined) template.description = body.description || undefined;
    if (body.docId !== undefined) template.docId = body.docId || undefined;
    if (body.issueNo !== undefined) template.issueNo = body.issueNo || '01';
    if (body.effectiveDate !== undefined) template.effectiveDate = body.effectiveDate || undefined;
    if (body.document !== undefined) {
      template.document = normalizeDocument(body.document, template.name);
    }
    template.updatedBy = new Types.ObjectId(req.user!.id);
    template.markModified('document');

    // Historical draft snapshots of the same working session are kept but marked superseded.
    await BMRTemplateVersion.updateMany(
      { templateId: template._id, status: { $in: ['DRAFT', 'IN_REVIEW'] } },
      { $set: { status: 'SUPERSEDED' } },
    );
    const version = await snapshotVersion(
      template,
      req.user!,
      'DRAFT',
      body.changeNote || (startingNewRevision ? 'New revision started from controlled template' : 'Draft saved'),
    );
    template.draftVersionId = version._id as Types.ObjectId;
    await template.save();
    const propagatedBatches = await propagateBmrTemplateToActiveBatches(
      template,
      template.document,
      {
        templateName: template.name,
        version: template.version,
        revisionNo: template.revisionNo,
        issueNo: template.issueNo,
        docId: template.docId,
        effectiveDate: template.effectiveDate,
      },
      previousDocument,
    );

    await writeAudit({
      actor: req.user,
      action: startingNewRevision ? 'CREATE_BMR_REVISION' : 'UPDATE_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: oldState,
      newValue: {
        name: template.name,
        docId: template.docId,
        issueNo: template.issueNo,
        effectiveDate: template.effectiveDate,
        status: template.status,
        revisionNo: template.revisionNo,
        version: template.version,
        changeNote: body.changeNote,
        propagatedBatches,
      },
      reason: body.changeNote,
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function deleteBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status !== 'DRAFT' || template.publishedVersionId) {
      throw new AppError(
        400,
        'INVALID_STATE',
        'Only draft templates that have never been published can be deleted. Archive controlled templates instead.',
      );
    }
    await Promise.all([
      BMRTemplateVersion.deleteMany({ templateId: template._id }),
      BMRTemplateApproval.deleteMany({ templateId: template._id }),
      BMRProductAssignment.deleteMany({ templateId: template._id }),
      Product.updateMany({ bmrTemplateId: template._id }, { $unset: { bmrTemplateId: 1 } }),
    ]);
    await template.deleteOne();
    await writeAudit({
      actor: req.user,
      action: 'DELETE_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: String(template._id),
      oldValue: { name: template.name, revisionNo: template.revisionNo, status: 'DRAFT' },
      req,
    });
    res.json(ok({ id: String(template._id), deleted: true }));
  } catch (err) {
    next(err);
  }
}

export async function duplicateBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const source = await loadTemplateOrThrow(req.params.id);
    const body = req.body as z.infer<typeof duplicateBmrTemplateSchema>;
    const document = normalizeDocument(source.document, source.name);
    const template = await BMRTemplate.create({
      name: body.name?.trim() || `${source.name} (Copy)`,
      description: source.description,
      status: 'DRAFT',
      docId: source.docId,
      issueNo: source.issueNo || '01',
      revisionNo: 1,
      effectiveDate: undefined,
      document,
      version: 0,
      sourceTemplateId: source._id,
      createdBy: req.user!.id,
      updatedBy: req.user!.id,
    });
    const version = await snapshotVersion(template, req.user!, 'DRAFT', `Duplicated from ${source.name}`);
    template.draftVersionId = version._id as Types.ObjectId;
    await template.save();
    await writeAudit({
      actor: req.user,
      action: 'DUPLICATE_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      newValue: { name: template.name, sourceTemplateId: source.id },
      req,
    });
    res.status(201).json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function archiveBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status === 'ARCHIVED') throw new AppError(400, 'INVALID_STATE', 'Template is already archived');
    const prevStatus = template.status;
    if (prevStatus === 'DRAFT' || prevStatus === 'IN_REVIEW') {
      await BMRTemplateVersion.updateMany(
        { templateId: template._id, status: { $in: ['DRAFT', 'IN_REVIEW'] } },
        { $set: { status: 'SUPERSEDED' } },
      );
    }
    template.status = 'ARCHIVED';
    template.archivedAt = new Date();
    template.previousStatus = prevStatus;
    await template.save();

    // Unassign archived templates so new batches never pick them.
    await BMRProductAssignment.deleteMany({ templateId: template._id });
    await Product.updateMany({ bmrTemplateId: template._id }, { $unset: { bmrTemplateId: 1 } });

    await BMRTemplateApproval.create({
      templateId: template._id,
      version: template.version,
      revisionNo: template.revisionNo,
      action: 'ARCHIVE',
      userId: req.user!.id,
      userName: req.user!.name,
      employeeId: req.user!.employeeId,
      designation: actorDesignation(req.user!),
      statement: `Archived template (previous status: ${prevStatus})`,
      method: 'SYSTEM',
    });
    await writeAudit({
      actor: req.user,
      action: 'ARCHIVE_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: { status: prevStatus },
      newValue: { status: 'ARCHIVED' },
      reason: (req.body as { reason?: string })?.reason,
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function restoreBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status !== 'ARCHIVED') throw new AppError(400, 'INVALID_STATE', 'Only archived templates can be restored');
    const previous = ((template as any).previousStatus as string) || (template.publishedVersionId ? 'PUBLISHED' : 'DRAFT');
    template.status = previous === 'PUBLISHED' || previous === 'APPROVED' ? previous : 'DRAFT';
    template.archivedAt = undefined;
    await template.save();
    await writeAudit({
      actor: req.user,
      action: 'RESTORE_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: { status: 'ARCHIVED' },
      newValue: { status: template.status },
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Lifecycle: submit -> review -> approved -> published
// ---------------------------------------------------------------------------

export async function submitBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status !== 'DRAFT') {
      throw new AppError(400, 'INVALID_STATE', 'Only draft templates can be submitted for review');
    }
    const sections = ((template.document as any)?.sections ?? []) as any[];
    if (!Array.isArray(sections) || sections.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Add at least one section before submitting for review');
    }
    const note = String((req.body as { changeNote?: string })?.changeNote ?? '').trim();
    template.status = 'IN_REVIEW';
    template.updatedBy = new Types.ObjectId(req.user!.id);
    await BMRTemplateVersion.updateMany(
      { templateId: template._id, status: { $in: ['DRAFT', 'IN_REVIEW'] } },
      { $set: { status: 'SUPERSEDED' } },
    );
    const version = await snapshotVersion(template, req.user!, 'IN_REVIEW', note || 'Submitted for review');
    version.submittedBy = new Types.ObjectId(req.user!.id);
    version.submittedAt = new Date();
    await version.save();
    template.draftVersionId = version._id as Types.ObjectId;
    await template.save();

    await BMRTemplateApproval.create({
      templateId: template._id,
      versionId: version._id,
      version: version.version,
      revisionNo: template.revisionNo,
      action: 'SUBMIT_REVIEW',
      userId: req.user!.id,
      userName: req.user!.name,
      employeeId: req.user!.employeeId,
      designation: actorDesignation(req.user!),
      comment: note || undefined,
      statement: 'Submitted BMR template for review and approval',
      method: 'SYSTEM',
    });
    await writeAudit({
      actor: req.user,
      action: 'SUBMIT_BMR_TEMPLATE_REVIEW',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: { status: 'DRAFT' },
      newValue: { status: 'IN_REVIEW', revisionNo: template.revisionNo, version: template.version },
      reason: note || undefined,
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function approveBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status !== 'IN_REVIEW') {
      throw new AppError(400, 'INVALID_STATE', 'Only templates in review can be approved');
    }
    const body = req.body as z.infer<typeof approveBmrTemplateSchema>;
    const dbUser = await verifyUserPassword(req.user!, body.password);
    const version = await BMRTemplateVersion.findOne({
      templateId: template._id,
      version: template.version,
    });
    if (!version) throw new AppError(400, 'INVALID_STATE', 'Review snapshot not found');

    const statement =
      body.statement?.trim() ||
      `I approve revision ${template.revisionNo} of ${template.name} for controlled use.`;
    version.status = 'APPROVED';
    version.approvedBy = dbUser._id as Types.ObjectId;
    version.approvedByName = dbUser.name;
    version.approvedAt = new Date();
    await version.save();

    template.status = 'APPROVED';
    template.approvedVersionId = version._id as Types.ObjectId;
    await template.save();

    await BMRTemplateApproval.create({
      templateId: template._id,
      versionId: version._id,
      version: version.version,
      revisionNo: template.revisionNo,
      action: 'APPROVE',
      role: dbUser.role,
      designation: actorDesignation(req.user!, body.designation),
      userId: dbUser._id,
      userName: dbUser.name,
      employeeId: dbUser.employeeId,
      comment: body.comment?.trim() || undefined,
      statement,
      method: 'PASSWORD',
    });
    await writeAudit({
      actor: req.user,
      action: 'APPROVE_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: { status: 'IN_REVIEW' },
      newValue: { status: 'APPROVED', revisionNo: template.revisionNo, version: template.version },
      reason: body.comment?.trim() || statement,
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function rejectBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status !== 'IN_REVIEW') {
      throw new AppError(400, 'INVALID_STATE', 'Only templates in review can be rejected');
    }
    const body = req.body as z.infer<typeof rejectBmrTemplateSchema>;
    await BMRTemplateVersion.updateMany(
      { templateId: template._id, status: 'IN_REVIEW' },
      { $set: { status: 'SUPERSEDED' } },
    );
    template.status = 'DRAFT';
    await template.save();
    await BMRTemplateApproval.create({
      templateId: template._id,
      version: template.version,
      revisionNo: template.revisionNo,
      action: 'REJECT',
      role: req.user!.role,
      designation: actorDesignation(req.user!),
      userId: req.user!.id,
      userName: req.user!.name,
      employeeId: req.user!.employeeId,
      comment: body.reason,
      statement: 'Returned template to draft',
      method: 'SYSTEM',
    });
    await writeAudit({
      actor: req.user,
      action: 'REJECT_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: { status: 'IN_REVIEW' },
      newValue: { status: 'DRAFT' },
      reason: body.reason,
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function publishBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status !== 'APPROVED') {
      throw new AppError(400, 'INVALID_STATE', 'Only approved templates can be published');
    }
    const body = req.body as z.infer<typeof publishBmrTemplateSchema>;
    const version = await BMRTemplateVersion.findOne({
      templateId: template._id,
      version: template.version,
      status: 'APPROVED',
    });
    if (!version) throw new AppError(400, 'INVALID_STATE', 'Approved snapshot not found');

    const effectiveDate =
      body.effectiveDate || template.effectiveDate || new Date().toISOString().slice(0, 10);
    const issueNo = body.issueNo?.trim() || template.issueNo || '01';

    // Supersede older published snapshots of the same template.
    await BMRTemplateVersion.updateMany(
      { templateId: template._id, status: 'PUBLISHED', _id: { $ne: version._id } },
      { $set: { status: 'SUPERSEDED' } },
    );
    version.status = 'PUBLISHED';
    version.effectiveDate = effectiveDate;
    version.issueNo = issueNo;
    version.publishedBy = new Types.ObjectId(req.user!.id);
    version.publishedAt = new Date();
    await version.save();

    template.status = 'PUBLISHED';
    template.effectiveDate = effectiveDate;
    template.issueNo = issueNo;
    template.publishedVersionId = version._id as Types.ObjectId;
    template.approvedVersionId = undefined;
    template.updatedBy = new Types.ObjectId(req.user!.id);
    await template.save();
    const propagatedBatches = await propagateBmrTemplateToActiveBatches(
      template,
      version.document ?? template.document,
      {
        templateName: template.name,
        version: version.version,
        revisionNo: version.revisionNo ?? template.revisionNo,
        issueNo,
        docId: version.docId ?? template.docId,
        effectiveDate,
      },
    );

    await BMRTemplateApproval.create({
      templateId: template._id,
      versionId: version._id,
      version: version.version,
      revisionNo: template.revisionNo,
      action: 'PUBLISH',
      role: req.user!.role,
      designation: actorDesignation(req.user!),
      userId: req.user!.id,
      userName: req.user!.name,
      employeeId: req.user!.employeeId,
      statement: `Published revision ${template.revisionNo}, issue ${issueNo}, effective ${effectiveDate}`,
      comment: body.effectiveDate ? 'Effective date set at publication' : undefined,
      method: 'SYSTEM',
    });
    await writeAudit({
      actor: req.user,
      action: 'PUBLISH_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: { status: 'APPROVED' },
      newValue: { status: 'PUBLISHED', revisionNo: template.revisionNo, issueNo, effectiveDate, version: template.version },
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Versions, activity, preview
// ---------------------------------------------------------------------------

export async function listBmrTemplateVersions(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    const versions = await BMRTemplateVersion.find({ templateId: template._id }).sort({ version: -1 }).lean();
    res.json(ok(versions.map(versionSummary)));
  } catch (err) {
    next(err);
  }
}

export async function getBmrTemplateVersion(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    const version = await loadVersionByNumber(template.id, req.params.version);
    res.json(ok({ ...versionSummary(version), document: normalizeDocument(version.document, version.name) }));
  } catch (err) {
    next(err);
  }
}

export async function restoreBmrTemplateVersion(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status === 'ARCHIVED') throw new AppError(400, 'INVALID_STATE', 'Restore the template from archive first');
    const version = await loadVersionByNumber(template.id, req.params.version);
    if (template.publishedVersionId && String(template.publishedVersionId) === String(version._id)) {
      throw new AppError(400, 'INVALID_STATE', 'This version is already the published revision');
    }
    const body = (req.body ?? {}) as { changeNote?: string };
    const oldState = { revisionNo: template.revisionNo, version: template.version, status: template.status };
    const controlled = template.status === 'APPROVED' || template.status === 'PUBLISHED';
    if (controlled) {
      template.revisionNo = (template.revisionNo ?? 1) + 1;
      template.approvedVersionId = undefined;
    }
    template.status = 'DRAFT';
    template.document = normalizeDocument(version.document, version.name);
    template.markModified('document');
    await BMRTemplateVersion.updateMany(
      { templateId: template._id, status: { $in: ['DRAFT', 'IN_REVIEW'] } },
      { $set: { status: 'SUPERSEDED' } },
    );
    const next = await snapshotVersion(
      template,
      req.user!,
      'DRAFT',
      body.changeNote?.trim() || `Restored from version ${version.version} (revision ${version.revisionNo})`,
    );
    template.draftVersionId = next._id as Types.ObjectId;
    template.updatedBy = new Types.ObjectId(req.user!.id);
    await template.save();

    await BMRTemplateApproval.create({
      templateId: template._id,
      versionId: next._id,
      version: next.version,
      revisionNo: template.revisionNo,
      action: 'RESTORE',
      role: req.user!.role,
      designation: actorDesignation(req.user!),
      userId: req.user!.id,
      userName: req.user!.name,
      employeeId: req.user!.employeeId,
      statement: `Restored document from version ${version.version} (revision ${version.revisionNo}) into draft revision ${template.revisionNo}`,
      method: 'SYSTEM',
    });
    await writeAudit({
      actor: req.user,
      action: 'RESTORE_BMR_VERSION',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: oldState,
      newValue: { revisionNo: template.revisionNo, version: template.version, status: 'DRAFT', restoredFromVersion: version.version },
      reason: body.changeNote?.trim() || `Restored version ${version.version}`,
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

export async function getBmrTemplateActivity(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    const { AuditLog } = await import('../models/AuditLog.js');
    const logs = await AuditLog.find({
      entityType: 'BMRTemplate',
      entityId: template._id,
    })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    res.json(
      ok(
        logs.map((l) => ({
          id: String(l._id),
          action: l.action,
          actorName: l.actorName,
          actorEmployeeId: l.actorEmployeeId,
          oldValue: l.oldValue,
          newValue: l.newValue,
          reason: l.reason,
          createdAt: l.createdAt,
        })),
      ),
    );
  } catch (err) {
    next(err);
  }
}

export async function previewBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    const body = (req.body ?? {}) as z.infer<typeof previewBmrTemplateSchema>;
    const document =
      body.document !== undefined ? normalizeDocument(body.document, template.name) : normalizeDocument(template.document, template.name);

    let result;
    if (body.batchId && Types.ObjectId.isValid(body.batchId)) {
      const batch = await Batch.findById(body.batchId);
      if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
      const product = await Product.findById(batch.productId);
      const attachments = await Attachment.find({ batchId: batch._id }).sort({ createdAt: 1 }).lean();
      const snap = (batch.bmrTemplateSnapshot ?? {}) as Record<string, any>;
      result = await renderBmrDocumentPdf({
        document,
        template: {
          name: template.name,
          docId: snap.docId ?? template.docId,
          issueNo: snap.issueNo ?? template.issueNo,
          revisionNo: snap.revisionNo ?? template.revisionNo,
          effectiveDate: snap.effectiveDate ?? template.effectiveDate,
        },
        batch: batch.toObject() as Record<string, any>,
        product: product ? (product.toObject() as Record<string, any>) : null,
        data: (batch.bmrData ?? {}) as Record<string, any>,
        attachments: attachments as Array<Record<string, any>>,
        sample: false,
      });
    } else {
      result = await renderBmrDocumentPdf({
        document,
        template: {
          name: template.name,
          docId: template.docId,
          issueNo: template.issueNo,
          revisionNo: template.revisionNo,
          effectiveDate: template.effectiveDate,
          version: template.version,
        },
        sample: true,
      });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(result.buffer.length));
    res.setHeader('Content-Disposition', 'inline; filename="BMR-template-preview.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.end(result.buffer);
  } catch (err) {
    next(err);
  }
}

export async function downloadBmrComponentSheet(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    const body = (req.body ?? {}) as { document?: unknown; version?: string | number };
    let rawDocument: unknown = template.document;
    let versionNo = template.version;
    let revisionNo = template.revisionNo;
    let issueNo = template.issueNo;
    let docId = template.docId;
    let effectiveDate: unknown = template.effectiveDate;
    if (body.document !== undefined) {
      rawDocument = body.document;
    } else if (body.version !== undefined && body.version !== null && String(body.version) !== '') {
      const version = await loadVersionByNumber(template.id, String(body.version));
      rawDocument = version.document;
      versionNo = version.version;
      revisionNo = version.revisionNo;
      issueNo = version.issueNo;
      docId = version.docId;
      effectiveDate = version.effectiveDate;
    }
    const document = normalizeDocument(rawDocument, template.name);
    const buffer = buildBmrComponentWorkbook(
      {
        name: template.name,
        description: template.description,
        docId,
        issueNo,
        revisionNo,
        effectiveDate: effectiveDate ? String(effectiveDate) : undefined,
        status: template.status,
        version: versionNo,
      },
      document,
    );
    const filename = safeSheetFilename(template.name);
    const encodedFilename = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="bmr-template-components.xlsx"; filename*=UTF-8''${encodedFilename}`,
    );
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.end(buffer);
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Assignment
// ---------------------------------------------------------------------------

export async function assignBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    if (template.status === 'ARCHIVED') {
      throw new AppError(400, 'INVALID_STATE', 'Archived templates cannot be assigned');
    }
    if (template.status !== 'PUBLISHED' && template.status !== 'APPROVED') {
      throw new AppError(400, 'INVALID_STATE', 'Only approved or published templates can be assigned to products');
    }
    const body = req.body as z.infer<typeof assignBmrTemplateSchema>;
    const ids = Array.from(new Set(body.productIds.filter((id) => Types.ObjectId.isValid(id))));
    if (ids.length === 0) throw new AppError(400, 'VALIDATION_ERROR', 'No valid product ids supplied');
    const products = await Product.find({ _id: { $in: ids }, isActive: true }).select('_id name catalogueNo').lean();
    const validIds = products.map((p) => String(p._id));
    if (validIds.length === 0) throw new AppError(404, 'NOT_FOUND', 'No active products found for the supplied ids');

    // One controlled template per product: remove other template assignments first.
    await BMRProductAssignment.deleteMany({ productId: { $in: validIds }, templateId: { $ne: template._id } });
    for (const productId of validIds) {
      const existing = await BMRProductAssignment.findOne({ productId, templateId: template._id });
      if (existing) {
        existing.assignedBy = new Types.ObjectId(req.user!.id);
        existing.assignedAt = new Date();
        await existing.save();
      } else {
        await BMRProductAssignment.create({
          templateId: template._id,
          productId,
          assignedBy: req.user!.id,
          assignedAt: new Date(),
        });
      }
    }
    await Product.updateMany({ _id: { $in: validIds } }, { $set: { bmrTemplateId: template._id } });

    await writeAudit({
      actor: req.user,
      action: 'ASSIGN_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      newValue: {
        productIds: validIds,
        products: products.map((p) => ({ id: String(p._id), name: p.name, catalogueNo: p.catalogueNo })),
      },
      req,
    });
    res.json(ok({ templateId: template.id, assignedProductIds: validIds, detail: await serializeTemplateDetail(template) }));
  } catch (err) {
    next(err);
  }
}

export async function unassignBmrTemplate(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    const body = req.body as z.infer<typeof assignBmrTemplateSchema>;
    const ids = Array.from(new Set(body.productIds.filter((id) => Types.ObjectId.isValid(id))));
    await BMRProductAssignment.deleteMany({ templateId: template._id, productId: { $in: ids } });
    await Product.updateMany(
      { _id: { $in: ids }, bmrTemplateId: template._id },
      { $unset: { bmrTemplateId: 1 } },
    );
    await writeAudit({
      actor: req.user,
      action: 'UNASSIGN_BMR_TEMPLATE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: { productIds: ids },
      req,
    });
    res.json(ok({ templateId: template.id, unassignedProductIds: ids, detail: await serializeTemplateDetail(template) }));
  } catch (err) {
    next(err);
  }
}

export async function setBmrProductOverride(req: Request, res: Response, next: NextFunction) {
  try {
    const template = await loadTemplateOrThrow(req.params.id);
    const productId = req.params.productId;
    if (!Types.ObjectId.isValid(productId)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid product id');
    const assignment = await BMRProductAssignment.findOne({ templateId: template._id, productId });
    if (!assignment) throw new AppError(404, 'NOT_FOUND', 'Product is not assigned to this template');
    const body = req.body as z.infer<typeof overrideBmrTemplateSchema>;
    const old = assignment.overrideDocument ? 'override present' : 'no override';
    if (body.overrideDocument === null || body.overrideDocument === undefined) {
      assignment.overrideDocument = undefined;
    } else {
      assignment.overrideDocument = normalizeDocument(body.overrideDocument, `${template.name} - product override`);
    }
    assignment.markModified('overrideDocument');
    await assignment.save();
    await writeAudit({
      actor: req.user,
      action: 'SET_BMR_PRODUCT_OVERRIDE',
      entityType: 'BMRTemplate',
      entityId: template.id,
      oldValue: old,
      newValue: assignment.overrideDocument ? 'override present' : 'no override',
      reason: (req.body as { reason?: string })?.reason,
      req,
    });
    res.json(ok(await serializeTemplateDetail(template)));
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Reusable blocks
// ---------------------------------------------------------------------------

export async function listBmrBlocks(_req: Request, res: Response, next: NextFunction) {
  try {
    const blocks = await BMRContentBlock.find({}).sort({ updatedAt: -1 }).limit(500);
    res.json(
      ok(
        blocks.map((b) => ({
          id: b.id,
          name: b.name,
          description: b.description,
          kind: b.kind,
          content: b.content,
          createdByName: b.createdByName,
          createdAt: b.createdAt,
          updatedAt: b.updatedAt,
        })),
      ),
    );
  } catch (err) {
    next(err);
  }
}

export async function createBmrBlock(req: Request, res: Response, next: NextFunction) {
  try {
    const body = req.body as z.infer<typeof bmrBlockSchema>;
    let content: Record<string, any>;
    if (body.kind === 'SECTION') {
      content = normalizeSection(body.content, 0);
    } else {
      const src = body.content as Record<string, any>;
      const elements = Array.isArray(src?.elements) ? normalizeElements(src.elements) : normalizeElements([body.content]);
      if (elements.length === 0) throw new AppError(400, 'VALIDATION_ERROR', 'Block contains no valid elements');
      content = { elements };
    }
    const block = await BMRContentBlock.create({
      name: body.name,
      description: body.description || undefined,
      kind: body.kind,
      content,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
    });
    await writeAudit({
      actor: req.user,
      action: 'CREATE_BMR_BLOCK',
      entityType: 'BMRBlock',
      entityId: block.id,
      newValue: { name: block.name, kind: block.kind },
      req,
    });
    res.status(201).json(ok({ id: block.id, name: block.name, description: block.description, kind: block.kind, content: block.content }));
  } catch (err) {
    next(err);
  }
}

export async function updateBmrBlock(req: Request, res: Response, next: NextFunction) {
  try {
    if (!Types.ObjectId.isValid(req.params.blockId)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid block id');
    const block = await BMRContentBlock.findById(req.params.blockId);
    if (!block) throw new AppError(404, 'NOT_FOUND', 'Reusable block not found');
    const body = req.body as z.infer<typeof updateBmrBlockSchema>;
    if (body.name !== undefined) block.name = body.name;
    if (body.description !== undefined) block.description = body.description || undefined;
    if (body.content !== undefined) {
      if (block.kind === 'SECTION') block.content = normalizeSection(body.content, 0);
      else {
        const src = body.content as Record<string, any>;
        const elements = Array.isArray(src?.elements) ? normalizeElements(src.elements) : normalizeElements([body.content]);
        if (elements.length === 0) throw new AppError(400, 'VALIDATION_ERROR', 'Block contains no valid elements');
        block.content = { elements };
      }
      block.markModified('content');
    }
    await block.save();
    res.json(ok({ id: block.id, name: block.name, description: block.description, kind: block.kind, content: block.content }));
  } catch (err) {
    next(err);
  }
}

export async function deleteBmrBlock(req: Request, res: Response, next: NextFunction) {
  try {
    if (!Types.ObjectId.isValid(req.params.blockId)) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid block id');
    const block = await BMRContentBlock.findByIdAndDelete(req.params.blockId);
    if (!block) throw new AppError(404, 'NOT_FOUND', 'Reusable block not found');
    res.json(ok({ id: req.params.blockId, deleted: true }));
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Assets (template/logo/images)
// ---------------------------------------------------------------------------

export async function uploadBmrAssetHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.file) throw new AppError(400, 'VALIDATION_ERROR', 'Image file is required');
    const url = `${ASSET_URL_PREFIX}${req.file.filename}`;
    res.status(201).json(
      ok({
        id: req.file.filename,
        url,
        name: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size,
      }),
    );
  } catch (err) {
    next(err);
  }
}

export async function serveBmrAsset(req: Request, res: Response, next: NextFunction) {
  try {
    const file = String(req.params.file ?? '');
    if (!/^[a-f0-9]{16,64}\.(png|jpg)$/.test(file)) {
      throw new AppError(404, 'NOT_FOUND', 'Asset not found');
    }
    const full = path.join(BMR_ASSET_ROOT, file);
    if (!fs.existsSync(full)) throw new AppError(404, 'NOT_FOUND', 'Asset not found');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.type(file.endsWith('.png') ? 'image/png' : 'image/jpeg');
    res.sendFile(full);
  } catch (err) {
    next(err);
  }
}
