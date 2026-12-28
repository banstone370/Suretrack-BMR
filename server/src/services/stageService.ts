import { Request } from 'express';
import { Types } from 'mongoose';
import { writeAudit } from '../audit/auditLogger.js';
import { Batch, IBatch } from '../models/Batch.js';
import { EtoCartridge } from '../models/EtoCartridge.js';
import { FinishedGood } from '../models/FinishedGood.js';
import { Product } from '../models/Product.js';
import { User } from '../models/User.js';
import {
  BatchStatus,
  CheckResult,
  ProcessStatus,
  RecordLockState,
  TestResult,
} from '../types/enums.js';
import { AuthUser } from '../types/express.js';
import { AppError } from '../utils/errors.js';
import { verifyPassword } from '../utils/authTokens.js';
import { addMonths } from '../utils/batchNo.js';
import { hasPermission } from '../workflow/permissions.js';
import {
  getStageDef,
  isStageLocked,
  makeSignature,
  StageSlug,
} from '../workflow/stageConfig.js';
import {
  batchProgressPercent,
  buildTimeline,
} from '../workflow/batchStateMachine.js';
import { templateWorkflow } from '../workflow/templateStages.js';
import { effectiveStock } from './etoStockService.js';

function serializeBatch(batch: IBatch) {
  const obj = batch.toObject();
  const workflow = templateWorkflow(batch);
  return {
    ...obj,
    id: batch.id,
    progressPercent:
      workflow.progressPercent !== null
        ? workflow.progressPercent
        : batchProgressPercent(batch.status),
    timeline: workflow.timeline.length > 0 ? workflow.timeline : buildTimeline(batch.status),
    processStages: workflow.processStages,
    templateStagesEnabled: workflow.templateStagesEnabled,
  };
}

async function loadBatch(batchId: string) {
  if (!Types.ObjectId.isValid(batchId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid batch id');
  }
  const batch = await Batch.findById(batchId);
  if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
  return batch;
}

async function verifyESign(user: AuthUser, password: string) {
  const dbUser = await User.findById(user.id);
  if (!dbUser || !dbUser.isActive) {
    throw new AppError(401, 'UNAUTHORIZED', 'User not found');
  }
  const ok = await verifyPassword(password, dbUser.passwordHash);
  if (!ok) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Electronic signature password is incorrect');
  }
}

function getStageData(batch: IBatch, field: string): Record<string, unknown> {
  const stages = (batch.stages ?? {}) as Record<string, Record<string, unknown>>;
  return { ...(stages[field] ?? {}) };
}

function setStageData(batch: IBatch, field: string, data: Record<string, unknown>) {
  const stages = {
    ...((batch.stages ?? {}) as Record<string, unknown>),
    [field]: data,
  };
  batch.stages = stages;
  batch.markModified('stages');
}

function transition(
  batch: IBatch,
  next: BatchStatus,
  user: AuthUser,
  reason: string,
) {
  batch.statusHistory.push({
    status: next,
    at: new Date(),
    by: new Types.ObjectId(user.id),
    reason,
  });
  batch.status = next;
  void import('./notificationService.js').then(({ notifyStatusChange }) =>
    notifyStatusChange({
      batchId: batch.id,
      batchNo: batch.batchNo,
      status: next,
    }).catch(() => undefined),
  );
}

function isTemplateV2(batch: IBatch): boolean {
  return Boolean((batch.processParamsSnapshot as Record<string, unknown> | undefined)?.docId);
}

function validateRmQcPayload(payload: Record<string, unknown>, isV2: boolean) {
  const checks = payload.checks;
  if (!Array.isArray(checks)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'QC check rows are required');
  }
  if (!isV2 && checks.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'At least one QC check row is required');
  }
  for (const row of checks) {
    const r = row as Record<string, unknown>;
    if (!r.process) throw new AppError(400, 'VALIDATION_ERROR', 'Process name required');
    if (!r.result || !['PASS', 'FAIL', 'NA'].includes(String(r.result))) {
      throw new AppError(400, 'VALIDATION_ERROR', `Result required for ${r.process}`);
    }
  }
}

function validateConsumptionPayload(payload: Record<string, unknown>, isV2: boolean) {
  const lines = payload.lines;
  if (!Array.isArray(lines)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Consumption lines are required');
  }
  if (!isV2 && lines.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'At least one consumption line is required');
  }
  for (const line of lines) {
    const l = line as Record<string, unknown>;
    if (!l.rawMaterialName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Raw material name is required');
    }
    if (!l.supplierBatchNo) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Supplier batch no. is required');
    }
    const qty = Number(l.quantityWithdrawn);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Quantity withdrawn must be > 0');
    }
  }
}

function validateManufacturingPayload(
  payload: Record<string, unknown>,
  isV2: boolean,
  forSubmit: boolean,
) {
  if (!isV2) {
    if (!forSubmit) return;
    if (!payload.processDate) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Process date is required');
    }
    if (!payload.startTime || !payload.endTime) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Start and end time are required');
    }
    return;
  }
  const steps = payload.steps;
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Manufacturing steps are required');
  }
  if (!forSubmit) return;
  for (const step of steps) {
    const s = step as Record<string, unknown>;
    if (!s.processDate) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Process date is required for step: ${s.step ?? ''}`,
      );
    }
    if (!s.startTime || !s.endTime) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Start and end time are required for step: ${s.step ?? ''}`,
      );
    }
  }
}

function validateIpqcPayload(payload: Record<string, unknown>, isV2: boolean) {
  if (isV2 && Array.isArray(payload.checks)) {
    for (const row of payload.checks) {
      const r = row as Record<string, unknown>;
      if (!r.result || !['PASS', 'FAIL', 'NA'].includes(String(r.result))) {
        throw new AppError(400, 'VALIDATION_ERROR', `Result required for ${r.check}`);
      }
    }
  }
  if (!['PASS', 'FAIL', 'NA'].includes(String(payload.result ?? ''))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Overall result (PASS/FAIL/NA) is required');
  }
}

function validateVisualPayload(payload: Record<string, unknown>) {
  const unitsChecked = Number(payload.unitsChecked);
  const particlesFound = Number(payload.particlesFound);
  if (!Number.isFinite(unitsChecked) || unitsChecked < 0 || !Number.isInteger(unitsChecked)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Units checked must be a non-negative integer');
  }
  if (!Number.isFinite(particlesFound) || particlesFound < 0 || !Number.isInteger(particlesFound)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Particles found must be a non-negative integer');
  }
  if (particlesFound > unitsChecked) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Particles found cannot exceed units checked',
    );
  }
  if (!payload.inspectionDate) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Inspection date is required');
  }
}

function normalizeVisual(payload: Record<string, unknown>) {
  const unitsChecked = Number(payload.unitsChecked) || 0;
  const particlesFound = Number(payload.particlesFound) || 0;
  return {
    ...payload,
    unitsChecked,
    particlesFound,
    particlesFoundPercent:
      unitsChecked === 0 ? 0 : Number(((particlesFound / unitsChecked) * 100).toFixed(2)),
  };
}

function normalizePacking(payload: Record<string, unknown>) {
  const pouchesTaken = Number(payload.pouchesTaken) || 0;
  const pouchesDamaged = Number(payload.pouchesDamaged) || 0;
  const devicesPacked = Number(payload.devicesPacked) || 0;
  return {
    ...payload,
    pouchesTaken,
    pouchesDamaged,
    devicesPacked,
    goodPouches: pouchesTaken - pouchesDamaged,
  };
}

function validatePackingPayload(payload: Record<string, unknown>) {
  const pouchesTaken = Number(payload.pouchesTaken);
  const pouchesDamaged = Number(payload.pouchesDamaged);
  const devicesPacked = Number(payload.devicesPacked);
  if (!Number.isFinite(pouchesTaken) || pouchesTaken < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Pouches taken must be ≥ 0');
  }
  if (!Number.isFinite(pouchesDamaged) || pouchesDamaged < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Pouches damaged must be ≥ 0');
  }
  if (pouchesDamaged > pouchesTaken) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Damaged pouches cannot exceed pouches taken');
  }
  if (!Number.isFinite(devicesPacked) || devicesPacked < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Devices packed must be ≥ 0');
  }
  if (!payload.packingDate) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Packing date is required');
  }
}

function validateSealingPayload(
  payload: Record<string, unknown>,
  isV2: boolean,
  forSubmit: boolean,
) {
  if (!forSubmit) return;
  if (isV2 && Array.isArray(payload.modes) && payload.modes.length > 0) {
    for (const mode of payload.modes) {
      const m = mode as Record<string, unknown>;
      if (m.actualTemperatureC === undefined || m.actualTemperatureC === null) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Actual sealing temperature is required for ${m.mode} mode`,
        );
      }
      const devicesSealed = Number(m.devicesSealed);
      if (!Number.isFinite(devicesSealed) || devicesSealed < 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Devices sealed must be ≥ 0 for ${m.mode} mode`,
        );
      }
      if (!m.sealingDate || !m.startTime || !m.endTime) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Sealing date, start and end time are required for ${m.mode} mode`,
        );
      }
    }
    return;
  }
  if (payload.actualTemperatureC === undefined || payload.actualTemperatureC === null) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Actual sealing temperature is required');
  }
  const devicesSealed = Number(payload.devicesSealed);
  if (!Number.isFinite(devicesSealed) || devicesSealed < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Devices sealed must be ≥ 0');
  }
  if (!payload.sealingDate || !payload.startTime || !payload.endTime) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Sealing date, start and end time are required');
  }
}

function validateSterilizationPayload(payload: Record<string, unknown>, forSubmit: boolean) {
  if (!forSubmit) return;
  if (!payload.quantity || Number(payload.quantity) <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Quantity is required');
  }
  if (!payload.startDate || !payload.startTime || !payload.endDate || !payload.endTime) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Start/end date and time are required');
  }
  const startAt = new Date(String(payload.startDate));
  const [sh, sm] = String(payload.startTime).split(':').map(Number);
  startAt.setHours(sh || 0, sm || 0, 0, 0);
  const endAt = new Date(String(payload.endDate));
  const [eh, em] = String(payload.endTime).split(':').map(Number);
  endAt.setHours(eh || 0, em || 0, 0, 0);
  if (endAt < startAt) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'End date/time cannot be before the start date/time',
    );
  }
  if (!payload.etoCartridgeId && !payload.cartridgeBatchNo) {
    throw new AppError(400, 'VALIDATION_ERROR', 'ETO cartridge selection is required');
  }
}

function validateLabellingImage(payload: Record<string, unknown>) {
  const image = payload.labelImage;
  if (image === undefined || image === null || image === '') return;
  if (typeof image !== 'string' || !/^data:image\/(png|jpeg);base64,/.test(image)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Label image must be a PNG or JPEG');
  }
  if (image.length > 4_000_000) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Label image is too large (max ~2.5 MB)');
  }
}

function validateLabellingPayload(payload: Record<string, unknown>) {
  const labelsPrinted = Number(payload.labelsPrinted);
  const labelsUsed = Number(payload.labelsUsed);
  const labelsDestroyed = Number(payload.labelsDestroyed);
  const devicesLabelled = Number(payload.devicesLabelled);
  for (const [name, value] of [
    ['Labels printed', labelsPrinted],
    ['Labels used', labelsUsed],
    ['Labels destroyed', labelsDestroyed],
    ['Devices labelled', devicesLabelled],
  ] as const) {
    if (!Number.isFinite(value) || value < 0) {
      throw new AppError(400, 'VALIDATION_ERROR', `${name} must be ≥ 0`);
    }
  }
  if (labelsUsed > labelsPrinted && !String(payload.overrideReason ?? '').trim()) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Labels used cannot exceed labels printed without an override reason',
    );
  }
  if (!payload.doneOn) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Done on date is required');
  }
}

function validateLabTestPayload(payload: Record<string, unknown>, label: string) {
  if (!payload.testDate && !payload.doneOn) {
    throw new AppError(400, 'VALIDATION_ERROR', `${label} date is required`);
  }
  if (!String(payload.reportNo ?? '').trim()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Report number is required');
  }
  const result = String(payload.result ?? '');
  if (result !== TestResult.PASS && result !== TestResult.FAIL) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Result must be PASS or FAIL');
  }
  if (!payload.reportingDate) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Reporting date is required');
  }
  if (!payload.startTime || !payload.endTime) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Start and end time are required');
  }
}

function validateQaPayload(payload: Record<string, unknown>, forSubmit: boolean) {
  if (forSubmit && !String(payload.reviewNotes ?? '').trim()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'QA review notes are required');
  }
}

function validateFinishedGoodsPayload(payload: Record<string, unknown>, forSubmit: boolean) {
  if (!forSubmit) return;
  const quantity = Number(payload.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Finished product quantity must be > 0');
  }
  if (!payload.transferDate) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Transfer date is required');
  }
}

function computeExpectedEnd(startDate: string, startTime: string, durationHours: number): Date {
  const [hh, mm] = startTime.split(':').map(Number);
  const start = new Date(startDate);
  start.setHours(hh || 0, mm || 0, 0, 0);
  return new Date(start.getTime() + durationHours * 60 * 60 * 1000);
}

function assertTimeOrder(start: unknown, end: unknown, label: string) {
  if (!start || !end) return;
  const toMinutes = (value: unknown) => {
    const [hh, mm] = String(value).split(':').map(Number);
    return (hh || 0) * 60 + (mm || 0);
  };
  if (toMinutes(end) < toMinutes(start)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${label}: end time cannot be before start time`,
    );
  }
}

function validateRowTimes(payload: Record<string, unknown>, key: string, label: string) {
  if (Array.isArray(payload[key])) {
    (payload[key] as Array<Record<string, unknown>>).forEach((row, index) => {
      assertTimeOrder(row.startTime, row.endTime, `${label} row ${index + 1}`);
    });
  }
}

function validateStagePayload(
  slug: StageSlug,
  payload: Record<string, unknown>,
  forSubmit: boolean,
  isV2: boolean,
) {
  switch (slug) {
    case 'raw-material-qc':
      validateRowTimes(payload, 'checks', 'Raw material QC');
      if (forSubmit) validateRmQcPayload(payload, isV2);
      break;
    case 'raw-material-consumption':
      if (forSubmit) validateConsumptionPayload(payload, isV2);
      break;
    case 'manufacturing':
      validateRowTimes(payload, 'steps', 'Manufacturing');
      assertTimeOrder(payload.startTime, payload.endTime, 'Manufacturing');
      validateManufacturingPayload(payload, isV2, forSubmit);
      break;
    case 'in-process-qc':
      validateRowTimes(payload, 'checks', 'In-process QC');
      if (forSubmit) validateIpqcPayload(payload, isV2);
      break;
    case 'visual-inspection':
      if (forSubmit) validateVisualPayload(payload);
      break;
    case 'packing':
      if (forSubmit) validatePackingPayload(payload);
      break;
    case 'sealing':
      validateRowTimes(payload, 'modes', 'Sealing');
      assertTimeOrder(payload.startTime, payload.endTime, 'Sealing');
      validateSealingPayload(payload, isV2, forSubmit);
      break;
    case 'sterilization':
      validateSterilizationPayload(payload, forSubmit);
      break;
    case 'labelling':
      validateLabellingImage(payload);
      if (forSubmit) validateLabellingPayload(payload);
      break;
    case 'sterility':
      assertTimeOrder(payload.startTime, payload.endTime, 'Sterility test');
      if (forSubmit) validateLabTestPayload(payload, 'Sterility test');
      break;
    case 'bet':
      assertTimeOrder(payload.startTime, payload.endTime, 'BET test');
      if (forSubmit) validateLabTestPayload(payload, 'BET test');
      break;
    case 'qa':
      validateQaPayload(payload, forSubmit);
      break;
    case 'finished-goods':
      validateFinishedGoodsPayload(payload, forSubmit);
      break;
  }
}

export async function getStage(batchId: string, slug: string) {
  const def = getStageDef(slug);
  if (!def) throw new AppError(404, 'NOT_FOUND', 'Unknown stage');
  const batch = await loadBatch(batchId);
  return {
    batchId: batch.id,
    batchNo: batch.batchNo,
    status: batch.status,
    progressPercent: batchProgressPercent(batch.status),
    stage: def.slug,
    label: def.label,
    data: getStageData(batch, def.field),
    processParamsSnapshot: batch.processParamsSnapshot,
  };
}

/** yyyy-mm-dd parsed as a local calendar date (avoids UTC off-by-one). */
function localDate(value: string): Date | null {
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

/**
 * Sterility date = the sterilization start date; expiry = sterility date +
 * product shelf life - 1 day. Both are stamped the moment the cycle starts
 * (and re-stamped if the start date is corrected) instead of at batch creation.
 */
async function stampSterilityDates(batch: IBatch, startDate: string) {
  const date = localDate(startDate.slice(0, 10));
  if (!date) return;
  const product = await Product.findById(batch.productId).select('shelfLifeMonths');
  const expiry = addMonths(date, product?.shelfLifeMonths || 60);
  expiry.setDate(expiry.getDate() - 1);
  batch.sterilityDate = date;
  batch.expiryDate = expiry;
}

export async function saveStage(params: {
  batchId: string;
  slug: string;
  payload: Record<string, unknown>;
  user: AuthUser;
  req?: Request;
}) {
  const def = getStageDef(params.slug);
  if (!def) throw new AppError(404, 'NOT_FOUND', 'Unknown stage');
  if (!hasPermission(params.user.role, def.editPermission)) {
    throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  const batch = await loadBatch(params.batchId);
  if (!def.editableWhen.includes(batch.status)) {
    throw new AppError(400, 'INVALID_STATE', `Cannot edit ${def.label} while status is ${batch.status}`);
  }

  const current = getStageData(batch, def.field);
  if (current.lockState === RecordLockState.SKIPPED) {
    throw new AppError(400, 'INVALID_STATE', `${def.label} is not applicable for this product`);
  }
  if (isStageLocked(String(current.lockState ?? ''))) {
    throw new AppError(400, 'LOCKED', `${def.label} is locked. Request a correction to edit.`);
  }

  validateStagePayload(def.slug, params.payload, false, isTemplateV2(batch));

  let nextData: Record<string, unknown> = {
    ...current,
    ...params.payload,
    lockState: RecordLockState.OPEN,
  };

  if (def.slug === 'visual-inspection') {
    nextData = normalizeVisual(nextData);
  }
  if (def.slug === 'packing') {
    nextData = normalizePacking(nextData);
  }
  if (def.slug === 'sterilization' && nextData.startDate && nextData.startTime) {
    const hours = Number(
      nextData.requiredDurationHours ??
        batch.processParamsSnapshot?.sterilizationParams?.durationHours ??
        4,
    );
    nextData.expectedEndAt = computeExpectedEnd(
      String(nextData.startDate).slice(0, 10),
      String(nextData.startTime),
      hours,
    );
    nextData.cycleStatus = ProcessStatus.IN_PROGRESS;
    await stampSterilityDates(batch, String(nextData.startDate));
  }
  if (def.slug === 'manufacturing' && !nextData.status) {
    nextData.status = ProcessStatus.IN_PROGRESS;
  }
  if (def.slug === 'manufacturing' && batch.status === BatchStatus.MATERIAL_ISSUED) {
    transition(batch, BatchStatus.MANUFACTURING, params.user, 'Manufacturing started');
  }

  const oldValue = current;
  setStageData(batch, def.field, nextData);
  await batch.save();

  await writeAudit({
    actor: params.user,
    action: `SAVE_${def.field.toUpperCase()}`,
    entityType: 'Batch',
    entityId: batch.id,
    batchId: batch.id,
    oldValue,
    newValue: nextData,
    req: params.req,
  });

  return serializeBatch(batch);
}

export async function submitStage(params: {
  batchId: string;
  slug: string;
  payload: Record<string, unknown>;
  password: string;
  statement?: string;
  reason?: string;
  user: AuthUser;
  req?: Request;
}) {
  const def = getStageDef(params.slug);
  if (!def) throw new AppError(404, 'NOT_FOUND', 'Unknown stage');
  if (!hasPermission(params.user.role, def.editPermission)) {
    throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  if (!params.password) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Electronic signature password is required');
  }
  await verifyESign(params.user, params.password);

  const batch = await loadBatch(params.batchId);
  if (!def.submittableWhen.includes(batch.status)) {
    throw new AppError(400, 'INVALID_STATE', `Cannot submit ${def.label} while status is ${batch.status}`);
  }

  const current = getStageData(batch, def.field);
  if (isStageLocked(String(current.lockState ?? '')) && current.lockState !== RecordLockState.SUBMITTED) {
    throw new AppError(400, 'LOCKED', `${def.label} is locked`);
  }

  const isV2 = isTemplateV2(batch);
  const skippingStage = current.lockState === RecordLockState.SKIPPED;
  if (!skippingStage) {
    validateStagePayload(def.slug, params.payload, true, isV2);
  }
  const signature = makeSignature(params.user, params.statement);

  let nextData: Record<string, unknown> = skippingStage
    ? {
        ...current,
        skipConfirmedBy: signature,
        skipConfirmedAt: new Date(),
        lockState: RecordLockState.SKIPPED,
      }
    : {
        ...current,
        ...params.payload,
      };

  if (!skippingStage) {
    if (def.slug === 'visual-inspection') {
      nextData = normalizeVisual(nextData);
    }
    if (def.slug === 'packing') {
      nextData = normalizePacking(nextData);
    }
    if (def.slug === 'sterilization' && nextData.startDate && nextData.startTime) {
      const hours = Number(
        nextData.requiredDurationHours ??
          batch.processParamsSnapshot?.sterilizationParams?.durationHours ??
          4,
      );
      nextData.expectedEndAt = computeExpectedEnd(
        String(nextData.startDate).slice(0, 10),
        String(nextData.startTime),
        hours,
      );
      await stampSterilityDates(batch, String(nextData.startDate));
    }
  }

  if (skippingStage) {
    // Skip confirmation needs no per-slug post-processing
  } else if (def.slug === 'raw-material-qc') {
    const incoming = (
      Array.isArray(nextData.checks) ? nextData.checks : []
    ) as Array<Record<string, unknown>>;
    const checks = incoming.map((c) => ({
      ...c,
      doneBy: c.doneBy ?? signature,
      checkedBy: c.checkedBy ?? signature,
    }));
    const failed = incoming.some((c) => c.result === CheckResult.FAIL);
    nextData = {
      ...nextData,
      checks,
      overallResult: failed ? CheckResult.FAIL : CheckResult.PASS,
      submittedAt: new Date(),
      lockState: RecordLockState.SUBMITTED,
    };
  } else if (def.slug === 'raw-material-consumption') {
    const lines = (
      (Array.isArray(nextData.lines) ? nextData.lines : []) as Array<Record<string, unknown>>
    ).map((l) => ({
      ...l,
      doneBy: l.doneBy ?? signature,
      checkedBy: l.checkedBy ?? signature,
    }));
    nextData = {
      ...nextData,
      lines,
      submittedAt: new Date(),
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'manufacturing') {
    nextData = {
      ...nextData,
      status: ProcessStatus.VERIFIED,
      operator: signature,
      verifiedBy: signature,
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'in-process-qc') {
    nextData = {
      ...nextData,
      doneBy: signature,
      submittedAt: new Date(),
      lockState: RecordLockState.SUBMITTED,
    };
  } else if (def.slug === 'visual-inspection') {
    nextData = {
      ...nextData,
      doneBy: signature,
      checkedBy: signature,
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'packing') {
    nextData = {
      ...nextData,
      operator: signature,
      checker: signature,
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'sealing') {
    nextData = {
      ...nextData,
      configuredTemperatureC:
        nextData.configuredTemperatureC ??
        batch.processParamsSnapshot?.sealingParams?.temperatureC,
      sopRef: nextData.sopRef ?? batch.processParamsSnapshot?.sealingParams?.sopRef,
      operator: signature,
      checker: signature,
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'sterilization') {
    const grams =
      Number(nextData.etoCartridgeGrams) ||
      batch.processParamsSnapshot?.sterilizationParams?.etoCartridgeGrams ||
      40;
    let cartridge = null as InstanceType<typeof EtoCartridge> | null;
    if (nextData.etoCartridgeId) {
      cartridge = await EtoCartridge.findById(String(nextData.etoCartridgeId));
    } else if (nextData.cartridgeBatchNo) {
      cartridge = await EtoCartridge.findOne({
        cartridgeBatchNo: String(nextData.cartridgeBatchNo),
      });
    }
    if (!cartridge) {
      throw new AppError(404, 'NOT_FOUND', 'ETO cartridge not found');
    }
    if (cartridge.status !== 'AVAILABLE' && cartridge.status !== 'RESERVED') {
      throw new AppError(400, 'INVALID_STATE', `Cartridge status is ${cartridge.status}`);
    }
    if (cartridge.expiryDate < new Date()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'ETO cartridge is expired');
    }
    if (cartridge.quantityRemainingGrams < grams) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Insufficient ETO cartridge quantity remaining');
    }
    const stockBefore = effectiveStock(cartridge);
    if (stockBefore <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Selected ETO cartridge has no stock remaining');
    }
    const ledgerEntrySection = 'sterilization';
    const alreadyConsumed = (Array.isArray(cartridge.usedByBatches) ? cartridge.usedByBatches : []).some(
      (entry) =>
        String(entry.batchId ?? '') === String(batch._id) && String(entry.sectionId ?? '') === ledgerEntrySection,
    );
    if (!alreadyConsumed) {
      cartridge.stockQuantity = stockBefore - 1;
      if (!Array.isArray(cartridge.usedByBatches)) cartridge.usedByBatches = [];
      cartridge.usedByBatches.push({
        batchId: batch._id,
        batchNo: batch.batchNo,
        sectionId: ledgerEntrySection,
        usedAt: new Date(),
      });
    }
    cartridge.quantityRemainingGrams -= grams;
    cartridge.status =
      cartridge.quantityRemainingGrams <= 0 || effectiveStock(cartridge) <= 0 ? 'USED' : 'AVAILABLE';
    cartridge.usedForBatchId = batch._id as typeof cartridge.usedForBatchId;
    cartridge.usedDate = new Date();
    await cartridge.save();

    nextData = {
      ...nextData,
      etoCartridgeId: cartridge.id,
      cartridgeBatchNo: cartridge.cartridgeBatchNo,
      configuredTemperatureC:
        nextData.configuredTemperatureC ??
        batch.processParamsSnapshot?.sterilizationParams?.temperatureC,
      requiredDurationHours:
        nextData.requiredDurationHours ??
        batch.processParamsSnapshot?.sterilizationParams?.durationHours,
      etoCartridgeGrams: grams,
      sopRef: nextData.sopRef ?? batch.processParamsSnapshot?.sterilizationParams?.sopRef,
      operator: signature,
      checkedBy: signature,
      cycleStatus: ProcessStatus.COMPLETED,
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'labelling') {
    nextData = {
      ...nextData,
      printedBy: signature,
      checkedBy: signature,
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'sterility') {
    nextData = {
      ...nextData,
      sopRef: nextData.sopRef ?? batch.processParamsSnapshot?.sterilitySop ?? 'SOP/QC/004',
      testDate: nextData.testDate ?? nextData.doneOn,
      testedBy: signature,
      checkedBy: signature,
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'bet') {
    nextData = {
      ...nextData,
      sopRef: nextData.sopRef ?? batch.processParamsSnapshot?.betSop ?? 'SOP/QC/005',
      testDate: nextData.testDate ?? nextData.doneOn,
      testedBy: signature,
      checkedBy: signature,
      lockState: RecordLockState.LOCKED,
    };
  } else if (def.slug === 'qa') {
    nextData = {
      ...nextData,
      submittedAt: new Date(),
      submittedBy: signature,
      lockState: RecordLockState.SUBMITTED,
    };
  } else if (def.slug === 'finished-goods') {
    const quantity = Number(nextData.quantity);
    if (quantity > batch.batchSize) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Finished quantity cannot exceed batch size',
      );
    }
    const existing = await FinishedGood.findOne({ batchId: batch._id });
    if (existing) {
      throw new AppError(409, 'CONFLICT', 'Finished goods record already exists for this batch');
    }
    const receivedOn = nextData.receivedOn
      ? new Date(String(nextData.receivedOn))
      : new Date(String(nextData.transferDate));
    const storageCondition =
      String(nextData.storageCondition ?? '') ||
      batch.processParamsSnapshot?.storageCondition ||
      'Store at Room Temperature';

    const fg = await FinishedGood.create({
      batchId: batch._id,
      batchNo: batch.batchNo,
      productId: batch.productId,
      productName: batch.productName,
      catalogueNo: batch.catalogueNo,
      quantityAvailable: quantity,
      quantityReserved: 0,
      quantityDispatched: 0,
      receivedOn,
      expiryDate: batch.expiryDate,
      storageCondition,
      status: 'AVAILABLE',
    });

    nextData = {
      ...nextData,
      quantity,
      receivedOn,
      expiryDate: batch.expiryDate,
      storageCondition,
      finishedGoodsId: fg.id,
      transferredBy: signature,
      approvedBy: signature,
      lockState: RecordLockState.LOCKED,
    };
  }

  const oldStatus = batch.status;
  setStageData(batch, def.field, nextData);

  if (def.requiresApprove) {
    // stay in current status awaiting approve
  } else if (def.slug === 'sterility' || def.slug === 'bet') {
    const result = String(nextData.result);
    if (result === TestResult.FAIL) {
      batch.rejectReason = params.reason ?? `${def.label} failed`;
      transition(
        batch,
        def.nextOnReject ?? BatchStatus.REJECTED,
        params.user,
        batch.rejectReason,
      );
    } else if (def.nextOnSubmit) {
      transition(batch, def.nextOnSubmit, params.user, params.reason ?? `${def.label} passed`);
    }
  } else if (def.nextOnSubmit) {
    if (def.slug === 'manufacturing' && batch.status === BatchStatus.MATERIAL_ISSUED) {
      transition(batch, BatchStatus.MANUFACTURING, params.user, 'Manufacturing in progress');
    }
    transition(batch, def.nextOnSubmit, params.user, params.reason ?? `${def.label} submitted`);
  }

  await batch.save();

  await writeAudit({
    actor: params.user,
    action: `SUBMIT_${def.field.toUpperCase()}`,
    entityType: 'Batch',
    entityId: batch.id,
    batchId: batch.id,
    oldValue: { status: oldStatus, stage: current },
    newValue: { status: batch.status, stage: nextData },
    reason: params.reason,
    req: params.req,
  });

  return serializeBatch(batch);
}

export async function approveStage(params: {
  batchId: string;
  slug: string;
  password: string;
  statement?: string;
  reason?: string;
  user: AuthUser;
  req?: Request;
}) {
  const def = getStageDef(params.slug);
  if (!def || !def.requiresApprove || !def.approvePermission || !def.nextOnApprove) {
    throw new AppError(400, 'VALIDATION_ERROR', 'This stage does not support approval');
  }
  if (!hasPermission(params.user.role, def.approvePermission)) {
    throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
  }

  if (!params.password) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Electronic signature password is required');
  }
  await verifyESign(params.user, params.password);
  const batch = await loadBatch(params.batchId);

  if (!def.submittableWhen.includes(batch.status)) {
    throw new AppError(400, 'INVALID_STATE', `Cannot approve ${def.label} while status is ${batch.status}`);
  }

  const current = getStageData(batch, def.field);
  if (current.lockState !== RecordLockState.SUBMITTED) {
    throw new AppError(400, 'INVALID_STATE', `${def.label} must be submitted before approval`);
  }

  const signature = makeSignature(
    params.user,
    params.statement ??
      (def.slug === 'qa'
        ? 'I confirm that I have reviewed this batch record and authorize release.'
        : 'I confirm that I have reviewed this record.'),
  );

  if (def.slug === 'raw-material-qc') {
    if (current.overallResult === CheckResult.FAIL) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Cannot approve QC with FAIL result — reject instead');
    }
  }
  if (def.slug === 'in-process-qc') {
    if (current.result === CheckResult.FAIL) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Cannot approve IPQC with FAIL result — reject instead');
    }
  }

  const nextData = {
    ...current,
    approvedAt: new Date(),
    approvedBy: signature,
    reviewedBy: def.slug === 'qa' ? signature : current.reviewedBy,
    reviewedAt: def.slug === 'qa' ? new Date() : current.reviewedAt,
    decision: def.slug === 'qa' ? 'APPROVED' : current.decision,
    releaseStatement:
      def.slug === 'qa'
        ? params.statement ??
          'I confirm that I have reviewed this batch record and authorize release.'
        : current.releaseStatement,
    qcCheckedBy: def.slug === 'in-process-qc' ? signature : current.qcCheckedBy,
    checkedBy: def.slug === 'in-process-qc' ? signature : current.checkedBy,
    lockState: RecordLockState.APPROVED,
  };

  const oldStatus = batch.status;
  setStageData(batch, def.field, nextData);
  transition(
    batch,
    def.nextOnApprove,
    params.user,
    params.reason ?? (def.slug === 'qa' ? 'Batch released by QA' : `${def.label} approved`),
  );
  await batch.save();

  await writeAudit({
    actor: params.user,
    action: `APPROVE_${def.field.toUpperCase()}`,
    entityType: 'Batch',
    entityId: batch.id,
    batchId: batch.id,
    oldValue: { status: oldStatus },
    newValue: { status: batch.status },
    reason: params.reason,
    req: params.req,
  });

  return serializeBatch(batch);
}

export async function rejectStage(params: {
  batchId: string;
  slug: string;
  password: string;
  reason: string;
  statement?: string;
  decision?: 'REJECTED' | 'HOLD';
  user: AuthUser;
  req?: Request;
}) {
  const def = getStageDef(params.slug);
  if (!def || !def.requiresApprove || !def.approvePermission || !def.nextOnReject) {
    throw new AppError(400, 'VALIDATION_ERROR', 'This stage does not support rejection');
  }
  if (!hasPermission(params.user.role, def.approvePermission)) {
    throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
  }
  if (!params.reason?.trim()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Rejection reason is required');
  }

  if (!params.password) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Electronic signature password is required');
  }
  await verifyESign(params.user, params.password);
  const batch = await loadBatch(params.batchId);

  if (!def.submittableWhen.includes(batch.status)) {
    throw new AppError(400, 'INVALID_STATE', `Cannot reject ${def.label} while status is ${batch.status}`);
  }

  const current = getStageData(batch, def.field);
  const signature = makeSignature(params.user, params.statement);
  const hold = def.slug === 'qa' && params.decision === 'HOLD';
  const nextStatus = hold
    ? BatchStatus.ON_HOLD
    : def.slug === 'in-process-qc'
      ? def.nextOnReject
      : def.nextOnReject;

  const nextData = {
    ...current,
    rejectedAt: new Date(),
    rejectedBy: signature,
    rejectReason: params.reason,
    decision: hold ? 'HOLD' : 'REJECTED',
    lockState: RecordLockState.LOCKED,
  };

  const oldStatus = batch.status;
  setStageData(batch, def.field, nextData);
  if (hold) {
    batch.previousStatus = batch.status;
    batch.holdReason = params.reason;
  } else if (nextStatus === BatchStatus.REJECTED) {
    batch.rejectReason = params.reason;
  } else if (nextStatus === BatchStatus.ON_HOLD) {
    batch.holdReason = params.reason;
    batch.previousStatus = batch.status;
  }
  transition(batch, nextStatus, params.user, params.reason);
  await batch.save();

  await writeAudit({
    actor: params.user,
    action: hold ? `HOLD_${def.field.toUpperCase()}` : `REJECT_${def.field.toUpperCase()}`,
    entityType: 'Batch',
    entityId: batch.id,
    batchId: batch.id,
    oldValue: { status: oldStatus },
    newValue: { status: batch.status },
    reason: params.reason,
    req: params.req,
  });

  return serializeBatch(batch);
}
