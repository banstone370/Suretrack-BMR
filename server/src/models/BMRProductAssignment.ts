import mongoose, { Document, Schema, Types } from 'mongoose';

/** Links a product to the BMR template it uses (optionally with a product-specific override). */
export interface IBMRProductAssignment extends Document {
  templateId: Types.ObjectId;
  productId: Types.ObjectId;
  /** Product-specific document override; master template is never modified. */
  overrideDocument?: Record<string, unknown>;
  assignedBy?: Types.ObjectId;
  assignedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const bmrProductAssignmentSchema = new Schema<IBMRProductAssignment>(
  {
    templateId: { type: Schema.Types.ObjectId, ref: 'BMRTemplate', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, unique: true },
    overrideDocument: { type: Schema.Types.Mixed },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    assignedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

export const BMRProductAssignment = mongoose.model<IBMRProductAssignment>(
  'BMRProductAssignment',
  bmrProductAssignmentSchema,
);
