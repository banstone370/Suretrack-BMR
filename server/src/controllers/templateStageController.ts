import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { Batch, type IBatch } from '../models/Batch.js';
import { User } from '../models/User.js';
import { Product } from '../models/Product.js';
import { resolveBmrTemplateForProduct } from '../services/bmrTemplateService.js';
import { writeAudit } from '../audit/auditLogger.js';
import { batchProgressPercent, buildTimeline } from '../workflow/batchStateMachine.js';
import { makeSignature } from '../workflow/stageConfig.js';
import { templateWorkflow, templateSectionsForBatch } from '../workflow/templateStages.js';
import { hasPermission } from '../workflow/permissions.js';
import { verifyPassword } from '../utils/authTokens.js';
import { AppError, ok } from '../utils/errors.js';
import { BatchStatus } from '../types/enums.js';
import type { AuthUser } from '../types/express.js';

const LOCKED = new Set<string>([
  BatchStatus.RELEASED,
  BatchStatus.DISPATCHED,
  BatchStatus.CANCELLED,
  BatchStatus.ARCHIVED,
  BatchStatus.REJECTED,
]);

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
 * Save optional partial BMR data for one section and/or mark the section's
 * process stage complete (requires electronic signature) or open it again.
 */
export async function updateTemplateStage(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await loadBatch(req.params.batchId);
    const section = findSection(batch, req.params.sectionId);
    if (!section) throw new AppError(404, 'NOT_FOUND', 'Template stage not found for this batch');
    if (!hasPermission(req.user!.role, 'batches:edit_production') && !hasPermission(req.user!.role, 'products:manage')) {
      throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
    }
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

    const stages = { ...((batch.stages ?? {}) as Record<string, any>) };
    const templateStages = { ...((stages.templateStages ?? {}) as Record<string, any>) };
    const current = { ...(templateStages[section.sectionId] ?? { lockState: 'OPEN' }) };
    const oldStage = { ...current };
    const oldData = batch.bmrData ?? {};
    const oldStatus = current.lockState;

    if (body.data !== undefined) {
      batch.bmrData = { ...(batch.bmrData ?? {}), ...body.data };
      batch.markModified('bmrData');
    }

    if (body.completed === true) {
      await verifyESign(req.user!, String(body.signature?.password ?? ''));
      const signature = makeSignature(
        req.user!,
        body.signature?.statement?.trim() ||
          `I confirm that section "${section.title}" has been completed and its entries are accurate.`,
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
