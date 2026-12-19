import { z } from 'zod';

const dateString = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Expected YYYY-MM-DD');

export const createBmrTemplateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).optional(),
  docId: z.string().trim().max(120).optional(),
  issueNo: z.string().trim().max(40).optional(),
  effectiveDate: dateString.optional(),
  document: z.unknown().optional(),
});

export const updateBmrTemplateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  docId: z.string().trim().max(120).optional(),
  issueNo: z.string().trim().max(40).optional(),
  effectiveDate: dateString.optional(),
  document: z.unknown().optional(),
  changeNote: z.string().trim().max(500).optional(),
});

export const duplicateBmrTemplateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
});

export const approveBmrTemplateSchema = z.object({
  password: z.string().min(1, 'Password is required for the electronic signature'),
  comment: z.string().trim().max(1000).optional(),
  designation: z.string().trim().max(120).optional(),
  statement: z.string().trim().max(500).optional(),
});

export const rejectBmrTemplateSchema = z.object({
  reason: z.string().trim().min(2, 'A rejection reason is required').max(1000),
});

export const publishBmrTemplateSchema = z.object({
  effectiveDate: dateString.optional(),
  issueNo: z.string().trim().max(40).optional(),
});

export const assignBmrTemplateSchema = z.object({
  productIds: z.array(z.string().trim().min(1)).min(1).max(1000),
});

export const overrideBmrTemplateSchema = z.object({
  overrideDocument: z.unknown().nullable().optional(),
});

export const bmrBlockSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).optional(),
  kind: z.enum(['SECTION', 'ELEMENT']),
  content: z.unknown(),
});

export const updateBmrBlockSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  content: z.unknown().optional(),
});

export const previewBmrTemplateSchema = z.object({
  document: z.unknown().optional(),
  batchId: z.string().trim().optional(),
  productId: z.string().trim().optional(),
});

export const saveBatchBmrDataSchema = z.object({
  data: z.record(z.string(), z.unknown()),
  reason: z.string().trim().max(500).optional(),
});
