import mongoose, { Document, Schema, Types } from 'mongoose';

export type EtoCartridgeStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'USED'
  | 'EXPIRED'
  | 'QUARANTINE';

export interface IEtoCartridgeUsedByBatch {
  batchId: Types.ObjectId;
  batchNo?: string;
  sectionId: string;
  usedAt: Date;
  /** Shared stock unit id: batches registered in one Use action consume together. */
  stockUnitId?: string;
}

export interface IEtoCartridge extends Document {
  cartridgeBatchNo: string;
  manufacturer: string;
  receivedDate: Date;
  expiryDate: Date;
  quantityGrams: number;
  quantityRemainingGrams: number;
  /** Number of batch uses remaining from this cartridge/batch (one unit per batch section). */
  stockQuantity: number;
  /** Ledger of batch sections that consumed one stock unit from this cartridge. */
  usedByBatches: IEtoCartridgeUsedByBatch[];
  status: EtoCartridgeStatus;
  usedForBatchId?: Types.ObjectId;
  usedDate?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const usedByBatchSchema = new Schema<IEtoCartridgeUsedByBatch>(
  {
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    batchNo: String,
    sectionId: { type: String, required: true },
    usedAt: { type: Date, default: () => new Date() },
    stockUnitId: String,
  },
  { _id: false },
);

const etoCartridgeSchema = new Schema<IEtoCartridge>(
  {
    cartridgeBatchNo: { type: String, required: true, unique: true, trim: true },
    manufacturer: { type: String, required: true },
    receivedDate: { type: Date, required: true },
    expiryDate: { type: Date, required: true },
    quantityGrams: { type: Number, required: true, min: 0 },
    quantityRemainingGrams: { type: Number, required: true, min: 0 },
    // No schema default: legacy documents that predate stock tracking must be
    // detected and normalised by the controller/service instead of silently
    // being hydrated as stock 1 even when their status is USED.
    stockQuantity: { type: Number, min: 0 },
    usedByBatches: { type: [usedByBatchSchema], default: () => [] },
    status: {
      type: String,
      enum: ['AVAILABLE', 'RESERVED', 'USED', 'EXPIRED', 'QUARANTINE'],
      default: 'AVAILABLE',
    },
    usedForBatchId: { type: Schema.Types.ObjectId, ref: 'Batch' },
    usedDate: Date,
  },
  { timestamps: true },
);

etoCartridgeSchema.index({ status: 1 });

export const EtoCartridge = mongoose.model<IEtoCartridge>('EtoCartridge', etoCartridgeSchema);
