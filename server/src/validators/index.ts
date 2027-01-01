import { z } from 'zod';
import { Role } from '../types/enums.js';

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const createUserSchema = z.object({
  employeeId: z.string().min(1),
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  role: z.nativeEnum(Role),
  department: z.string().optional(),
  permissions: z.array(z.string().trim().min(1)).max(100).optional(),
});

export const updateUserSchema = z.object({
  name: z.string().min(1).optional(),
  email: z.string().email().optional(),
  password: z.string().min(8).optional(),
  role: z.nativeEnum(Role).optional(),
  department: z.string().optional(),
  isActive: z.boolean().optional(),
  permissions: z.array(z.string().trim().min(1)).max(100).optional(),
  resetPermissions: z.boolean().optional(),
});

export const resetPasswordSchema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

/** Sterility & expiry dates are stamped when sterilization starts, not at creation. */
export const createBatchSchema = z.object({
  productId: z.string().min(1),
  batchNo: z.string().trim().min(1, 'Batch number is required').max(120),
  batchSize: z.number().int().positive(),
  manufacturingDate: z.string().or(z.date()),
  /** Catalogue number chosen from the product's configured options. */
  catalogueNo: z.string().trim().min(1, 'Catalogue number is required').max(120),
  /** Size / spec for this batch, e.g. "10X22". */
  size: z.string().trim().min(1, 'Size / spec is required').max(80),
});

export const updateBatchDraftSchema = z.object({
  batchSize: z.number().int().positive().optional(),
  manufacturingDate: z.string().or(z.date()).optional(),
  expiryDate: z.string().or(z.date()).optional(),
});

const DEFAULT_STAGES = [
  'RAW_MATERIAL_QC',
  'MANUFACTURING',
  'IN_PROCESS_QC',
  'VISUAL_INSPECTION',
  'PACKING',
  'SEALING',
  'STERILIZATION',
  'LABELLING',
  'STERILITY_TEST',
  'BET_TEST',
  'QA_REVIEW',
  'FINISHED_GOODS',
  'DISPATCH',
];

const sealingModeSchema = z.object({
  mode: z.enum(['paper', 'tyvek', 'blister']),
  temperatureC: z.number().positive(),
  sopRef: z.string().trim().min(1),
});

export const sectionFieldSchema = z.object({
  key: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(120),
  type: z.enum([
    'text',
    'textarea',
    'number',
    'date',
    'time',
    'select',
    'radio',
    'checkbox',
    /** System-user picker (e.g. "Done by"); requires an e-signature on save. */
    'user',
  ]),
  /** Known values for this column: choices for select/radio, suggestions otherwise. */
  options: z.array(z.string().trim().min(1)).max(50).optional(),
  required: z.boolean().optional(),
  /** Roles allowed to change this field's value. */
  roles: z.array(z.string().trim().min(1)).max(20).optional(),
  /** Specific user ids allowed to change this field's value. */
  users: z.array(z.string().trim().min(1)).max(20).optional(),
});

export const bmrSectionSchema = z.object({
  key: z.string().trim().min(1).max(60),
  title: z.string().trim().max(160).optional(),
  /** Extra centred headings printed under the section title. */
  headings: z.array(z.string().trim().min(1).max(160)).max(20).optional(),
  instructionHeading: z.string().trim().max(160).optional(),
  instructions: z.array(z.string().trim().min(1)).max(60).optional(),
  tableHeading: z.string().trim().max(200).optional(),
  columns: z.array(z.string().trim().max(80)).max(20).optional(),
  fields: z.array(sectionFieldSchema).max(40).optional(),
  labels: z.record(z.string().max(60), z.string().trim().max(200)).optional(),
  enabled: z.boolean().optional(),
  /** Per-section print choices (default true when omitted). */
  instructionHeadingEnabled: z.boolean().optional(),
  instructionsEnabled: z.boolean().optional(),
  tableEnabled: z.boolean().optional(),
  /** How the section's fields are laid out: table rows or a name/value list. */
  layout: z.enum(['table', 'keyValue']).optional(),
});

export const createProductSchema = z.object({
  name: z.string().trim().min(1),
  catalogueNo: z.string().trim().min(1).optional(),
  catalogueNos: z.array(z.string().trim().min(1)).max(500).optional(),
  size: z.string().trim().max(120).optional(),
  sizes: z.array(z.string().trim().min(1)).max(300).optional(),
  variants: z.array(z.string().trim().min(1)).max(200).optional(),
  category: z.string().trim().max(120).optional(),
  description: z.string().trim().optional(),
  defaultBatchSize: z.number().int().positive().optional(),
  shelfLifeMonths: z.number().int().positive().default(60),
  processTemplate: z
    .object({
      name: z.string().trim().min(1).optional(),
      sealingTemperatureC: z.number().positive().default(200),
      sealingSopRef: z.string().trim().min(1).default('SOP/MF/011'),
      sealingDurationSeconds: z.number().positive().default(3),
      sterilizationTemperatureC: z.number().positive().default(55),
      sterilizationDurationHours: z.number().positive().default(4),
      etoCartridgeGrams: z.number().positive().default(40),
      sterilizationSopRef: z.string().trim().min(1).default('SOP/MF/008'),
      sterilitySop: z.string().trim().min(1).default('SOP/QC/004'),
      betSop: z.string().trim().min(1).default('SOP/QC/005'),
      storageCondition: z.string().trim().min(1).default('Store at Room Temperature'),
      rmQcChecks: z.array(z.string().trim().min(1)).optional(),
      ipqcChecks: z.array(z.string().trim().min(1)).optional(),
      docId: z.string().trim().optional(),
      bmrIssueNo: z.string().trim().optional(),
      bmrEffectiveDate: z.string().trim().optional(),
      manufacturingInstruction: z.string().trim().optional(),
      rawMaterials: z.array(z.string().trim().min(1)).optional(),
      manufacturingSteps: z.array(z.string().trim().min(1)).optional(),
      sealingModes: z.array(sealingModeSchema).optional(),
      packingType: z.enum(['pouch', 'blisterTray']).optional(),
      extraSections: z.array(z.enum(['CONTROL_SAMPLE', 'LABEL_OF_PRODUCT'])).optional(),
      optionalStages: z.array(z.enum(['PACKING', 'SEALING'])).optional(),
      sections: z.array(bmrSectionSchema).max(30).optional(),
    })
    .optional(),
});

export const updateProductSchema = z.object({
  name: z.string().trim().min(1).optional(),
  catalogueNo: z.string().trim().min(1).optional(),
  catalogueNos: z.array(z.string().trim().min(1)).max(500).optional(),
  size: z.string().trim().max(120).optional(),
  sizes: z.array(z.string().trim().min(1)).max(300).optional(),
  variants: z.array(z.string().trim().min(1)).max(200).optional(),
  category: z.string().trim().max(120).optional(),
  description: z.string().trim().optional(),
  defaultBatchSize: z.number().int().positive().optional(),
  shelfLifeMonths: z.number().int().positive().optional(),
  isActive: z.boolean().optional(),
});

export const updateProductTemplateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  sealingTemperatureC: z.number().positive().optional(),
  sealingSopRef: z.string().trim().min(1).optional(),
  sealingDurationSeconds: z.number().positive().optional(),
  sterilizationTemperatureC: z.number().positive().optional(),
  sterilizationDurationHours: z.number().positive().optional(),
  etoCartridgeGrams: z.number().positive().optional(),
  sterilizationSopRef: z.string().trim().min(1).optional(),
  sterilitySop: z.string().trim().min(1).optional(),
  betSop: z.string().trim().min(1).optional(),
  storageCondition: z.string().trim().min(1).optional(),
  rmQcChecks: z.array(z.string().trim().min(1)).optional(),
  ipqcChecks: z.array(z.string().trim().min(1)).optional(),
  docId: z.string().trim().optional(),
  bmrIssueNo: z.string().trim().optional(),
  bmrEffectiveDate: z.string().trim().optional(),
  manufacturingInstruction: z.string().trim().optional(),
  rawMaterials: z.array(z.string().trim().min(1)).optional(),
  manufacturingSteps: z.array(z.string().trim().min(1)).optional(),
  sealingModes: z.array(sealingModeSchema).optional(),
  packingType: z.enum(['pouch', 'blisterTray']).optional(),
  extraSections: z.array(z.enum(['CONTROL_SAMPLE', 'LABEL_OF_PRODUCT'])).optional(),
  optionalStages: z.array(z.enum(['PACKING', 'SEALING'])).optional(),
  sections: z.array(bmrSectionSchema).max(30).optional(),
});

export { DEFAULT_STAGES };
