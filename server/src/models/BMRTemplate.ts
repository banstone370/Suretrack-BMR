import mongoose, { Document, Schema, Types } from 'mongoose';

export type BMRTemplateStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED';

export interface IBMRTemplate extends Document {
  name: string;
  description?: string;
  status: BMRTemplateStatus;
  docId?: string;
  issueNo: string;
  revisionNo: number;
  effectiveDate?: string;
  /** Current working document (schema-driven JSON: page, header, footer, sections). */
  document: Record<string, unknown>;
  /** Monotonic snapshot counter; every save/transition creates a BMRTemplateVersion. */
  version: number;
  /** Latest DRAFT version id (for quick reference). */
  draftVersionId?: Types.ObjectId;
  /** Approved/published snapshot currently in force for new batches. */
  publishedVersionId?: Types.ObjectId;
  /** Latest APPROVED snapshot (when approved but not yet published). */
  approvedVersionId?: Types.ObjectId;
  sourceTemplateId?: Types.ObjectId;
  /** Status before archiving, used when restoring. */
  previousStatus?: string;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  archivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const bmrTemplateSchema = new Schema<IBMRTemplate>(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    status: {
      type: String,
      enum: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED'],
      default: 'DRAFT',
      index: true,
    },
    docId: { type: String, trim: true },
    issueNo: { type: String, trim: true, default: '01' },
    revisionNo: { type: Number, default: 1, min: 1 },
    effectiveDate: { type: String, trim: true },
    document: { type: Schema.Types.Mixed, default: () => ({}) },
    version: { type: Number, default: 1 },
    draftVersionId: { type: Schema.Types.ObjectId, ref: 'BMRTemplateVersion' },
    publishedVersionId: { type: Schema.Types.ObjectId, ref: 'BMRTemplateVersion' },
    approvedVersionId: { type: Schema.Types.ObjectId, ref: 'BMRTemplateVersion' },
    sourceTemplateId: { type: Schema.Types.ObjectId, ref: 'BMRTemplate' },
    previousStatus: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    archivedAt: Date,
  },
  { timestamps: true },
);

bmrTemplateSchema.index({ status: 1, updatedAt: -1 });
bmrTemplateSchema.index({ name: 'text', docId: 'text' });

export const BMRTemplate = mongoose.model<IBMRTemplate>('BMRTemplate', bmrTemplateSchema);
