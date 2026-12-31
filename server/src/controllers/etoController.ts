import { NextFunction, Request, Response } from 'express';
import { Types } from 'mongoose';
import { EtoCartridge } from '../models/EtoCartridge.js';
import { Batch } from '../models/Batch.js';
import { writeAudit } from '../audit/auditLogger.js';
import { AppError, ok } from '../utils/errors.js';
import {
  allocateCartridgeToBatches,
  releaseBatchFromCartridge,
} from '../services/etoStockService.js';

const CLOSED_BATCH_STATUSES = new Set([
  'RELEASED',
  'DISPATCHED',
  'CANCELLED',
  'ARCHIVED',
  'REJECTED',
]);

/** Legacy cartridges without stockQuantity fall back to 1 (or 0 when already USED). */
export function effectiveStockQuantity(cartridge: {
  stockQuantity?: number | null;
  status?: string;
}): number {
  if (typeof cartridge.stockQuantity === 'number' && Number.isFinite(cartridge.stockQuantity)) {
    return Math.max(0, cartridge.stockQuantity);
  }
  return cartridge.status === 'USED' ? 0 : 1;
}

export function serializeCartridge(cartridge: Record<string, any>) {
  const raw = typeof (cartridge as any).toObject === 'function' ? (cartridge as any).toObject() : cartridge;
  return {
    ...raw,
    stockQuantity: effectiveStockQuantity(raw),
    usedByBatches: Array.isArray(raw.usedByBatches) ? raw.usedByBatches : [],
  };
}

export async function listCartridges(req: Request, res: Response, next: NextFunction) {
  try {
    const { status } = req.query;
    const filter: Record<string, unknown> = {};
    if (status) filter.status = status;
    const items = await EtoCartridge.find(filter).sort({ expiryDate: 1 });
    res.json(ok(items.map((item) => serializeCartridge(item))));
  } catch (err) {
    next(err);
  }
}

export async function createCartridge(req: Request, res: Response, next: NextFunction) {
  try {
    const body = req.body as {
      cartridgeBatchNo: string;
      manufacturer: string;
      receivedDate: string;
      expiryDate: string;
      quantityGrams: number;
      stockQuantity?: number;
    };
    const exists = await EtoCartridge.findOne({ cartridgeBatchNo: body.cartridgeBatchNo });
    if (exists) {
      throw new AppError(409, 'CONFLICT', 'Cartridge batch number already exists');
    }
    const stockRaw = body.stockQuantity === undefined || body.stockQuantity === null ? 1 : Number(body.stockQuantity);
    if (!Number.isInteger(stockRaw) || stockRaw < 1) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Stock quantity must be a whole number of at least 1');
    }
    const grams = Number(body.quantityGrams);
    if (!Number.isFinite(grams) || grams < 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Quantity (g) must be a non-negative number');
    }
    const item = await EtoCartridge.create({
      cartridgeBatchNo: body.cartridgeBatchNo,
      manufacturer: body.manufacturer,
      receivedDate: new Date(body.receivedDate),
      expiryDate: new Date(body.expiryDate),
      quantityGrams: grams,
      quantityRemainingGrams: grams,
      stockQuantity: stockRaw,
      usedByBatches: [],
      status: 'AVAILABLE',
    });
    const serialized = serializeCartridge(item);
    await writeAudit({
      actor: req.user,
      action: 'CREATE_ETO_CARTRIDGE',
      entityType: 'EtoCartridge',
      entityId: item.id,
      newValue: serialized,
      req,
    });
    res.status(201).json(ok(serialized));
  } catch (err) {
    next(err);
  }
}


export async function updateCartridge(req: Request, res: Response, next: NextFunction) {
  try {
    const item = await EtoCartridge.findById(req.params.id);
    if (!item) throw new AppError(404, 'NOT_FOUND', 'ETO cartridge not found');
    const body = req.body as {
      cartridgeBatchNo?: string;
      manufacturer?: string;
      receivedDate?: string;
      expiryDate?: string;
      quantityGrams?: number;
      stockQuantity?: number;
    };
    const oldValue = serializeCartridge(item);

    if (body.cartridgeBatchNo !== undefined) {
      const nextNo = String(body.cartridgeBatchNo).trim();
      if (!nextNo) throw new AppError(400, 'VALIDATION_ERROR', 'Cartridge batch number is required');
      if (nextNo !== item.cartridgeBatchNo) {
        const exists = await EtoCartridge.findOne({ cartridgeBatchNo: nextNo, _id: { $ne: item._id } });
        if (exists) throw new AppError(409, 'CONFLICT', 'Cartridge batch number already exists');
      }
      item.cartridgeBatchNo = nextNo;
    }
    if (body.manufacturer !== undefined) {
      const nextMake = String(body.manufacturer).trim();
      if (!nextMake) throw new AppError(400, 'VALIDATION_ERROR', 'Manufacturer is required');
      item.manufacturer = nextMake;
    }
    if (body.receivedDate !== undefined) {
      const d = new Date(body.receivedDate);
      if (Number.isNaN(d.getTime())) throw new AppError(400, 'VALIDATION_ERROR', 'Received date is invalid');
      item.receivedDate = d;
    }
    if (body.expiryDate !== undefined) {
      const d = new Date(body.expiryDate);
      if (Number.isNaN(d.getTime())) throw new AppError(400, 'VALIDATION_ERROR', 'Expiry date is invalid');
      item.expiryDate = d;
    }
    if (body.quantityGrams !== undefined && body.quantityGrams !== null) {
      const grams = Number(body.quantityGrams);
      if (!Number.isFinite(grams) || grams < 0) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Quantity (g) must be a non-negative number');
      }
      const delta = grams - Number(item.quantityGrams ?? 0);
      item.quantityGrams = grams;
      item.quantityRemainingGrams = Math.max(0, Number(item.quantityRemainingGrams ?? 0) + delta);
    }
    if (body.stockQuantity !== undefined && body.stockQuantity !== null) {
      const stock = Number(body.stockQuantity);
      if (!Number.isInteger(stock) || stock < 0) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Stock quantity must be a whole number of zero or more');
      }
      const usedCount = Array.isArray(item.usedByBatches) ? item.usedByBatches.length : 0;
      if (stock < 0) throw new AppError(400, 'VALIDATION_ERROR', 'Stock quantity cannot be negative');
      item.stockQuantity = stock;
      if (item.status === 'AVAILABLE' || item.status === 'USED') {
        item.status = stock > 0 ? 'AVAILABLE' : 'USED';
      }
    }
    await item.save();

    // Keep snapshots of batches that selected this cartridge in sync so
    // placeholders and PDFs reflect edited ETO details.
    const batches = await Batch.find({ 'bmrData.__etoBatch.cartridgeId': String(item._id) });
    for (const batch of batches) {
      const data = { ...((batch.bmrData ?? {}) as Record<string, any>) };
      const sel = data.__etoBatch as Record<string, any> | undefined;
      if (!sel || String(sel.cartridgeId) !== String(item._id)) continue;
      data.__etoBatch = {
        ...sel,
        cartridgeBatchNo: item.cartridgeBatchNo,
        manufacturer: item.manufacturer,
        expiryDate: new Date(item.expiryDate).toISOString(),
        ...(item.receivedDate ? { receivedDate: new Date(item.receivedDate).toISOString() } : {}),
        quantityGrams: item.quantityGrams,
      };
      batch.bmrData = data;
      batch.markModified('bmrData');
      await batch.save();
    }

    const serialized = serializeCartridge(item);
    await writeAudit({
      actor: req.user,
      action: 'UPDATE_ETO_CARTRIDGE',
      entityType: 'EtoCartridge',
      entityId: item.id,
      oldValue,
      newValue: serialized,
      req,
    });
    res.json(ok(serialized));
  } catch (err) {
    next(err);
  }
}

export async function deleteCartridge(req: Request, res: Response, next: NextFunction) {
  try {
    const item = await EtoCartridge.findById(req.params.id);
    if (!item) throw new AppError(404, 'NOT_FOUND', 'ETO cartridge not found');
    const linked = Array.isArray(item.usedByBatches) ? item.usedByBatches.length : 0;
    if (linked > 0) {
      throw new AppError(
        409,
        'CONFLICT',
        `This ETO cartridge is linked to ${linked} product batch${linked === 1 ? '' : 'es'}. Release those batches first, then delete the cartridge.`,
      );
    }
    const oldValue = serializeCartridge(item);
    await item.deleteOne();
    await writeAudit({
      actor: req.user,
      action: 'DELETE_ETO_CARTRIDGE',
      entityType: 'EtoCartridge',
      entityId: String(item._id),
      oldValue,
      req,
    });
    res.json(ok({ id: String(item._id), deleted: true }));
  } catch (err) {
    next(err);
  }
}

/** Manually register one or more ongoing product batches to an ETO cartridge/batch. */
export async function useCartridge(req: Request, res: Response, next: NextFunction) {
  try {
    const body = (req.body ?? {}) as { batchId?: string; batchIds?: unknown };
    const requested = Array.isArray(body.batchIds)
      ? body.batchIds
      : body.batchId
        ? [body.batchId]
        : [];
    const batchIds = Array.from(
      new Set(requested.map((id) => String(id ?? '').trim()).filter(Boolean)),
    );
    if (batchIds.length === 0 || batchIds.some((id) => !Types.ObjectId.isValid(id))) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Select at least one valid product batch');
    }

    const batches = await Batch.find({ _id: { $in: batchIds } });
    if (batches.length !== batchIds.length) {
      throw new AppError(404, 'NOT_FOUND', 'One or more product batches were not found');
    }
    const byId = new Map(batches.map((b) => [String(b._id), b]));
    const ordered = batchIds.map((id) => byId.get(id)!);
    for (const batch of ordered) {
      if (CLOSED_BATCH_STATUSES.has(String(batch.status))) {
        throw new AppError(
          400,
          'INVALID_STATE',
          `Batch ${batch.batchNo} is ${String(batch.status)} and cannot be registered to an ETO cartridge`,
        );
      }
    }

    const oldCartridge = await EtoCartridge.findById(req.params.id).lean();
    const { cartridge, allocations } = await allocateCartridgeToBatches({
      cartridgeId: req.params.id,
      batches: ordered.map((batch) => ({
        batchId: batch._id as Types.ObjectId,
        batchNo: batch.batchNo,
      })),
    });
    const snapshotByBatch = new Map(allocations.map((a) => [a.batchId, a.snapshot]));

    const saved: Array<{
      batch: (typeof ordered)[number];
      previousData: Record<string, any>;
      hadEto: boolean;
    }> = [];
    try {
      for (const batch of ordered) {
        const previousData = { ...((batch.bmrData ?? {}) as Record<string, any>) };
        const hadEto = Object.prototype.hasOwnProperty.call(previousData, '__etoBatch');
        batch.bmrData = {
          ...previousData,
          __etoBatch: snapshotByBatch.get(String(batch._id)),
        };
        batch.markModified('bmrData');
        await batch.save();
        saved.push({ batch, previousData, hadEto });
      }
    } catch (err) {
      // Roll back every batch registered in this request.
      for (const batch of ordered) {
        try {
          await releaseBatchFromCartridge({
            cartridgeId: String(cartridge._id),
            batchId: batch._id as Types.ObjectId,
          });
        } catch {
          /* best-effort compensation */
        }
      }
      for (const item of [...saved].reverse()) {
        try {
          const restored = { ...item.previousData };
          if (!item.hadEto) delete restored.__etoBatch;
          item.batch.bmrData = restored;
          item.batch.markModified('bmrData');
          await item.batch.save();
        } catch {
          /* best-effort compensation */
        }
      }
      throw err;
    }

    const serialized = serializeCartridge(cartridge);
    await writeAudit({
      actor: req.user,
      action: 'USE_ETO_CARTRIDGE',
      entityType: 'EtoCartridge',
      entityId: String(cartridge._id),
      oldValue: oldCartridge ? serializeCartridge(oldCartridge as Record<string, any>) : undefined,
      newValue: {
        ...serialized,
        batchIds: ordered.map((b) => b.id),
        batchNos: ordered.map((b) => b.batchNo),
      },
      req,
    });
    res.json(ok(serialized));
  } catch (err) {
    next(err);
  }
}

/** Release a product batch manually registered to an ETO cartridge/batch. */
export async function releaseCartridge(req: Request, res: Response, next: NextFunction) {
  try {
    const batchId = String(req.params.batchId ?? '').trim();
    if (!batchId || !Types.ObjectId.isValid(batchId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'A valid product batch is required');
    }
    const batch = await Batch.findById(batchId);
    const oldCartridge = await EtoCartridge.findById(req.params.id).lean();
    const { cartridge, released } = await releaseBatchFromCartridge({
      cartridgeId: req.params.id,
      batchId: new Types.ObjectId(batchId),
    });

    if (batch) {
      const data = { ...((batch.bmrData ?? {}) as Record<string, any>) };
      const sel = data.__etoBatch as Record<string, any> | undefined;
      if (sel && String(sel.cartridgeId) === String(cartridge._id)) {
        delete data.__etoBatch;
        batch.bmrData = data;
        batch.markModified('bmrData');
        await batch.save();
      }
    }

    const serialized = serializeCartridge(cartridge);
    await writeAudit({
      actor: req.user,
      action: 'RELEASE_ETO_CARTRIDGE',
      entityType: 'EtoCartridge',
      entityId: String(cartridge._id),
      oldValue: oldCartridge ? serializeCartridge(oldCartridge as Record<string, any>) : undefined,
      newValue: { ...serialized, batchId, batchNo: batch?.batchNo, released },
      req,
    });
    res.json(ok(serialized));
  } catch (err) {
    next(err);
  }
}
