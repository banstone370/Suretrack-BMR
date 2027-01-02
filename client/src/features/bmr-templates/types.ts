export type BmrTemplateStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED';

export interface BmrElement {
  id: string;
  type: string;
  props: Record<string, any>;
  columns?: Array<{ id: string; elements: BmrElement[] }>;
  elements?: BmrElement[];
}

export type BmrSectionSignatureMode = 'DONE_BY' | 'CHECKED_BY' | 'BOTH';

export interface BmrSignRole {
  id: string;
  label: string;
  userId?: string;
}

export interface BmrSection {
  id: string;
  key: string;
  title: string;
  hidden?: boolean;
  pageBreakBefore?: boolean;
  instructions?: string;
  /** Legacy single SOP source applied to every {data_sop} in section instructions. */
  sopSelection?: string;
  /** Per-occurrence SOP sources for each {data_sop} in section instructions. */
  sopSelections?: string[];
  background?: string;
  padding?: number;
  condition?: { field: string; operator: string; value?: string };
  signatureMode?: BmrSectionSignatureMode;
  /** Ordered customizable sign-off roles (e.g. DONE_BY, CHECKED_BY, VERIFIED_BY). */
  signRoles?: BmrSignRole[];
  doneByUserId?: string;
  checkedByUserId?: string;
  elements: BmrElement[];
}

export interface BmrDocument {
  schemaVersion: number;
  page: {
    size: string;
    orientation: 'portrait' | 'landscape';
    margins: { top: number; right: number; bottom: number; left: number };
    background?: string;
  };
  header: Record<string, any>;
  footer: Record<string, any>;
  settings?: {
    /** When true, ETO/sterilization BMR sections can select an ETO cartridge batch and consume stock. */
    etoStockEnabled?: boolean;
  };
  sections: BmrSection[];
}

export interface BmrVersionSummary {
  id: string;
  version: number;
  revisionNo: number;
  issueNo?: string;
  docId?: string;
  effectiveDate?: string;
  status: 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'SUPERSEDED';
  name: string;
  changeNote?: string;
  createdByName?: string;
  createdAt: string;
  submittedAt?: string;
  approvedByName?: string;
  approvedAt?: string;
  publishedAt?: string;
}

export interface BmrApprovalRecord {
  id: string;
  version: number;
  revisionNo: number;
  action: string;
  role?: string;
  designation?: string;
  userName?: string;
  employeeId?: string;
  comment?: string;
  statement?: string;
  method?: string;
  decidedAt: string;
}

export interface BmrAssignmentRecord {
  productId: string;
  hasOverride: boolean;
  assignedAt?: string;
}

export interface BmrTemplateSummary {
  id: string;
  name: string;
  description?: string;
  status: BmrTemplateStatus;
  docId?: string;
  issueNo: string;
  revisionNo: number;
  effectiveDate?: string;
  version: number;
  publishedVersionId?: string;
  approvedVersionId?: string;
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
  sectionCount: number;
  elementCount: number;
  assignedProductIds: string[];
  assignedCount: number;
  overrideProductIds: string[];
}

export interface BmrTemplateDetail extends BmrTemplateSummary {
  document: BmrDocument;
  versions: BmrVersionSummary[];
  approvals: BmrApprovalRecord[];
  assignments: BmrAssignmentRecord[];
}

export interface BmrContentBlock {
  id: string;
  name: string;
  description?: string;
  kind: 'SECTION' | 'ELEMENT';
  content: Record<string, any>;
  createdByName?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface BmrActivityRow {
  id: string;
  action: string;
  actorName?: string;
  actorEmployeeId?: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string;
  createdAt: string;
}

export interface BmrAsset {
  id: string;
  url: string;
  name: string;
  mimeType: string;
  size: number;
}
