export type Role =
  | 'ADMIN'
  | 'PRODUCTION_CHEMIST'
  | 'QC_OFFICER'
  | 'PACKING_OPERATOR'
  | 'STERILIZATION_OPERATOR'
  | 'QA_APPROVER'
  | 'DISPATCH_USER';

export type BatchStatus =
  | 'DRAFT'
  | 'RAW_MATERIAL_QC'
  | 'RAW_MATERIAL_APPROVED'
  | 'MATERIAL_ISSUED'
  | 'MANUFACTURING'
  | 'IN_PROCESS_QC'
  | 'VISUAL_INSPECTION'
  | 'PACKING'
  | 'SEALING'
  | 'STERILIZATION'
  | 'LABELLING'
  | 'STERILITY_TEST'
  | 'BET_TEST'
  | 'QA_REVIEW'
  | 'RELEASED'
  | 'FINISHED_GOODS'
  | 'DISPATCHED'
  | 'ON_HOLD'
  | 'REJECTED'
  | 'CANCELLED'
  | 'ARCHIVED';

export interface User {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  role: Role;
  department?: string;
  permissions: string[];
}

export interface Product {
  _id: string;
  name: string;
  catalogueNo: string;
  catalogueNos?: string[];
  size?: string;
  sizes?: string[];
  variants?: string[];
  category?: string;
  description?: string;
  defaultBatchSize?: number;
  shelfLifeMonths: number;
  isActive: boolean;
  processTemplateId?:
    | string
    | {
        _id: string;
        name: string;
        sealingParams?: { temperatureC: number; sopRef: string; dwellSeconds?: number };
        sterilizationParams?: {
          temperatureC: number;
          durationHours: number;
          etoCartridgeGrams: number;
          sopRef: string;
        };
        sterilitySop?: string;
        betSop?: string;
        storageCondition?: string;
        rmQcChecks?: string[];
        ipqcChecks?: string[];
        /** Product-centric (v2) BMR template fields */
        docId?: string;
        bmrIssueNo?: string;
        bmrEffectiveDate?: string;
        manufacturingInstruction?: string;
        rawMaterials?: Array<{ name: string }>;
        manufacturingSteps?: Array<{ step: string }>;
        sealingModes?: Array<{
          mode: 'paper' | 'tyvek' | 'blister';
          temperatureC: number;
          sopRef: string;
        }>;
        packingType?: 'pouch' | 'blisterTray';
        extraSections?: string[];
        optionalStages?: string[];
        sections?: Array<{
          key: string;
          title?: string;
          /** Extra centred headings printed under the section title. */
          headings?: string[];
          instructionHeading?: string;
          instructions?: string[];
          tableHeading?: string;
          columns?: string[];
          fields?: Array<{
            key: string;
            label: string;
            type:
              | 'text'
              | 'textarea'
              | 'number'
              | 'date'
              | 'time'
              | 'select'
              | 'radio'
              | 'checkbox'
              | 'user';
            /** Known values: choices for select/radio, suggestions otherwise. */
            options?: string[];
            required?: boolean;
            /** Roles allowed to change this field. */
            roles?: string[];
            /** Specific user ids allowed to change this field. */
            users?: string[];
          }>;
          labels?: Record<string, string>;
          enabled?: boolean;
          /** Per-section print choices (default true). */
          instructionHeadingEnabled?: boolean;
          instructionsEnabled?: boolean;
          tableEnabled?: boolean;
          /** 'table' = rows of columns; 'keyValue' = name/value field list. */
          layout?: 'table' | 'keyValue';
        }>;
      };
}

export interface TimelineItem {
  key: string;
  label: string;
  state: 'complete' | 'current' | 'upcoming';
}

export type StageSignatureMode = 'DONE_BY' | 'CHECKED_BY' | 'BOTH';

export interface SignRoleOption {
  id: string;
  label: string;
  userId?: string;
}

export interface ProcessStage extends TimelineItem {
  sectionId: string;
  title: string;
  order: number;
  lockState: string;
  signatureMode?: StageSignatureMode;
  requiredRoles?: string[];
  signRoles?: SignRoleOption[];
  roleAssignments?: Record<string, string>;
  roleSignatures?: Record<string, Record<string, unknown>>;
  completedAt?: string;
  completedByName?: string;
  completedByRole?: string;
  signature?: Record<string, unknown>;
  doneByUserId?: string;
  checkedByUserId?: string;
  doneBy?: Record<string, unknown>;
  checkedBy?: Record<string, unknown>;
  throwbackReason?: string;
  thrownBackAt?: string;
  thrownBackByName?: string;
}

export interface BatchListItem {
  id: string;
  batchNo: string;
  productName: string;
  catalogueNo: string;
  size?: string;
  batchSize: number;
  manufacturingDate: string;
  /** Set when sterilization starts. */
  sterilityDate?: string | null;
  /** Set with the sterility date: sterility date + shelf life - 1 day. */
  expiryDate?: string | null;
  status: BatchStatus;
  progressPercent: number;
  createdAt: string;
}

/** Minimal user record returned by GET /users/options (template editor). */
export interface UserOption {
  id: string;
  name: string;
  email: string;
  role: Role;
  employeeId: string;
}

export interface BatchDetail extends BatchListItem {
  productId: string;
  processParamsSnapshot: Record<string, unknown>;
  stages: Record<string, unknown>;
  timeline: TimelineItem[];
  processStages?: ProcessStage[];
  templateStagesEnabled?: boolean;
  statusHistory: Array<{
    status: BatchStatus;
    at: string;
    reason?: string;
  }>;
  currentRevision: number;
  bmrTemplateId?: string;
  bmrTemplateVersion?: number;
  bmrTemplateSnapshot?: {
    templateId?: string;
    templateName?: string;
    version?: number;
    revisionNo?: number;
    issueNo?: string;
    docId?: string;
    effectiveDate?: string;
    override?: boolean;
    capturedAt?: string;
    document?: Record<string, unknown>;
  };
  bmrData?: Record<string, unknown>;
}

export interface DashboardSummary {
  activeBatches: number;
  pendingQc: number;
  readyFg: number;
  pendingApprovals: number;
  sterilization: number;
  dispatch: number;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
  };
}
