import { NextFunction, Request, Response } from 'express';
import { EtoCartridge } from '../models/EtoCartridge.js';
import { writeAudit } from '../audit/auditLogger.js';
import { AppError, ok } from '../utils/errors.js';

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
