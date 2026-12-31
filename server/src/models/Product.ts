import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IProduct extends Document {
  name: string;
  catalogueNo: string;
  /** All catalogue numbers configured for this product (catalogueNo is the primary/first). */
  catalogueNos?: string[];
  size?: string;
  /** All size / length options configured for this product (e.g. "18G X 10 cm"). */
  sizes?: string[];
  /** All type / variant options configured for this product. */
  variants?: string[];
  /** Product category, e.g. "Cardiology". */
  category?: string;
  description?: string;
  defaultBatchSize?: number;
  shelfLifeMonths: number;
  processTemplateId?: Types.ObjectId;
  /** Dynamic BMR template assigned to this product (Builder module). */
  bmrTemplateId?: Types.ObjectId;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const productSchema = new Schema<IProduct>(
  {
    name: { type: String, required: true, trim: true },
    catalogueNo: { type: String, required: true, unique: true, trim: true },
    catalogueNos: { type: [String], default: [] },
    size: { type: String, trim: true },
    sizes: { type: [String], default: [] },
    variants: { type: [String], default: [] },
    category: { type: String, trim: true },
    description: { type: String },
    defaultBatchSize: { type: Number },
    shelfLifeMonths: { type: Number, required: true, default: 60 },
    processTemplateId: { type: Schema.Types.ObjectId, ref: 'ProcessTemplate' },
    bmrTemplateId: { type: Schema.Types.ObjectId, ref: 'BMRTemplate', index: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const Product = mongoose.model<IProduct>('Product', productSchema);
