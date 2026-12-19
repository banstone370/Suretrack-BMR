import mongoose, { Document, Schema, Types } from 'mongoose';

/** Electronic approval record for a template version. */
export interface IBMRTemplateApproval extends Document {
  templateId: Types.ObjectId;
  versionId?: Types.ObjectId;
  version: number;
  revisionNo: number;
  action: 'SUBMIT_REVIEW' | 'APPROVE' | 'REJECT' | 'PUBLISH' | 'ARCHIVE' | 'RESTORE';
  role?: string;
  designation?: string;
  userId?: Types.ObjectId;
  userName?: string;
  employeeId?: string;
  comment?: string;
  statement?: string;
  method?: 'PASSWORD' | 'SYSTEM';
  decidedAt: Date;
  createdAt: Date;
}

const bmrTemplateApprovalSchema = new Schema<IBMRTemplateApproval>(
  {
    templateId: { type: Schema.Types.ObjectId, ref: 'BMRTemplate', required: true, index: true },
    versionId: { type: Schema.Types.ObjectId, ref: 'BMRTemplateVersion' },
    version: { type: Number, required: true },
    revisionNo: { type: Number, required: true },
    action: {
      type: String,
      enum: ['SUBMIT_REVIEW', 'APPROVE', 'REJECT', 'PUBLISH', 'ARCHIVE', 'RESTORE'],
      required: true,
    },
    role: String,
    designation: String,
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    userName: String,
    employeeId: String,
    comment: String,
    statement: String,
    method: { type: String, enum: ['PASSWORD', 'SYSTEM'] },
    decidedAt: { type: Date, default: Date.now },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const BMRTemplateApproval = mongoose.model<IBMRTemplateApproval>(
  'BMRTemplateApproval',
  bmrTemplateApprovalSchema,
);
