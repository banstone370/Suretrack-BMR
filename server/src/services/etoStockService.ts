import { Types } from 'mongoose';
import { EtoCartridge } from '../models/EtoCartridge.js';
import { AppError } from '../utils/errors.js';

/**
 * ETO cartridge stock tracking for BMR template filling.
 *
 * Each ETO-relevant BMR section of a batch may reference one cartridge batch.
 * Selecting a cartridge consumes one `stockQuantity` unit and records a ledger
 * entry `{ batchId, sectionId }` on that cartridge. Changing or clearing the
 * selection restores the previous cartridge's unit (and removes its ledger
 * entry). The same batch+section can never consume the same cartridge twice.
 */

export interface EtoSelection {
  cartridgeId: string;
  cartridgeBatchNo: string;
  manufacturer: string;
  expiryDate: string;
  receivedDate?: string;
  quantityGrams?: number | string;
  usedAt?: string;
}

export interface EtoSectionLike {
  sectionId?: string;
  key?: string;
  title?: string;
  instructions?: string;
}

const ETO_SECTION_RE = /steriliz|sterilisation|\beto\b|ethylene\s*oxide/i;
const NON_ETO_SECTION_RE =
  /sterility\s*(?:test|record)|sterile\s*test|bacterial\s*endotoxin|(?:\bbet\b)\s*(?:test|record)|endotoxin\s*test/i;

/** True when the BMR template has ETO batch stock tracking enabled. */
export function isEtoStockEnabled(document: unknown): boolean {
  const doc = document as { settings?: { etoStockEnabled?: unknown } } | null | undefined;
  return doc?.settings?.etoStockEnabled === true;
}

/** True for sterilization / ETO sections (and never for sterility/BET test sections). */
export function isEtoRelevantSection(section: EtoSectionLike | null | undefined): boolean {
  if (!section) return false;
  const text = [section.sectionId, section.key, section.title, section.instructions]
    .filter(Boolean)
    .join(' ');
  if (NON_ETO_SECTION_RE.test(text)) return false;
  return ETO_SECTION_RE.test(text);
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim();
}

/** Canonicalise a stored/client selection; returns null when empty/invalid. */
export function normalizeEtoSelection(raw: unknown): EtoSelection | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const cartridgeId = cleanString(src.cartridgeId ?? src._id);
  if (!cartridgeId) return null;
  const receivedDate = cleanString(src.receivedDate);
  const quantityRaw = src.quantityGrams;
  const quantityGrams =
    typeof quantityRaw === 'number' && Number.isFinite(quantityRaw)
      ? quantityRaw
      : cleanString(quantityRaw);
  return {
    cartridgeId,
    cartridgeBatchNo: cleanString(src.cartridgeBatchNo),
    manufacturer: cleanString(src.manufacturer),
    expiryDate: cleanString(src.expiryDate),
    ...(receivedDate ? { receivedDate } : {}),
    ...(quantityGrams !== '' ? { quantityGrams } : {}),
    ...(cleanString(src.usedAt) ? { usedAt: cleanString(src.usedAt) } : {}),
  };
}

export function effectiveStock(doc: {
  stockQuantity?: number | null;
  status?: string;
}): number {
  if (typeof doc.stockQuantity === 'number' && Number.isFinite(doc.stockQuantity)) {
    return Math.max(0, doc.stockQuantity);
  }
  return doc.status === 'USED' ? 0 : 1;
}

/** Ledger entry used when a product batch is manually registered to a cartridge. */
export const MANUAL_USE_SECTION = '__batch__';

export function manualAllocationForBatch(
  doc: { usedByBatches?: Array<{ batchId?: unknown; sectionId?: unknown; usedAt?: unknown }> },
  batchId: string,
): { batchId?: unknown; sectionId?: unknown; usedAt?: unknown } | undefined {
  return (doc.usedByBatches ?? []).find(
    (entry) =>
      String(entry.batchId ?? '') === batchId && String(entry.sectionId ?? '') === MANUAL_USE_SECTION,
  );
}

function ledgerHasBatchSection(
  doc: { usedByBatches?: Array<{ batchId?: unknown; sectionId?: unknown }> },
  batchId: string,
  sectionId: string,
): boolean {
  return (doc.usedByBatches ?? []).some(
    (entry) => String(entry.batchId ?? '') === batchId && String(entry.sectionId ?? '') === sectionId,
  );
}

function snapshotFromCartridge(
  cartridge: Record<string, any>,
  usedAt?: Date,
): EtoSelection {
  return {
    cartridgeId: String(cartridge._id),
    cartridgeBatchNo: cartridge.cartridgeBatchNo,
    manufacturer: cartridge.manufacturer,
    expiryDate: new Date(cartridge.expiryDate).toISOString(),
    ...(cartridge.receivedDate
      ? { receivedDate: new Date(cartridge.receivedDate).toISOString() }
      : {}),
    ...(cartridge.quantityGrams !== undefined && cartridge.quantityGrams !== null
      ? { quantityGrams: cartridge.quantityGrams }
      : {}),
    usedAt: (usedAt ?? new Date()).toISOString(),
  };
}

/**
 * Manually register one ongoing product batch to an ETO cartridge/batch.
 * Each registration consumes one stock unit; the same cartridge can be
 * registered to multiple product batches up to its available stock.
 */
export async function allocateCartridgeToBatch(params: {
  cartridgeId: string;
  batchId: Types.ObjectId;
  batchNo?: string;
  usedAt?: Date;
}): Promise<{ cartridge: Record<string, any>; snapshot: EtoSelection }> {
  const { cartridgeId, batchId, batchNo } = params;
  if (!Types.ObjectId.isValid(cartridgeId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid ETO cartridge id');
  }
  const cartridge = await EtoCartridge.findById(cartridgeId);
  if (!cartridge) throw new AppError(404, 'NOT_FOUND', 'ETO cartridge not found');

  const status = String(cartridge.status);
  if (status !== 'AVAILABLE' && status !== 'RESERVED') {
    throw new AppError(400, 'INVALID_STATE', `Selected ETO cartridge is ${status} and cannot be used`);
  }
  if (cartridge.expiryDate && new Date(cartridge.expiryDate).getTime() < Date.now()) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Selected ETO cartridge is expired');
  }
  if (effectiveStock(cartridge) <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Selected ETO cartridge has no stock remaining');
  }

  const existingOnSame = (cartridge.usedByBatches ?? []).find(
    (entry) => String(entry.batchId ?? '') === String(batchId),
  );
  if (existingOnSame) {
    throw new AppError(409, 'CONFLICT', 'This product batch is already registered to this ETO cartridge');
  }
  const existingElsewhere = await EtoCartridge.findOne({
    _id: { $ne: cartridge._id },
    'usedByBatches.batchId': batchId,
  }).select('cartridgeBatchNo');
  if (existingElsewhere) {
    throw new AppError(
      409,
      'CONFLICT',
      `This product batch is already registered to ETO cartridge ${existingElsewhere.cartridgeBatchNo}. Release it there first.`,
    );
  }

  const usedAt = params.usedAt ?? new Date();
  const nextStock = effectiveStock(cartridge) - 1;
  cartridge.stockQuantity = nextStock;
  cartridge.usedByBatches = [
    ...(Array.isArray(cartridge.usedByBatches) ? cartridge.usedByBatches : []),
    { batchId, batchNo, sectionId: MANUAL_USE_SECTION, usedAt },
  ];
  if (nextStock <= 0) cartridge.status = 'USED';
  cartridge.usedForBatchId = batchId;
  cartridge.usedDate = usedAt;
  await cartridge.save();

  return {
    cartridge: cartridge as unknown as Record<string, any>,
    snapshot: snapshotFromCartridge(cartridge as unknown as Record<string, any>, usedAt),
  };
}

/**
 * Release a manually registered product batch from a cartridge. Stock consumed
 * by that batch on this cartridge is restored.
 */
export async function releaseBatchFromCartridge(params: {
  cartridgeId: string;
  batchId: Types.ObjectId;
}): Promise<{ cartridge: Record<string, any>; released: number }> {
  const { cartridgeId, batchId } = params;
  if (!Types.ObjectId.isValid(cartridgeId)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid ETO cartridge id');
  }
  const cartridge = await EtoCartridge.findById(cartridgeId);
  if (!cartridge) throw new AppError(404, 'NOT_FOUND', 'ETO cartridge not found');

  const ledger = Array.isArray(cartridge.usedByBatches) ? cartridge.usedByBatches : [];
  const manual = manualAllocationForBatch(cartridge, String(batchId));
  if (!manual) {
    throw new AppError(
      400,
      'INVALID_STATE',
      'This product batch is not manually registered to this ETO cartridge',
    );
  }
  const remaining = ledger.filter((entry) => String(entry.batchId ?? '') !== String(batchId));
  const released = ledger.length - remaining.length;
  const nextStock = effectiveStock(cartridge) + released;
  cartridge.stockQuantity = nextStock;
  cartridge.usedByBatches = remaining;
  if (cartridge.status === 'USED' && nextStock > 0) cartridge.status = 'AVAILABLE';
  if (String(cartridge.usedForBatchId ?? '') === String(batchId)) {
    const last = remaining[remaining.length - 1];
    cartridge.usedForBatchId = last ? (last.batchId as Types.ObjectId) : undefined;
  }
  await cartridge.save();

  return {
    cartridge: cartridge as unknown as Record<string, any>,
    released,
  };
}

async function releaseCartridge(
  cartridgeId: string,
  batchId: Types.ObjectId,
  sectionId: string,
): Promise<{ cartridgeId: string; released: boolean; stockQuantity: number }> {
  const cartridge = await EtoCartridge.findById(cartridgeId);
  if (!cartridge) return { cartridgeId, released: false, stockQuantity: 0 };
  const before = effectiveStock(cartridge);
  const ledger = Array.isArray(cartridge.usedByBatches) ? cartridge.usedByBatches : [];
  const remaining = ledger.filter(
    (entry) => !(String(entry.batchId ?? '') === String(batchId) && String(entry.sectionId ?? '') === sectionId),
  );
  const removed = ledger.length - remaining.length;
  if (removed <= 0) {
    return { cartridgeId, released: false, stockQuantity: before };
  }
  const nextStock = before + removed;
  cartridge.stockQuantity = nextStock;
  cartridge.usedByBatches = remaining;
  if (cartridge.status === 'USED' && nextStock > 0) cartridge.status = 'AVAILABLE';
  await cartridge.save();
  return { cartridgeId, released: true, stockQuantity: nextStock };
}

async function consumeCartridge(
  cartridgeId: string,
  batchId: Types.ObjectId,
  batchNo: string | undefined,
  sectionId: string,
  usedAt: Date,
): Promise<{ cartridgeId: string; stockQuantity: number }> {
  const cartridge = await EtoCartridge.findById(cartridgeId);
  if (!cartridge) throw new AppError(404, 'NOT_FOUND', 'ETO cartridge not found');
  const before = effectiveStock(cartridge);
  if (before <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Selected ETO cartridge has no stock remaining');
  }
  if (ledgerHasBatchSection(cartridge, String(batchId), sectionId)) {
    throw new AppError(409, 'CONFLICT', 'This ETO cartridge is already used for this batch section');
  }
  const nextStock = before - 1;
  cartridge.stockQuantity = nextStock;
  cartridge.usedByBatches = [
    ...(Array.isArray(cartridge.usedByBatches) ? cartridge.usedByBatches : []),
    { batchId, batchNo, sectionId, usedAt },
  ];
  if (nextStock <= 0) cartridge.status = 'USED';
  cartridge.usedForBatchId = batchId;
  cartridge.usedDate = usedAt;
  await cartridge.save();
  return { cartridgeId, stockQuantity: nextStock };
}

export interface ReconcileEtoResult {
  selection: EtoSelection | null;
  changed: boolean;
  changes: Array<Record<string, unknown>>;
  /** Restores the previous stock state; safe to call if the batch save fails. */
  revert: () => Promise<void>;
  /** Marks the reconciliation as committed so it no longer needs compensation. */
  commit: () => void;
}

/**
 * Reconcile the ETO cartridge selection for one batch section.
 * Throws before mutating anything when the requested cartridge is invalid.
 */
export async function reconcileEtoSelection(params: {
  batchId: Types.ObjectId;
  batchNo?: string;
  sectionId: string;
  oldSelection: unknown;
  requestedSelection: unknown;
}): Promise<ReconcileEtoResult> {
  const { batchId, batchNo, sectionId } = params;
  const oldSel = normalizeEtoSelection(params.oldSelection);
  const newSel = normalizeEtoSelection(params.requestedSelection);

  const same =
    (!oldSel && !newSel) ||
    (oldSel && newSel && oldSel.cartridgeId === newSel.cartridgeId);
  if (same) {
    return {
      selection: oldSel,
      changed: false,
      changes: [],
      revert: async () => undefined,
      commit: () => undefined,
    };
  }

  // A manually registered cartridge for this batch stays selected even when
  // a section payload omits/clears the selection; stock is managed manually.
  if (!newSel && oldSel && Types.ObjectId.isValid(oldSel.cartridgeId)) {
    const oldCartridge = await EtoCartridge.findById(oldSel.cartridgeId);
    if (oldCartridge && manualAllocationForBatch(oldCartridge, String(batchId))) {
      return {
        selection: oldSel,
        changed: false,
        changes: [],
        revert: async () => undefined,
        commit: () => undefined,
      };
    }
  }

  // Validate the requested cartridge completely before restoring/consuming.
  let validatedNew: EtoSelection | null = null;
  let requestedManual = false;
  if (newSel) {
    if (!Types.ObjectId.isValid(newSel.cartridgeId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid ETO cartridge id');
    }
    const target = await EtoCartridge.findById(newSel.cartridgeId);
    if (!target) throw new AppError(404, 'NOT_FOUND', 'Selected ETO cartridge was not found');
    const status = String(target.status);
    const manual = manualAllocationForBatch(target, String(batchId));
    if (!manual) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Register this product batch to an ETO cartridge on the ETO Cartridges page before selecting it.',
      );
    }
    if (status === 'EXPIRED' || status === 'QUARANTINE') {
      throw new AppError(400, 'INVALID_STATE', `Selected ETO cartridge is ${status} and cannot be used`);
    }
    if (target.expiryDate && new Date(target.expiryDate).getTime() < Date.now()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Selected ETO cartridge is expired');
    }
    if (!manual && ledgerHasBatchSection(target, String(batchId), sectionId)) {
      throw new AppError(409, 'CONFLICT', 'This ETO cartridge is already used for this batch section');
    }
    requestedManual = Boolean(manual);
    validatedNew = snapshotFromCartridge(
      target as unknown as Record<string, any>,
      manual ? new Date(String(manual.usedAt ?? Date.now())) : new Date(),
    );
  }

  let committed = false;
  const changes: Array<Record<string, unknown>> = [];
  const oldUsedAt = oldSel ? new Date(oldSel.usedAt || Date.now()) : new Date(Date.now() - 1000);

  // 1. Restore the previously selected cartridge (if any).
  if (oldSel && Types.ObjectId.isValid(oldSel.cartridgeId)) {
    const res = await releaseCartridge(oldSel.cartridgeId, batchId, sectionId);
    if (res.released) {
      changes.push({
        action: 'RELEASE_ETO_CARTRIDGE',
        cartridgeId: oldSel.cartridgeId,
        cartridgeBatchNo: oldSel.cartridgeBatchNo,
        stockQuantity: res.stockQuantity,
      });
    }
  }

  // 2. Consume one unit from the newly selected cartridge only when it was
  // not already consumed by manual batch registration.
  let consumed = false;
  if (validatedNew && !requestedManual) {
    try {
      const res = await consumeCartridge(
        validatedNew.cartridgeId,
        batchId,
        batchNo,
        sectionId,
        new Date(String(validatedNew.usedAt)),
      );
      consumed = true;
      changes.push({
        action: 'CONSUME_ETO_CARTRIDGE',
        cartridgeId: validatedNew.cartridgeId,
        cartridgeBatchNo: validatedNew.cartridgeBatchNo,
        stockQuantity: res.stockQuantity,
      });
    } catch (err) {
      // Compensate: re-consume the old cartridge if it had been released.
      if (oldSel && Types.ObjectId.isValid(oldSel.cartridgeId)) {
        try {
          await consumeCartridge(oldSel.cartridgeId, batchId, batchNo, sectionId, oldUsedAt);
        } catch {
          /* best-effort compensation */
        }
      }
      throw err;
    }
  }

  const revert = async () => {
    if (committed) return;
    committed = true;
    if (consumed && validatedNew) {
      try {
        await releaseCartridge(validatedNew.cartridgeId, batchId, sectionId);
      } catch {
        /* best-effort compensation */
      }
    }
    if (oldSel && Types.ObjectId.isValid(oldSel.cartridgeId)) {
      try {
        await consumeCartridge(oldSel.cartridgeId, batchId, batchNo, sectionId, oldUsedAt);
      } catch {
        /* best-effort compensation */
      }
    }
  };

  return { selection: validatedNew, changed: true, changes, revert, commit: () => { committed = true; } };
}
