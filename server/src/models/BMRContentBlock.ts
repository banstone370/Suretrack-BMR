import mongoose, { Document, Schema, Types } from 'mongoose';

/**
 * Reusable section (kind = 'SECTION': a full BMR section object) or reusable
 * content block (kind = 'ELEMENT': one or more elements).
 */
export interface IBMRContentBlock extends Document {
  name: string;
  description?: string;
  kind: 'SECTION' | 'ELEMENT';
  content: Record<string, unknown>;
  createdBy?: Types.ObjectId;
  createdByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const bmrContentBlockSchema = new Schema<IBMRContentBlock>(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    kind: { type: String, enum: ['SECTION', 'ELEMENT'], default: 'SECTION' },
    content: { type: Schema.Types.Mixed, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: String,
  },
  { timestamps: true },
);

export const BMRContentBlock = mongoose.model<IBMRContentBlock>(
  'BMRContentBlock',
  bmrContentBlockSchema,
);
