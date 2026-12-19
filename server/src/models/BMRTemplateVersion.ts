import mongoose, { Document, Schema, Types } from 'mongoose';

export type BMRTemplateVersionStatus =
  | 'DRAFT'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'PUBLISHED'
  | 'SUPERSEDED';

/**
 * Immutable snapshot of a template's controlled document at a point in time.
 * Approved/published snapshots are never modified (except status SUPERSEDED).
 */
export interface IBMRTemplateVersion extends Document {
  templateId: Types.ObjectId;
  version: number;
  revisionNo: number;
  issueNo: string;
  docId?: string;
  effectiveDate?: string;
  status: BMRTemplateVersionStatus;
  name: string;
  document: Record<string, unknown>;
  changeNote?: string;
  createdBy?: Types.ObjectId;
  createdByName?: string;
  submittedBy?: Types.ObjectId;
  submittedAt?: Date;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  publishedBy?: Types.ObjectId;
  publishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const bmrTemplateVersionSchema = new Schema<IBMRTemplateVersion>(
  {
    templateId: { type: Schema.Types.ObjectId, ref: 'BMRTemplate', required: true, index: true },
    version: { type: Number, required: true },
    revisionNo: { type: Number, required: true },
    issueNo: { type: String, default: '01' },
    docId: { type: String },
    effectiveDate: { type: String },
    status: {
      type: String,
      enum: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED'],
      default: 'DRAFT',
      index: true,
    },
    name: { type: String, required: true },
    document: { type: Schema.Types.Mixed, default: () => ({}) },
    changeNote: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: String,
    submittedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    submittedAt: Date,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: String,
    approvedAt: Date,
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publishedAt: Date,
  },
  { timestamps: true },
);

bmrTemplateVersionSchema.index({ templateId: 1, version: -1 }, { unique: true });

export const BMRTemplateVersion = mongoose.model<IBMRTemplateVersion>(
  'BMRTemplateVersion',
  bmrTemplateVersionSchema,
);
