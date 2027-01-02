/**
 * Schema-driven BMR document model.
 *
 * A template document is plain JSON ({ page, header, footer, sections }) where
 * every section is an independent ordered list of content elements. Nothing in
 * this file hardcodes products, sections, tables or page structures — the
 * same schema is rendered by the visual editor (canvas preview) and the
 * server-side PDF engine.
 */
import {
  legacyAssigneesFromRoles,
  legacySignatureModeFromRoles,
  normalizeSignRoles,
} from './bmrSignRoles.js';
import { computeExpiryDate } from '../utils/expiry.js';

export const ELEMENT_TYPES = [
  // Text
  'heading',
  'subheading',
  'paragraph',
  'richText',
  'bulletList',
  'numberedList',
  'instructions',
  'notes',
  'divider',
  'spacer',
  // Data
  'text',
  'textarea',
  'number',
  'decimal',
  'date',
  'time',
  'datetime',
  'select',
  'radio',
  'checkbox',
  'yesno',
  'passfail',
  'calculated',
  'productInfo',
  'batchInfo',
  // Tables (generic table element; props.tableKind styles the preset)
  'table',
  // Media
  'image',
  'imageGallery',
  'imageCaption',
  'attachment',
  'pdfAttachment',
  'productLabel',
  'qrCode',
  'barcode',
  // Approval
  'signature',
  'authorizedSignature',
  'preparedBy',
  'checkedBy',
  'verifiedBy',
  'approvedBy',
  'designation',
  'approvalDate',
  'digitalSignature',
  // Layout
  'columns',
  'container',
  'pageBreak',
] as const;

export type ElementType = (typeof ELEMENT_TYPES)[number];

export const TABLE_COLUMN_TYPES = [
  'text',
  'textarea',
  'number',
  'decimal',
  'date',
  'time',
  'datetime',
  'select',
  'dropdown',
  'checkbox',
  'yesno',
  'passfail',
  'image',
  'calculated',
  'signature',
] as const;

export type TableColumnType = (typeof TABLE_COLUMN_TYPES)[number];

export const DATA_BINDINGS: Array<{ value: string; label: string; group: string }> = [
  { value: 'batch.batchNo', label: 'Batch number', group: 'Batch' },
  { value: 'batch.productName', label: 'Product name (with size)', group: 'Batch' },
  { value: 'batch.catalogueNo', label: 'Catalogue number', group: 'Batch' },
  { value: 'batch.size', label: 'Size / specification', group: 'Batch' },
  { value: 'batch.batchSize', label: 'Batch size', group: 'Batch' },
  { value: 'batch.manufacturingDate', label: 'Manufacturing date', group: 'Batch' },
  { value: 'batch.sterilityDate', label: 'Sterility date', group: 'Batch' },
  { value: 'batch.expiryDate', label: 'Expiry date', group: 'Batch' },
  { value: 'batch.status', label: 'Batch status', group: 'Batch' },
  { value: 'batch.currentRevision', label: 'Batch record revision', group: 'Batch' },
  { value: 'batch.createdAt', label: 'Batch created at', group: 'Batch' },
  { value: 'product.name', label: 'Product name', group: 'Product' },
  { value: 'product.catalogueNo', label: 'Product catalogue number', group: 'Product' },
  { value: 'product.size', label: 'Product size', group: 'Product' },
  { value: 'product.description', label: 'Product description', group: 'Product' },
  { value: 'product.shelfLifeMonths', label: 'Shelf life (months)', group: 'Product' },
  { value: 'product.defaultBatchSize', label: 'Default batch size', group: 'Product' },
  { value: 'template.docId', label: 'Document ID', group: 'Document' },
  { value: 'template.issueNo', label: 'Issue number', group: 'Document' },
  { value: 'template.revisionNo', label: 'Revision number', group: 'Document' },
  { value: 'template.effectiveDate', label: 'Effective date', group: 'Document' },
  { value: 'template.name', label: 'Template name', group: 'Document' },
  { value: 'process.sterilizationParams.temperatureC', label: 'Sterilization temperature (°C)', group: 'Process' },
  { value: 'process.sterilizationParams.durationHours', label: 'Sterilization duration (hours)', group: 'Process' },
  { value: 'process.sterilizationParams.etoCartridgeGrams', label: 'ETO cartridge (g)', group: 'Process' },
  { value: 'process.sterilizationParams.sopRef', label: 'Sterilization SOP', group: 'Process' },
  { value: 'process.sealingParams.temperatureC', label: 'Sealing temperature (°C)', group: 'Process' },
  { value: 'process.sealingParams.sopRef', label: 'Sealing SOP', group: 'Process' },
  { value: 'process.sterilitySop', label: 'Sterility test SOP', group: 'Process' },
  { value: 'process.betSop', label: 'BET test SOP', group: 'Process' },
  { value: 'process.storageCondition', label: 'Storage condition', group: 'Process' },
  { value: 'process.manufacturingInstruction', label: 'Manufacturing instruction', group: 'Process' },
  { value: 'attachments.count', label: 'Attachment count', group: 'Attachments' },
  { value: 'attachments.summary', label: 'Attachment list (summary)', group: 'Attachments' },
  { value: 'stages.rawMaterialQc.checks', label: 'Raw material QC checks (table)', group: 'Stage data' },
  { value: 'stages.rawMaterialConsumption.lines', label: 'Raw material consumption lines (table)', group: 'Stage data' },
  { value: 'stages.manufacturing.steps', label: 'Manufacturing steps (table)', group: 'Stage data' },
  { value: 'stages.manufacturing.process', label: 'Manufacturing process text', group: 'Stage data' },
  { value: 'stages.inProcessQc.checks', label: 'In-process QC checks (table)', group: 'Stage data' },
  { value: 'stages.visualInspection', label: 'Visual inspection data', group: 'Stage data' },
  { value: 'stages.packing', label: 'Packing data', group: 'Stage data' },
  { value: 'stages.sealing', label: 'Sealing data', group: 'Stage data' },
  { value: 'stages.sterilization', label: 'Sterilization data', group: 'Stage data' },
  { value: 'stages.labelling', label: 'Labelling data', group: 'Stage data' },
  { value: 'stages.sterilityTest', label: 'Sterility test data', group: 'Stage data' },
  { value: 'stages.betTest', label: 'BET test data', group: 'Stage data' },
  { value: 'stages.qaReview', label: 'QA review data', group: 'Stage data' },
  { value: 'stages.finishedGoods', label: 'Finished goods data', group: 'Stage data' },
];

export type FieldValue = string | number | boolean | null | undefined;

export interface VisibilityRule {
  field: string;
  operator:
    | 'equals'
    | 'notEquals'
    | 'contains'
    | 'notContains'
    | 'notEmpty'
    | 'empty'
    | 'gt'
    | 'gte'
    | 'lt'
    | 'lte';
  value?: string;
}

export interface DocumentLike {
  schemaVersion?: number;
  page?: Record<string, any>;
  header?: Record<string, any>;
  footer?: Record<string, any>;
  settings?: {
    /** When true, ETO/sterilization BMR sections can select an ETO cartridge batch and consume stock. */
    etoStockEnabled?: boolean;
  };
  sections?: Array<Record<string, any>>;
  [key: string]: unknown;
}

let uidCounter = 0;
export function makeId(prefix = 'el'): string {
  uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${uidCounter.toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export function defaultTableColumns(kind = 'dynamic'): Array<Record<string, any>> {
  const col = (label: string, type: string, width: number, extra: Record<string, any> = {}) => ({
    id: makeId('col'),
    key: label.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
    label,
    type,
    width,
    align: 'left',
    binding: '',
    options: [],
    formula: '',
    ...extra,
  });
  switch (kind) {
    case 'inspection':
      return [
        col('Check / Parameter', 'text', 34, { binding: 'process' }),
        col('Observation', 'textarea', 26, { binding: 'observation' }),
        col('Result', 'passfail', 14, { binding: 'result' }),
        col('Checked By', 'signature', 26, { binding: 'checkedBy' }),
      ];
    case 'materialConsumption':
      return [
        col('Raw Material', 'text', 28, { binding: 'rawMaterialName' }),
        col('Supplier Batch No.', 'text', 20, { binding: 'supplierBatchNo' }),
        col('Quantity Withdrawn', 'decimal', 16, { binding: 'quantityWithdrawn' }),
        col('UOM', 'text', 10, { binding: 'uom' }),
        col('Done By', 'signature', 26, { binding: 'doneBy' }),
      ];
    case 'manufacturing':
      return [
        col('Step', 'text', 44, { binding: 'step' }),
        col('Observation', 'textarea', 26, { binding: 'observation' }),
        col('Done By', 'signature', 30, { binding: 'doneBy' }),
      ];
    default:
      return [
        col('Column 1', 'text', 34),
        col('Column 2', 'text', 33),
        col('Column 3', 'text', 33),
      ];
  }
}

export function defaultTableCellProps(): Record<string, any> {
  return {
    tableKind: 'dynamic',
    title: '',
    columns: defaultTableColumns('dynamic'),
    dataSource: 'manual',
    rows: 4,
    repeatable: true,
    showRowNumbers: false,
    repeatHeader: true,
    headerStyle: { bg: '#e8eef3', color: '#14212b', bold: true, fontSize: 8.5 },
    borderColor: '#7b8790',
    borderWidth: 0.6,
    cellPadding: 4,
    fontSize: 8.5,
    color: '#14212b',
    minRowHeight: 20,
    merges: [],
    conditionalFormats: [],
    width: 100,
  };
}

/** Starting document for a brand-new template. */
export function emptyDocument(name: string): DocumentLike {
  return {
    schemaVersion: 1,
    page: {
      size: 'A4',
      orientation: 'portrait',
      margins: { top: 27, right: 14, bottom: 22, left: 14 },
      background: '#ffffff',
    },
    header: {
      show: true,
      companyName: 'SURETECH MEDICAL DEVICES',
      companyAddress: 'Plot No. 12, Industrial Estate, Hyderabad, India',
      title: name || 'Batch Manufacturing Record',
      logoUrl: '',
      logoWidth: 16,
      logoHeight: 16,
      logoAlign: 'left',
      accentColor: '#0b4f6c',
      showMeta: true,
      docLabel: 'Doc. No.',
      issueLabel: 'Issue No.',
      revisionLabel: 'Revision No.',
      effectiveLabel: 'Effective Date',
      height: 24,
    },
    footer: {
      show: true,
      leftText: '',
      centerText: '',
      rightText: '',
      showPageNumbers: true,
      pageNumberFormat: 'Page {page} of {pages}',
      height: 12,
    },
    settings: {
      etoStockEnabled: false,
    },
    sections: [
      {
        id: makeId('sec'),
        key: 'BATCH_DETAILS',
        title: 'Batch Details',
        hidden: false,
        pageBreakBefore: false,
        instructions: '',
        elements: [
          {
            id: makeId('el'),
            type: 'columns',
            props: { widths: [50, 50], gap: 6, margin: 4 },
            columns: [
              {
                id: makeId('col'),
                elements: [
                  {
                    id: makeId('el'),
                    type: 'text',
                    props: { label: 'Batch No.', binding: 'batch.batchNo', width: 100 },
                  },
                  {
                    id: makeId('el'),
                    type: 'text',
                    props: { label: 'Product Name', binding: 'batch.productName', width: 100 },
                  },
                ],
              },
              {
                id: makeId('col'),
                elements: [
                  {
                    id: makeId('el'),
                    type: 'text',
                    props: { label: 'Batch Size', binding: 'batch.batchSize', width: 100 },
                  },
                  {
                    id: makeId('el'),
                    type: 'text',
                    props: { label: 'Manufacturing Date', binding: 'batch.manufacturingDate', width: 100 },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Normalization — sanitises arbitrary client JSON into a safe document shape.
// ---------------------------------------------------------------------------

function asNumber(value: unknown, fallback: number, min = 0, max = 100000): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function asString(value: unknown, max = 20000): string {
  if (value === undefined || value === null) return '';
  return String(value).slice(0, max);
}

function normalizeProps(input: unknown): Record<string, any> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const src = input as Record<string, any>;
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(src)) {
    if (value === undefined) continue;
    if (typeof value === 'string') out[key] = value.slice(0, 20000);
    else if (typeof value === 'number' || typeof value === 'boolean' || value === null) out[key] = value;
    else if (Array.isArray(value) || typeof value === 'object') {
      try {
        out[key] = JSON.parse(JSON.stringify(value));
      } catch {
        /* ignore non-serialisable */
      }
    }
  }
  return out;
}

function normalizeColumns(input: unknown): Array<Record<string, any>> {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 80).map((raw) => {
    const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    const type = TABLE_COLUMN_TYPES.includes(c.type) ? c.type : 'text';
    return {
      id: asString(c.id) || makeId('col'),
      key: asString(c.key, 80).trim() || makeId('k'),
      label: asString(c.label, 200),
      type,
      width: asNumber(c.width, 20, 1, 100),
      binding: asString(c.binding, 200),
      align: ['left', 'center', 'right'].includes(c.align) ? c.align : 'left',
      options: Array.isArray(c.options)
        ? c.options.map((o: unknown) => asString(o, 120)).filter(Boolean).slice(0, 100)
        : [],
      formula: asString(c.formula, 500),
      required: c.required === true,
      defaultValue: asString(c.defaultValue, 4000),
      signatureRole: asString(c.signatureRole, 60).trim().toUpperCase(),
    };
  });
}

export function normalizeTableProps(props: Record<string, any>): Record<string, any> {
  const base = defaultTableCellProps();
  const out = { ...base, ...props };
  out.tableKind = ['basic', 'dynamic', 'inspection', 'materialConsumption', 'manufacturing', 'custom'].includes(
    props.tableKind,
  )
    ? props.tableKind
    : 'dynamic';
  out.columns = normalizeColumns(props.columns);
  out.rows = Math.round(asNumber(props.rows, 4, 0, 400));
  out.width = asNumber(props.width, 100, 10, 100);
  out.fontSize = asNumber(props.fontSize, 8.5, 5, 24);
  out.cellPadding = asNumber(props.cellPadding, 4, 0, 24);
  out.borderWidth = asNumber(props.borderWidth, 0.6, 0, 6);
  out.minRowHeight = asNumber(props.minRowHeight, 20, 8, 200);
  out.repeatHeader = props.repeatHeader !== false;
  out.showRowNumbers = props.showRowNumbers === true;
  out.rowNumberLabel = asString(props.rowNumberLabel, 80) || '#';
  out.rowNumberFormat = ['plain', 'padded', 'paddedDot'].includes(props.rowNumberFormat)
    ? props.rowNumberFormat
    : 'plain';
  out.rowNumberWidth = asNumber(props.rowNumberWidth, 5, 2, 30);
  out.rowNumberStart = Math.round(asNumber(props.rowNumberStart, 0, 0, 1000));
  out.rowsFromColumn = asString(props.rowsFromColumn, 120);
  out.lockRows = props.lockRows === true;
  out.repeatable = props.repeatable !== false;
  out.dataSource = asString(props.dataSource, 200) || 'manual';
  out.headerStyle = {
    bg: asString(props.headerStyle?.bg, 20) || '#e8eef3',
    color: asString(props.headerStyle?.color, 20) || '#14212b',
    bold: props.headerStyle?.bold !== false,
    fontSize: asNumber(props.headerStyle?.fontSize, 8.5, 5, 24),
  };
  out.borderColor = asString(props.borderColor, 20) || '#7b8790';
  out.color = asString(props.color, 20) || '#14212b';
  out.merges = Array.isArray(props.merges)
    ? props.merges.slice(0, 200).map((m: any) => ({
        row: Math.round(asNumber(m?.row, -1, -1, 400)),
        col: Math.round(asNumber(m?.col, 0, 0, 80)),
        colSpan: Math.round(asNumber(m?.colSpan, 2, 2, 80)),
      }))
    : [];
  out.conditionalFormats = Array.isArray(props.conditionalFormats)
    ? props.conditionalFormats.slice(0, 100).map((r: any) => ({
        column: asString(r?.column, 80) || '__row',
        operator: ['equals', 'notEquals', 'contains', 'gt', 'lt', 'gte', 'lte', 'notEmpty'].includes(r?.operator)
          ? r.operator
          : 'equals',
        value: asString(r?.value, 200),
        bg: asString(r?.bg, 20) || '#ffffff',
        color: asString(r?.color, 20) || '#14212b',
      }))
    : [];
  return out;
}

function normalizeElement(raw: unknown, depth: number): Record<string, any> | null {
  if (!raw || typeof raw !== 'object' || depth > 6) return null;
  const src = raw as Record<string, any>;
  const type = String(src.type ?? '');
  if (!(ELEMENT_TYPES as readonly string[]).includes(type)) return null;
  const props = normalizeProps(src.props);
  if (type === 'table') {
    Object.assign(props, normalizeTableProps({ ...props }));
  }
  const el: Record<string, any> = {
    id: asString(src.id, 80) || makeId('el'),
    type,
    props,
  };
  if (type === 'columns') {
    const cols = Array.isArray(src.columns) ? src.columns.slice(0, 6) : [];
    el.columns = cols.map((col: any) => ({
      id: asString(col?.id) || makeId('col'),
      elements: Array.isArray(col?.elements)
        ? col.elements
            .map((child: unknown) => normalizeElement(child, depth + 1))
            .filter(Boolean)
        : [],
    }));
    if (el.columns.length === 0) el.columns = [{ id: makeId('col'), elements: [] }, { id: makeId('col'), elements: [] }];
    const widths = Array.isArray(props.widths) ? props.widths.slice(0, el.columns.length).map((w: unknown) => asNumber(w, 50, 5, 100)) : [];
    while (widths.length < el.columns.length) widths.push(Math.round(100 / el.columns.length));
    props.widths = widths;
  } else if (type === 'container') {
    el.elements = Array.isArray(src.elements)
      ? src.elements
          .map((child: unknown) => normalizeElement(child, depth + 1))
          .filter(Boolean)
      : [];
  }
  if (props.visibleWhen && typeof props.visibleWhen === 'object') {
    props.visibleWhen = {
      field: asString(props.visibleWhen.field, 200),
      operator: asString(props.visibleWhen.operator, 20) || 'equals',
      value: asString(props.visibleWhen.value, 200),
    };
  }
  return el;
}

/** Normalise an arbitrary list of elements into safe schema objects. */
export function normalizeElements(input: unknown[]): Array<Record<string, any>> {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, 400)
    .map((el: unknown) => normalizeElement(el, 0))
    .filter(Boolean) as Array<Record<string, any>>;
}

export function normalizeSignatureMode(value: unknown): 'DONE_BY' | 'CHECKED_BY' | 'BOTH' {
  return value === 'DONE_BY' || value === 'CHECKED_BY' || value === 'BOTH' ? value : 'BOTH';
}

export function normalizeSection(raw: unknown, index: number): Record<string, any> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const signRoles = normalizeSignRoles(src);
  const signatureMode = legacySignatureModeFromRoles(signRoles);
  const legacyAssignees = legacyAssigneesFromRoles(signRoles);
  return {
    id: asString(src.id, 80) || makeId('sec'),
    key: asString(src.key, 80),
    title: asString(src.title, 200) || `Section ${index + 1}`,
    signatureMode,
    signRoles,
    doneByUserId: legacyAssignees.doneByUserId,
    checkedByUserId: legacyAssignees.checkedByUserId,
    hidden: src.hidden === true,
    pageBreakBefore: src.pageBreakBefore === true,
    instructions: asString(src.instructions, 4000),
    sopSelection: asString(src.sopSelection, 4000) || undefined,
    sopSelections: Array.isArray(src.sopSelections)
      ? src.sopSelections.slice(0, 200).map((v: unknown) => asString(v, 4000))
      : undefined,
    background: asString(src.background, 20),
    padding: asNumber(src.padding, 0, 0, 40),
    condition:
      src.condition && typeof src.condition === 'object'
        ? {
            field: asString(src.condition.field, 200),
            operator: asString(src.condition.operator, 20) || 'equals',
            value: asString(src.condition.value, 200),
          }
        : undefined,
    elements: Array.isArray(src.elements)
      ? src.elements
          .map((el: unknown) => normalizeElement(el, 0))
          .filter(Boolean)
          .slice(0, 400)
      : [],
  };
}

/** Deep-normalise any template document into the canonical schema. */
export function normalizeDocument(input: unknown, fallbackName = 'BMR Template'): DocumentLike {
  const base = emptyDocument(fallbackName);
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const page = { ...base.page, ...(src.page ?? {}) };
  const margins = { ...(base.page as any).margins, ...(src.page?.margins ?? {}) };
  const header = { ...base.header, ...(src.header ?? {}) };
  const footer = { ...base.footer, ...(src.footer ?? {}) };
  return {
    schemaVersion: 1,
    page: {
      size: 'A4',
      orientation: src.page?.orientation === 'landscape' ? 'landscape' : 'portrait',
      margins: {
        top: asNumber(margins.top, 27, 8, 80),
        right: asNumber(margins.right, 14, 5, 60),
        bottom: asNumber(margins.bottom, 22, 8, 80),
        left: asNumber(margins.left, 14, 5, 60),
      },
      background: asString(page.background, 20) || '#ffffff',
    },
    header: {
      show: header.show !== false,
      companyName: asString(header.companyName, 200),
      companyAddress: asString(header.companyAddress, 300),
      title: asString(header.title, 200),
      logoUrl: asString(header.logoUrl, 20000),
      logoWidth: asNumber(header.logoWidth, 16, 4, 80),
      logoHeight: asNumber(header.logoHeight, 16, 4, 80),
      logoAlign: ['left', 'center', 'right'].includes(header.logoAlign) ? header.logoAlign : 'left',
      accentColor: asString(header.accentColor, 20) || '#0b4f6c',
      showMeta: header.showMeta !== false,
      docLabel: asString(header.docLabel, 40) || 'Doc. No.',
      issueLabel: asString(header.issueLabel, 40) || 'Issue No.',
      revisionLabel: asString(header.revisionLabel, 40) || 'Revision No.',
      effectiveLabel: asString(header.effectiveLabel, 40) || 'Effective Date',
      height: asNumber(header.height, 24, 12, 60),
    },
    footer: {
      show: footer.show !== false,
      leftText: asString(footer.leftText, 200),
      centerText: asString(footer.centerText, 200),
      rightText: asString(footer.rightText, 200),
      showPageNumbers: footer.showPageNumbers !== false,
      pageNumberFormat: asString(footer.pageNumberFormat, 100) || 'Page {page} of {pages}',
      height: asNumber(footer.height, 12, 8, 30),
      // Optional fixed page-bottom sign-off band (e.g. PRODUCTION ENGG | QUALITY ANALYSIS).
      signoffEnabled: footer.signoffEnabled === true,
      signoffLabels: Array.isArray(footer.signoffLabels)
        ? footer.signoffLabels.slice(0, 4).map((l: unknown) => asString(l, 80)).filter(Boolean)
        : ['PRODUCTION ENGG', 'QUALITY ANALYSIS'],
      signoffHeight: asNumber(footer.signoffHeight, 20, 10, 60),
    },
    settings: {
      etoStockEnabled: src.settings?.etoStockEnabled === true,
    },
    sections: Array.isArray(src.sections) ? src.sections.slice(0, 300).map((s: unknown, i: number) => normalizeSection(s, i)) : [],
  };
}

// ---------------------------------------------------------------------------
// Binding / value resolution
// ---------------------------------------------------------------------------

export function getPath(source: unknown, path: string): unknown {
  if (!path) return undefined;
  const cleaned = path.replace(/\[(\d+)\]/g, '.$1');
  const parts = cleaned.split('.').filter(Boolean);
  let current: any = source;
  for (const part of parts) {
    if (current === undefined || current === null) return undefined;
    current = current[part];
  }
  return current;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDateValue(value: unknown, style: 'date' | 'time' | 'datetime' = 'date'): string {
  if (value === undefined || value === null || value === '') return '';
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  const date = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (style === 'time') return time;
  if (style === 'datetime') return `${date} ${time}`;
  return date;
}

export function formatValue(value: unknown, format?: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (format === 'date') return formatDateValue(value, 'date');
  if (format === 'time') return formatDateValue(value, 'time');
  if (format === 'datetime') return formatDateValue(value, 'datetime');
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const label = obj.name ?? obj.label ?? obj.title ?? obj.result ?? obj.value;
    if (label !== undefined && label !== null && typeof label !== 'object') {
      return String(label);
    }
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export function evalCondition(rule: VisibilityRule | undefined | null, ctx: Record<string, any>): boolean {
  if (!rule || !rule.field) return true;
  const actual = getPath(ctx, rule.field);
  const expected = rule.value ?? '';
  const a = isBlank(actual) ? '' : formatValue(actual);
  const op = rule.operator || 'equals';
  switch (op) {
    case 'equals':
      return a.toLowerCase() === expected.trim().toLowerCase();
    case 'notEquals':
      return a.toLowerCase() !== expected.trim().toLowerCase();
    case 'contains':
      return a.toLowerCase().includes(expected.trim().toLowerCase());
    case 'notContains':
      return !a.toLowerCase().includes(expected.trim().toLowerCase());
    case 'notEmpty':
      return !isBlank(actual);
    case 'empty':
      return isBlank(actual);
    case 'gt':
      return Number(actual) > Number(expected);
    case 'gte':
      return Number(actual) >= Number(expected);
    case 'lt':
      return Number(actual) < Number(expected);
    case 'lte':
      return Number(actual) <= Number(expected);
    default:
      return true;
  }
}

export function sampleSignature(name = 'A. Sharma', designation = 'Production Chemist', employeeId = 'EMP-102') {
  return {
    name,
    designation,
    employeeId,
    signedAt: '05/01/2026 10:30',
    method: 'PASSWORD',
    statement: 'I have reviewed the record and confirm the entries are correct.',
  };
}

/** Realistic placeholder data used for design-time previews and template samples. */
export function buildSampleContext(): Record<string, any> {
  const sig = sampleSignature();
  const qcSig = sampleSignature('P. Rao', 'QC Officer', 'EMP-118');
  const qaSig = sampleSignature('S. Iyer', 'QA Approver', 'EMP-141');
  const stages: Record<string, any> = {
    rawMaterialQc: {
      lockState: 'APPROVED',
      checks: [
        { process: 'Hub checking', result: 'PASS', observation: 'Complies', checkedBy: sig, doneBy: sig },
        { process: 'Bevel checking', result: 'PASS', observation: 'Complies', checkedBy: qcSig, doneBy: sig },
        { process: 'Guide wire passing', result: 'PASS', observation: 'Complies', checkedBy: qcSig, doneBy: sig },
        { process: 'Visual inspection', result: 'PASS', observation: 'Dust, burrs and foreign particles absent', checkedBy: qcSig, doneBy: sig },
      ],
    },
    rawMaterialConsumption: {
      lockState: 'APPROVED',
      lines: [
        { rawMaterialName: 'Sample Raw Material A', supplierBatchNo: 'RM-2026-001', quantityWithdrawn: 12.5, uom: 'kg', doneBy: sig },
        { rawMaterialName: 'Sample Raw Material B', supplierBatchNo: 'RM-2026-002', quantityWithdrawn: 4.25, uom: 'kg', doneBy: sig },
      ],
    },
    manufacturing: {
      lockState: 'APPROVED',
      status: 'COMPLETED',
      process: 'The needles are made ready for sterilization.',
      steps: [
        { step: 'Issue of approved raw materials to production', observation: 'Completed', doneBy: sig },
        { step: 'Compounding and dipping as per batch instruction', observation: 'Completed', doneBy: sig },
      ],
    },
    inProcessQc: {
      lockState: 'APPROVED',
      checks: [
        { check: 'Dust free', result: 'PASS' },
        { check: 'Burr free', result: 'PASS' },
        { check: 'Foreign particle free', result: 'PASS' },
      ],
    },
    visualInspection: { lockState: 'APPROVED', result: 'PASS', observation: 'No visual defects observed', doneBy: qcSig },
    packing: { lockState: 'APPROVED', packedQuantity: 10000, doneBy: sig },
    sealing: { lockState: 'APPROVED', temperatureC: 200, sopRef: 'SOP/MF/011', doneBy: sig },
    sterilization: {
      lockState: 'APPROVED',
      cycleStatus: 'COMPLETED',
      temperatureC: 55,
      durationHours: 4,
      etoCartridgeGrams: 40,
      doneBy: sig,
    },
    labelling: { lockState: 'APPROVED', doneBy: sig },
    sterilityTest: { lockState: 'APPROVED', result: 'PASS', doneBy: qcSig },
    betTest: { lockState: 'APPROVED', result: 'PASS', doneBy: qcSig },
    qaReview: { lockState: 'APPROVED', decision: 'APPROVED', approvedBy: qaSig, checkedBy: qaSig },
    finishedGoods: { lockState: 'APPROVED', quantity: 10000, storageCondition: 'Store at Room Temperature', doneBy: sig },
  };
  return {
    sample: true,
    eto: {
      cartridgeId: 'sample-eto-cartridge',
      cartridgeBatchNo: 'ETO-SAMPLE-001',
      batchNo: 'ETO-SAMPLE-001',
      manufacturer: 'Sample ETO Supplier',
      receivedDate: '05/01/2026',
      expiryDate: '04/01/2028',
      quantityGrams: 40,
      quantity: 40,
      usedAt: '06/01/2026 11:15',
      selected: true,
    },
    template: {
      name: 'Sample BMR Template',
      docId: 'ST/BMR/SAMPLE-01',
      issueNo: '01',
      revisionNo: 1,
      effectiveDate: '05/01/2026',
    },
    product: {
      name: 'Sample Product',
      catalogueNo: 'ST/CAT/001',
      size: '10 x 22',
      description: 'Single-use sterile medical device (sample data).',
      shelfLifeMonths: 60,
      defaultBatchSize: 10000,
    },
    batch: {
      batchNo: 'BATCH-PREVIEW-001',
      productName: 'Sample Product 10 x 22',
      catalogueNo: 'ST/CAT/001',
      size: '10 x 22',
      batchSize: 10000,
      manufacturingDate: '05/01/2026',
      sterilityDate: '07/01/2026',
      expiryDate: '04/01/2031',
      status: 'RELEASED',
      currentRevision: 1,
      createdAt: '05/01/2026',
    },
    process: {
      sterilizationParams: { temperatureC: 55, durationHours: 4, etoCartridgeGrams: 40, sopRef: 'SOP/MF/008' },
      sealingParams: { temperatureC: 200, sopRef: 'SOP/MF/011', dwellSeconds: 3 },
      sealingModes: [
        { mode: 'paper', temperatureC: 200, sopRef: 'SOP/MF/011' },
        { mode: 'tyvek', temperatureC: 150, sopRef: 'SOP/MF/011' },
      ],
      sterilitySop: 'SOP/QC/004',
      betSop: 'SOP/QC/005',
      storageCondition: 'Store at Room Temperature',
      manufacturingInstruction: 'Manufacture under controlled clean-room conditions.',
    },
    stages,
    attachments: {
      count: 2,
      summary: 'inspection-photo.jpg, certificate-of-analysis.pdf',
      list: [
        { id: 'sample-1', originalName: 'inspection-photo.jpg', name: 'inspection-photo.jpg', mimeType: 'image/jpeg', stageSlug: 'inspection', url: '', createdAt: '05/01/2026' },
        { id: 'sample-2', originalName: 'certificate-of-analysis.pdf', name: 'certificate-of-analysis.pdf', mimeType: 'application/pdf', stageSlug: 'qa', url: '', createdAt: '05/01/2026' },
      ],
    },
    approvals: {
      preparedBy: sig,
      checkedBy: qcSig,
      verifiedBy: qcSig,
      approvedBy: qaSig,
      authorizedSignatory: qaSig,
    },
  };
}

/** Build the resolution context from real batch/product data. */
export function buildDataContext(params: {
  batch?: Record<string, any> | null;
  product?: Record<string, any> | null;
  snapshot?: Record<string, any> | null;
  attachments?: Array<Record<string, any>>;
}): Record<string, any> {
  const { batch, product, snapshot, attachments = [] } = params;
  const snap = snapshot ?? {};
  const process = (batch?.processParamsSnapshot ?? {}) as Record<string, any>;
  const eto = buildEtoContext((batch?.bmrData as Record<string, any> | undefined)?.__etoBatch);
  const list = attachments.map((a) => ({
    id: String(a.id ?? a._id ?? ''),
    originalName: a.originalName ?? a.name ?? '',
    name: a.originalName ?? a.name ?? '',
    mimeType: a.mimeType ?? '',
    stageSlug: a.stageSlug ?? '',
    createdAt: formatDateValue(a.createdAt),
    url: `/api/v1/attachments/${a.id ?? a._id ?? ''}/download`,
  }));
  return {
    sample: false,
    eto,
    template: {
      name: snap.templateName ?? '',
      docId: snap.docId ?? '',
      issueNo: snap.issueNo ?? '',
      revisionNo: snap.revisionNo ?? '',
      effectiveDate: formatDateValue(snap.effectiveDate),
    },
    product: {
      name: product?.name ?? batch?.productName ?? '',
      catalogueNo: product?.catalogueNo ?? batch?.catalogueNo ?? '',
      size: product?.size ?? batch?.size ?? '',
      description: product?.description ?? '',
      shelfLifeMonths: product?.shelfLifeMonths ?? '',
      defaultBatchSize: product?.defaultBatchSize ?? '',
    },
    batch: {
      batchNo: batch?.batchNo ?? '',
      productName: batch?.productName ?? '',
      catalogueNo: batch?.catalogueNo ?? '',
      size: batch?.size ?? product?.size ?? '',
      batchSize: batch?.batchSize ?? '',
      manufacturingDate: formatDateValue(batch?.manufacturingDate),
      sterilityDate: formatDateValue(batch?.sterilityDate),
      expiryDate: formatDateValue(
        computeExpiryDate(batch?.manufacturingDate, product?.shelfLifeMonths) ??
          batch?.expiryDate,
      ),
      status: batch?.status ?? '',
      currentRevision: batch?.currentRevision ?? '',
      createdAt: formatDateValue(batch?.createdAt),
    },
    process: {
      ...process,
      sterilizationParams: {
        ...(process.sterilizationParams ?? {}),
        temperatureC: process.sterilizationParams?.temperatureC ?? process.sterilizationParams?.temperatureC,
      },
      sealingParams: { ...(process.sealingParams ?? {}) },
    },
    stages: (batch?.stages ?? {}) as Record<string, any>,
    attachments: {
      count: list.length,
      summary: list.map((a) => a.originalName).join(', '),
      list,
    },
    approvals: {},
  };
}

// ---------------------------------------------------------------------------
// SOP placeholder resolution
// ---------------------------------------------------------------------------

const SOP_PLACEHOLDER_RE = /\{\s*data_sop\s*\}/gi;

function sopPlain(value: string): string {
  return String(value ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function sopModeSurface(mode: string): string {
  if (mode === 'tyvek') return 'tyvek';
  if (mode === 'blister') return 'blister';
  return 'paper';
}

function pickFirst(...values: unknown[]): string {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return '';
}

function sealingSopFor(ctx: Record<string, any>, line: string, generic: boolean): string {
  const process = (ctx.process ?? {}) as Record<string, any>;
  const stages = (ctx.stages ?? {}) as Record<string, any>;
  const modes: Array<Record<string, any>> = Array.isArray(process.sealingModes)
    ? (process.sealingModes as Array<Record<string, any>>)
    : [];
  if (!generic) {
    const lower = line.toLowerCase();
    const tempMatch = lower.match(/(\d{2,3})\s*(?:°|deg)?\s*c\b/);
    if (tempMatch) {
      const temp = Number(tempMatch[1]);
      const byTemp = modes.find((m) => Number(m?.temperatureC) === temp && m?.sopRef);
      if (byTemp) return String(byTemp.sopRef);
    }
    const surface = /blister/.test(lower) ? 'blister' : /tyvek/.test(lower) ? 'tyvek' : /paper/.test(lower) ? 'paper' : '';
    if (surface) {
      const byMode = modes.find((m) => sopModeSurface(String(m?.mode ?? '')) === surface && m?.sopRef);
      if (byMode) return String(byMode.sopRef);
    }
  }
  return pickFirst(
    process.sealingParams?.sopRef,
    modes.find((m) => m?.sopRef)?.sopRef,
    stages.sealing?.sopRef,
  );
}

function classifySopHint(text: string): 'bet' | 'sterility' | 'eto' | 'sealing' | '' {
  const lower = sopPlain(text).toLowerCase();
  if (!lower) return '';
  if (/\bbet\b|bacterial\s*endotoxin|endotoxin/.test(lower)) return 'bet';
  if (/sterility\s*(?:test|record)?|sterile\s*test/.test(lower)) return 'sterility';
  if (/steriliz|sterilisation|\beto\b|ethylene\s*oxide/.test(lower)) return 'eto';
  if (/\bseal(?:ing|ed)?\b|pouch|tyvek|blister/.test(lower)) return 'sealing';
  return '';
}

function resolveSopFromContext(ctx: Record<string, any>, line: string, sectionHint?: string): string {
  const process = (ctx.process ?? {}) as Record<string, any>;
  const stages = (ctx.stages ?? {}) as Record<string, any>;
  const text = sopPlain(line);
  const lower = text.toLowerCase();
  let kind: 'bet' | 'sterility' | 'eto' | 'sealing' | '' = '';
  if (/\bbet\b|bacterial\s*endotoxin|endotoxin/.test(lower)) kind = 'bet';
  else if (/sterility\s*(?:test|record)?|sterile\s*test/.test(lower)) kind = 'sterility';
  else if (/\beto\b|ethylene\s*oxide|steriliz|sterilis/.test(lower)) kind = 'eto';
  else if (/\bseal(?:ing|ed)?\b|pouch|tyvek|blister/.test(lower)) kind = 'sealing';
  if (!kind) kind = classifySopHint(sectionHint ?? '');

  switch (kind) {
    case 'bet':
      return pickFirst(process.betSop, stages.betTest?.sopRef);
    case 'sterility':
      return pickFirst(process.sterilitySop, stages.sterilityTest?.sopRef);
    case 'eto':
      return pickFirst(process.sterilizationParams?.sopRef, stages.sterilization?.sopRef);
    case 'sealing':
      return sealingSopFor(ctx, text, false);
    default:
      // Last-resort inference from the line itself (temperature/surface).
      return sealingSopFor(ctx, text, false);
  }
}

const ETO_FIELD_ALIASES: Record<string, string> = {
  cartridge_id: 'cartridgeId',
  cartridgeid: 'cartridgeId',
  id: 'cartridgeId',
  batch_no: 'cartridgeBatchNo',
  batchno: 'cartridgeBatchNo',
  cartridge_batch_no: 'cartridgeBatchNo',
  cartridgebatchno: 'cartridgeBatchNo',
  cartridge_no: 'cartridgeBatchNo',
  manufacturer: 'manufacturer',
  make: 'manufacturer',
  expiry_date: 'expiryDate',
  expirydate: 'expiryDate',
  expiry: 'expiryDate',
  received_date: 'receivedDate',
  receiveddate: 'receivedDate',
  received: 'receivedDate',
  quantity: 'quantityGrams',
  quantity_grams: 'quantityGrams',
  quantitygrams: 'quantityGrams',
  grams: 'quantityGrams',
  used_at: 'usedAt',
  usedat: 'usedAt',
  selected_at: 'usedAt',
  selectedat: 'usedAt',
};

function etoFieldKey(token: string): string | null {
  const cleaned = String(token ?? '').trim();
  const lower = cleaned.toLowerCase();
  if (lower.startsWith('eto.')) {
    const rest = lower.slice(4);
    return ETO_FIELD_ALIASES[rest] ?? (rest ? cleaned.slice(4) : null);
  }
  if (lower.startsWith('eto_')) {
    const rest = lower.slice(4);
    return ETO_FIELD_ALIASES[rest] ?? null;
  }
  return null;
}

/** Build the `eto` placeholder context from a stored/selected ETO batch snapshot. */
export function buildEtoContext(rawSelection: unknown): Record<string, any> {
  const raw =
    rawSelection && typeof rawSelection === 'object' && !Array.isArray(rawSelection)
      ? (rawSelection as Record<string, any>)
      : {};
  const cartridgeBatchNo = String(raw.cartridgeBatchNo ?? raw.batchNo ?? '').trim();
  const cartridgeId = String(raw.cartridgeId ?? raw._id ?? '').trim();
  const manufacturer = String(raw.manufacturer ?? '').trim();
  const expiryRaw = raw.expiryDate ?? raw.expiry_date ?? '';
  const receivedRaw = raw.receivedDate ?? raw.received_date ?? '';
  const usedRaw = raw.usedAt ?? raw.used_at ?? '';
  const quantityRaw = raw.quantityGrams ?? raw.quantity_grams ?? raw.quantity ?? '';
  const expiryDate = expiryRaw ? formatDateValue(expiryRaw, 'date') || String(expiryRaw) : '';
  const receivedDate = receivedRaw ? formatDateValue(receivedRaw, 'date') || String(receivedRaw) : '';
  const usedAt = usedRaw ? formatDateValue(usedRaw, 'datetime') || String(usedRaw) : '';
  const quantityGrams = quantityRaw === '' || quantityRaw === undefined || quantityRaw === null ? '' : quantityRaw;
  return {
    cartridgeId,
    cartridgeBatchNo,
    batchNo: cartridgeBatchNo,
    cartridgeNo: cartridgeBatchNo,
    manufacturer,
    expiryDate,
    receivedDate,
    quantityGrams,
    quantity: quantityGrams,
    usedAt,
    selected: Boolean(cartridgeBatchNo || cartridgeId),
  };
}

const ETO_PLACEHOLDER_RE = /\{\s*([A-Za-z][A-Za-z0-9_.]*)\s*\}/g;

function resolveEtoPlaceholders(text: string, ctx: Record<string, any>): string {
  if (!text || !/\{\s*eto[._]/i.test(text)) return text;
  const eto = (ctx.eto ?? {}) as Record<string, any>;
  return text.replace(ETO_PLACEHOLDER_RE, (match, token: string) => {
    const key = etoFieldKey(token);
    if (!key) return match;
    const value = eto[key];
    if (value === undefined || value === null) return '';
    return String(value);
  });
}

/** Resolve `{eto_batch_no}`, `{eto.manufacturer}`, etc. placeholders using context. */
export function resolveEtoTextTokens(text: unknown, ctx: Record<string, any> | null | undefined): string {
  const raw = String(text ?? '');
  if (!raw) return raw;
  return resolveEtoPlaceholders(raw, (ctx ?? {}) as Record<string, any>);
}

const SOP_LINE_SPLIT_RE = /(\r?\n|<\/?(?:p|li|div|tr|h[1-6])\b[^>]*>|<br\s*\/?>)/i;
const SOP_LINE_DELIM_RE = /^(\r?\n|<\/?(?:p|li|div|tr|h[1-6])\b[^>]*>|<br\s*\/?>)$/i;

export type SopSelectionInput = string | Array<string | null | undefined> | null | undefined;

/** Number of `{data_sop}` placeholders in a piece of text. */
export function countSopOccurrences(value: unknown): number {
  const matches = String(value ?? '').match(SOP_PLACEHOLDER_RE);
  return matches ? matches.length : 0;
}

/**
 * Per-field SOP selections for an element: `props.sopSelections[field]` when
 * present, otherwise the legacy single `props.sopSelection`.
 */
export function fieldSopSelections(
  props: Record<string, any> | null | undefined,
  field: string,
): SopSelectionInput {
  const map = props?.sopSelections;
  if (map && typeof map === 'object' && Array.isArray((map as Record<string, any>)[field])) {
    return (map as Record<string, any>)[field] as Array<string | null | undefined>;
  }
  return (props?.sopSelection as string | undefined) ?? '';
}

/**
 * Resolve `{data_sop}` placeholders in BMR template text using batch process
 * context. Each line/paragraph is matched by its surrounding keywords (e.g.
 * "At 200°C For Paper Pouch" picks the paper sealing-mode SOP; sterility and
 * BET lines pick their respective SOPs). `sectionHint` disambiguates generic
 * lines such as "AS PER SOP NO. {data_sop}" using the section title/key.
 * `sopSelection` may be a single legacy value or an array of per-occurrence
 * selections; `occurrenceOffset` lets list renderers continue the selection
 * index across items.
 */
export function resolveBmrText(
  text: unknown,
  ctx: Record<string, any> | null | undefined,
  sectionHint?: string,
  sopSelection?: SopSelectionInput,
  occurrenceOffset = 0,
): string {
  const raw = String(text ?? '');
  if (!raw) return raw;
  const context = (ctx ?? {}) as Record<string, any>;
  const isList = Array.isArray(sopSelection);
  const pickedLegacy = !isList ? String(sopSelection ?? '').trim() : '';
  const listSelections = isList ? (sopSelection as Array<string | null | undefined>) : [];
  let out = raw;
  if (/\{\s*data_sop\s*\}/i.test(out)) {
    if (!isList && pickedLegacy) {
      out = out.replace(SOP_PLACEHOLDER_RE, () => pickedLegacy);
    } else {
      // Split on line breaks and block-level tags so each logical line is matched
      // independently, while preserving the original markup (including rich text).
      const parts = out.split(SOP_LINE_SPLIT_RE);
      let occurrence = 0;
      out = parts
        .map((part) => {
          if (!part || !/\{\s*data_sop\s*\}/i.test(part)) return part;
          if (SOP_LINE_DELIM_RE.test(part)) return part;
          return part.replace(SOP_PLACEHOLDER_RE, (match) => {
            const idx = occurrenceOffset + occurrence;
            occurrence += 1;
            const picked = String(listSelections[idx] ?? '').trim();
            if (picked) return picked;
            const resolved = resolveSopFromContext(context, part, sectionHint);
            return resolved || match;
          });
        })
        .join('');
    }
  }
  return resolveEtoPlaceholders(out, context);
}

export interface FieldDisplay {
  text: string;
  raw: unknown;
  hasValue: boolean;
  checked: boolean;
}

const MANUAL_FIELD_TYPES = new Set([
  'text',
  'textarea',
  'number',
  'decimal',
  'date',
  'time',
  'datetime',
  'select',
  'radio',
  'checkbox',
  'yesno',
  'passfail',
  'calculated',
]);

export function resolveFieldDisplay(
  el: Record<string, any>,
  ctx: Record<string, any>,
  data: Record<string, any> = {},
): FieldDisplay {
  const props = el.props ?? {};
  const type = el.type as string;
  const manual = data?.[el.id];
  let raw: unknown;
  const binding = typeof props.binding === 'string' ? props.binding.trim() : '';
  if (binding) {
    raw = getPath(ctx, binding);
    if (type === 'calculated' && isBlank(raw) && props.formula) {
      raw = evaluateFormula(String(props.formula), ctx);
    }
    if (isBlank(raw) && manual !== undefined && manual !== null && manual !== '') {
      raw = manual;
    }
  } else if (manual !== undefined && manual !== null && manual !== '') {
    raw = manual;
  } else if (props.defaultValue !== undefined && props.defaultValue !== '') {
    raw = props.defaultValue;
  }
  if (type === 'calculated' && isBlank(raw) && props.formula) {
    raw = evaluateFormula(String(props.formula), { ...ctx, ...(data ?? {}) });
  }
  if (type === 'checkbox') {
    const checked = raw === true || raw === 'true' || raw === 'Yes' || raw === 'on' || raw === 1 || raw === '1';
    return { text: checked ? 'Yes' : '', raw, hasValue: checked, checked };
  }
  if (type === 'yesno' || type === 'passfail') {
    let text = '';
    if (raw === true) text = type === 'passfail' ? 'PASS' : 'Yes';
    else if (raw === false) text = type === 'passfail' ? 'FAIL' : 'No';
    else text = resolveEtoPlaceholders(formatValue(raw), ctx);
    return { text, raw, hasValue: !isBlank(raw), checked: /pass|yes/i.test(text) };
  }
  const format =
    props.format ||
    (type === 'date' ? 'date' : type === 'time' ? 'time' : type === 'datetime' ? 'datetime' : undefined);
  const text = resolveEtoPlaceholders(formatValue(raw, format), ctx);
  return { text, raw, hasValue: !isBlank(raw), checked: false };
}

export function resolveSignature(
  el: Record<string, any>,
  ctx: Record<string, any>,
  data: Record<string, any> = {},
): { label: string; name: string; designation: string; employeeId: string; signedAt: string; method: string; statement: string; hasValue: boolean } {
  const props = el.props ?? {};
  const binding = typeof props.binding === 'string' ? props.binding.trim() : '';
  let value: any = binding ? getPath(ctx, binding) : undefined;
  const manual = data?.[el.id];
  if ((!value || typeof value !== 'object' || (!value.name && !value.signedAt)) && manual) value = manual;
  const label = props.label || props.roleLabel || '';
  if (!value || typeof value !== 'object') {
    return {
      label,
      name: typeof value === 'string' ? value : '',
      designation: '',
      employeeId: '',
      signedAt: '',
      method: '',
      statement: '',
      hasValue: Boolean(value),
    };
  }
  return {
    label,
    name: String(value.name ?? ''),
    designation: String(value.designation ?? ''),
    employeeId: String(value.employeeId ?? ''),
    signedAt: value.signedAt ? formatDateValue(value.signedAt, 'datetime') : '',
    method: String(value.method ?? ''),
    statement: String(value.statement ?? ''),
    hasValue: Boolean(value.name || value.signedAt),
  };
}

/** Evaluate a small arithmetic formula: supports {key} tokens and + - * / ( ) and round(). */
export function evaluateFormula(formula: string, scope: Record<string, any>): number | string {
  if (!formula) return '';
  let expr = formula;
  let tokenCount = 0;
  let filledTokens = 0;
  // round(...) and min/max helpers
  const replaceTokens = (input: string) =>
    input.replace(/\{([^{}]+)\}/g, (_m, key) => {
      tokenCount += 1;
      const raw = getPath(scope, String(key).trim());
      if (raw === undefined || raw === null || String(raw).trim() === '') return '0';
      const num = Number(raw);
      if (Number.isFinite(num)) {
        filledTokens += 1;
        return String(num);
      }
      return '0';
    });
  expr = replaceTokens(expr);
  // Every referenced value is blank (e.g. an empty manual record): leave cell empty.
  if (tokenCount > 0 && filledTokens === 0) return '';
  expr = expr.replace(/\bround\s*\(/g, 'Math.round(').replace(/\bmin\s*\(/g, 'Math.min(').replace(/\bmax\s*\(/g, 'Math.max(');
  if (!/^[0-9+\-*/().,\sMathroundinax]+$/.test(expr)) return '';
  try {
    // eslint-disable-next-line no-new-func
    const result = new Function(`"use strict"; return (${expr});`)();
    if (typeof result === 'number' && Number.isFinite(result)) {
      return Math.round(result * 10000) / 10000;
    }
    return '';
  } catch {
    return '';
  }
}

export interface ResolvedTableColumn {
  id: string;
  key: string;
  label: string;
  type: string;
  width: number;
  align: string;
  options: string[];
  isRowNumber?: boolean;
}

export interface ResolvedTableCell {
  text: string;
  checked: boolean;
  raw: unknown;
  bg?: string;
  color?: string;
  colSpan?: number;
  hidden?: boolean;
}

export interface ResolvedTableRow {
  cells: ResolvedTableCell[];
  bg?: string;
  color?: string;
}

export interface ResolvedTable {
  columns: ResolvedTableColumn[];
  rows: ResolvedTableRow[];
  merges: Array<{ row: number; col: number; colSpan: number }>;
  headerMerges: Array<{ col: number; colSpan: number }>;
  totalWidth: number;
  fromAutoSource: boolean;
}

function matchRule(value: unknown, operator: string, expected: string): boolean {
  const a = isBlank(value) ? '' : formatValue(value);
  switch (operator) {
    case 'equals':
      return a.toLowerCase() === expected.trim().toLowerCase();
    case 'notEquals':
      return a.toLowerCase() !== expected.trim().toLowerCase();
    case 'contains':
      return a.toLowerCase().includes(expected.trim().toLowerCase());
    case 'notEmpty':
      return !isBlank(value);
    case 'gt':
      return Number(value) > Number(expected);
    case 'gte':
      return Number(value) >= Number(expected);
    case 'lt':
      return Number(value) < Number(expected);
    case 'lte':
      return Number(value) <= Number(expected);
    default:
      return false;
  }
}

function cellDisplay(value: unknown, col: ResolvedTableColumn): { text: string; checked: boolean } {
  if (col.type === 'checkbox') {
    const checked = value === true || value === 'true' || value === 'Yes' || value === 'on' || value === 1 || value === '1';
    return { text: checked ? 'Yes' : '', checked };
  }
  if (col.type === 'signature') {
    if (value && typeof value === 'object') {
      const v = value as Record<string, any>;
      const name = v.name ?? '';
      const when = v.signedAt ? formatDateValue(v.signedAt, 'date') : '';
      return { text: [name, when].filter(Boolean).join(' / '), checked: false };
    }
    return { text: formatValue(value), checked: false };
  }
  if (col.type === 'date' || col.type === 'time' || col.type === 'datetime') {
    return { text: formatValue(value, col.type), checked: false };
  }
  if (col.type === 'passfail') {
    if (value === true) return { text: 'PASS', checked: false };
    if (value === false) return { text: 'FAIL', checked: false };
  }
  return { text: formatValue(value), checked: false };
}

/**
 * Resolve table columns and rows from either the manual batch data or a
 * dynamic context binding (arrays of objects from stage/process data).
 */
function formatRowNumber(value: number, format: string): string {
  if (format === 'paddedDot') return `${String(value).padStart(2, '0')}.`;
  if (format === 'padded') return String(value).padStart(2, '0');
  return String(value);
}

export function resolveTable(
  el: Record<string, any>,
  ctx: Record<string, any>,
  data: Record<string, any> = {},
): ResolvedTable {
  const props = normalizeTableProps(el.props ?? {}) as Record<string, any>;
  const columns: ResolvedTableColumn[] = [];
  if (props.showRowNumbers) {
    columns.push({
      id: '__rownum',
      key: '__rownum',
      label: String(props.rowNumberLabel || '#'),
      type: 'rownum',
      width: Number(props.rowNumberWidth) || 5,
      align: 'center',
      options: [],
      isRowNumber: true,
    });
  }
  for (const c of props.columns as Array<Record<string, any>>) {
    columns.push({
      id: c.id,
      key: c.key,
      label: resolveBmrText(c.label || c.key, ctx),
      type: c.type,
      width: Number(c.width) || 10,
      align: c.align || 'left',
      options: c.options ?? [],
    });
  }
  // Normalise widths to 100%.
  const totalWidth = columns.reduce((sum, c) => sum + (Number(c.width) || 1), 0) || 1;
  for (const c of columns) c.width = ((Number(c.width) || 1) / totalWidth) * 100;

  // Merge indices are authored against the user-defined columns only. When the
  // automatic row-number column is enabled it occupies resolved column 0, so
  // shift every merge column index by the offset.
  const mergeOffset = props.showRowNumbers ? 1 : 0;
  const mergeEntries = ((props.merges as Array<{ row: number; col: number; colSpan: number }>) ?? []).map((m) => {
    const col = Math.max(0, Math.min(columns.length - 1, Math.max(0, Number(m.col) || 0) + mergeOffset));
    return { row: Number(m.row) || 0, col, colSpan: Math.max(1, Math.min(Number(m.colSpan) || 1, columns.length - col)) };
  });
  const headerMerges = mergeEntries
    .filter((m) => m.row === -1)
    .map((m) => ({ col: m.col, colSpan: m.colSpan }));
  const rowMerges = mergeEntries.filter((m) => m.row >= 0);

  const source = String(props.dataSource ?? 'manual').trim();
  const colByKey = new Map<string, Record<string, any>>();
  for (const c of props.columns as Array<Record<string, any>>) {
    colByKey.set(c.key, c);
    colByKey.set(c.id, c);
  }

  const buildRow = (sourceRow: Record<string, any> | null, index: number): ResolvedTableRow => {
    const cells: ResolvedTableCell[] = [];
    for (const col of columns) {
      if (col.isRowNumber) {
        const number = index + 1 + (Number(props.rowNumberStart) || 0);
        cells.push({ text: formatRowNumber(number, String(props.rowNumberFormat)), checked: false, raw: number });
        continue;
      }
      const colDef = colByKey.get(col.key) ?? {};
      let value: unknown;
      if (sourceRow) {
        const bindingPath = String(colDef.binding ?? '').trim();
        if (bindingPath) value = getPath(sourceRow, bindingPath);
        if (value === undefined) value = sourceRow[col.key];
        if (value === undefined && colDef.id !== col.key) value = sourceRow[colDef.id as string];
        if (col.type === 'calculated' && colDef.formula) {
          const scope = { ...ctx, ...(sourceRow as Record<string, any>), row: sourceRow, index };
          value = evaluateFormula(String(colDef.formula), scope);
        }
      } else if (col.type === 'calculated' && colDef.formula) {
        value = '';
      }
      // Template designers can pre-fill fixed record text/numbering (for example a
      // printed process step) without preventing a batch user from clearing it.
      if (value === undefined && colDef.defaultValue !== undefined && colDef.defaultValue !== null && colDef.defaultValue !== '') {
        value = colDef.defaultValue;
      }
      const display = cellDisplay(value ?? '', col);
      const cell: ResolvedTableCell = { text: resolveBmrText(display.text, ctx), checked: display.checked, raw: value };
      for (const rule of props.conditionalFormats as Array<Record<string, any>>) {
        if (rule.column !== '__row' && rule.column !== col.key) continue;
        if (matchRule(value, rule.operator, String(rule.value ?? ''))) {
          cell.bg = rule.bg;
          cell.color = rule.color;
        }
      }
      cells.push(cell);
    }
    const rowStyle = { bg: undefined as string | undefined, color: undefined as string | undefined };
    for (const rule of props.conditionalFormats as Array<Record<string, any>>) {
      if (rule.column !== '__row') continue;
      const anyMatch = cells.some((c) => matchRule(c.raw, rule.operator, String(rule.value ?? '')));
      if (anyMatch) {
        rowStyle.bg = rule.bg;
        rowStyle.color = rule.color;
      }
    }
    return { cells, ...rowStyle };
  };

  const manualRows = Array.isArray(data?.[el.id]) ? (data[el.id] as Array<Record<string, any>>) : null;
  let rows: ResolvedTableRow[] = [];
  let fromAutoSource = false;

  if (source && source !== 'manual') {
    const bound = getPath(ctx, source);
    if (Array.isArray(bound) && bound.length > 0) {
      fromAutoSource = true;
      rows = bound.map((item, i) =>
        buildRow(item && typeof item === 'object' ? (item as Record<string, any>) : { value: item }, i),
      );
    }
  }
  if (!fromAutoSource && manualRows && manualRows.length > 0) {
    rows = manualRows.map((row, i) => buildRow(row && typeof row === 'object' ? row : {}, i));
  }
  // "Add rows based on a column": one row per configured value/option of the
  // chosen column. This keeps controlled tables (for example a fixed process
  // or test list) complete even before the batch user adds any row.
  if (!fromAutoSource && rows.length === 0 && props.rowsFromColumn) {
    const colDef =
      colByKey.get(String(props.rowsFromColumn)) ??
      (props.columns as Array<Record<string, any>>).find(
        (c) => String(c.label ?? '') === String(props.rowsFromColumn),
      );
    if (colDef) {
      const values: string[] = Array.isArray(colDef.options) && colDef.options.length > 0
        ? colDef.options.map(String)
        : String(colDef.defaultValue ?? '')
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
      if (values.length > 0) {
        rows = values.map((value, i) =>
          buildRow({ [String(colDef.key ?? colDef.id)]: value }, i),
        );
      }
    }
  }
  if (!fromAutoSource && rows.length === 0) {
    rows = Array.from({ length: Math.max(0, Number(props.rows) || 0) }, (_, i) =>
      buildRow(manualRows?.[i] ?? {}, i),
    );
  }
  return {
    columns,
    rows,
    merges: rowMerges,
    headerMerges,
    totalWidth: 100,
    fromAutoSource,
  };
}

/** Build attachment lists / PDFs for media elements. */
export function resolveAttachments(
  el: Record<string, any>,
  ctx: Record<string, any>,
  mimeFilter?: (mime: string) => boolean,
): Array<Record<string, any>> {
  const props = el.props ?? {};
  let list: Array<Record<string, any>> = Array.isArray(ctx.attachments?.list) ? ctx.attachments.list : [];
  const binding = typeof props.binding === 'string' ? props.binding.trim() : '';
  if (binding) {
    const bound = getPath(ctx, binding);
    if (Array.isArray(bound)) list = bound as Array<Record<string, any>>;
  }
  if (props.stageFilter) {
    list = list.filter((a) => String(a.stageSlug ?? '') === String(props.stageFilter));
  }
  if (mimeFilter) list = list.filter((a) => mimeFilter(String(a.mimeType ?? '')));
  const limit = Number(props.limit);
  if (Number.isFinite(limit) && limit > 0) list = list.slice(0, limit);
  return list;
}

/** Strip/interpret tiny rich-text subset into styled runs. */
export interface RichRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export function parseRichText(html: string): Array<{ runs: RichRun[]; align?: 'left' | 'center' | 'right'; list?: 'bullet' | 'number' }> {
  const paragraphs: Array<{ runs: RichRun[]; align?: 'left' | 'center' | 'right'; list?: 'bullet' | 'number' }> = [];
  const source = String(html ?? '')
    .replace(/\r/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<(strong|b)>/gi, '<b>')
    .replace(/<\/(strong|b)>/gi, '</b>')
    .replace(/<(em|i)>/gi, '<i>')
    .replace(/<\/(em|i)>/gi, '</i>');
  const blocks = source.split(/\n+/);
  let pendingList: 'bullet' | 'number' | undefined;
  for (const rawBlock of blocks) {
    if (!rawBlock.trim()) continue;
    let block = rawBlock;
    let list: 'bullet' | 'number' | undefined;
    const liMatch = block.match(/^\s*<li>([\s\S]*?)<\/li>\s*$/i);
    if (/^\s*<li/i.test(block) || /^\s*•/.test(block)) {
      list = pendingList ?? 'bullet';
      block = block.replace(/^\s*<li[^>]*>/i, '').replace(/<\/li>\s*$/i, '').replace(/^\s*•\s*/, '');
    } else if (/^\s*\d+[.)]\s/.test(block)) {
      list = 'number';
      block = block.replace(/^\s*\d+[.)]\s*/, '');
    }
    if (/^\s*<ul/i.test(rawBlock)) pendingList = 'bullet';
    else if (/^\s*<ol/i.test(rawBlock)) pendingList = 'number';
    let align: 'left' | 'center' | 'right' | undefined;
    const alignMatch = block.match(/<p[^>]*style="[^"]*text-align:\s*(left|center|right)/i);
    if (alignMatch) align = alignMatch[1].toLowerCase() as 'left' | 'center' | 'right';
    const runs: RichRun[] = [];
    let bold = 0;
    let italic = 0;
    let underline = 0;
    const tokens = block.replace(/<p[^>]*>/gi, '').replace(/<\/p>/gi, '').split(/(<[^>]+>)/g);
    for (const token of tokens) {
      if (!token) continue;
      const tag = token.match(/^<\s*(\/?)\s*(b|i|u)\s*>$/i);
      if (tag) {
        const delta = tag[1] === '/' ? -1 : 1;
        if (tag[2].toLowerCase() === 'b') bold = Math.max(0, bold + delta);
        if (tag[2].toLowerCase() === 'i') italic = Math.max(0, italic + delta);
        if (tag[2].toLowerCase() === 'u') underline = Math.max(0, underline + delta);
        continue;
      }
      if (token.startsWith('<')) continue;
      const decoded = token
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"');
      if (!decoded) continue;
      runs.push({ text: decoded, bold: bold > 0, italic: italic > 0, underline: underline > 0 });
    }
    if (runs.length > 0) paragraphs.push({ runs, align, list });
  }
  return paragraphs;
}

export function stripHtml(value: string): string {
  return String(value ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
