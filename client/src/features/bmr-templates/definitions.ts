import {
  AlignLeft,
  Barcode,
  BadgeCheck,
  Boxes,
  Calculator,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Clock,
  Columns,
  FileText,
  Fingerprint,
  Hash,
  Heading,
  Image,
  Images,
  Info,
  LayoutGrid,
  List,
  ListOrdered,
  Minus,
  MoveVertical,
  Package,
  Paperclip,
  PenLine,
  QrCode,
  RectangleHorizontal,
  SeparatorHorizontal,
  ShieldCheck,
  Square,
  StickyNote,
  Table,
  Tag,
  Text,
  ThumbsUp,
  ToggleLeft,
  Type,
  User,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';

export const FONT_FAMILIES = [
  { value: 'Helvetica', label: 'Helvetica / Arial (sans)' },
  { value: 'Times New Roman', label: 'Times New Roman (serif)' },
  { value: 'Courier New', label: 'Courier New (mono)' },
];

export const ALIGN_OPTIONS = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
];

export const TABLE_KINDS = [
  { value: 'basic', label: 'Basic table' },
  { value: 'dynamic', label: 'Dynamic records table' },
  { value: 'inspection', label: 'Inspection table' },
  { value: 'materialConsumption', label: 'Material consumption table' },
  { value: 'manufacturing', label: 'Manufacturing steps table' },
  { value: 'custom', label: 'Custom table' },
];

export const COLUMN_TYPES = [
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
];

export const DATA_BINDINGS: Array<{ value: string; label: string; group: string }> = [
  { value: 'batch.batchNo', label: 'Batch number', group: 'Batch' },
  { value: 'batch.productName', label: 'Product name (with size)', group: 'Batch' },
  { value: 'batch.catalogueNo', label: 'Catalogue number', group: 'Batch' },
  { value: 'batch.size', label: 'Size', group: 'Batch' },
  { value: 'batch.batchSize', label: 'Batch size', group: 'Batch' },
  { value: 'batch.manufacturingDate', label: 'Manufacturing date', group: 'Batch' },
  { value: 'batch.sterilityDate', label: 'Sterility date', group: 'Batch' },
  { value: 'batch.expiryDate', label: 'Expiry date', group: 'Batch' },
  { value: 'batch.status', label: 'Batch status', group: 'Batch' },
  { value: 'batch.currentRevision', label: 'Batch record revision', group: 'Batch' },
  { value: 'batch.createdAt', label: 'Batch created at', group: 'Batch' },
  { value: 'product.name', label: 'Product name', group: 'Product' },
  { value: 'product.catalogueNo', label: 'Product catalogue no.', group: 'Product' },
  { value: 'product.size', label: 'Product size', group: 'Product' },
  { value: 'product.description', label: 'Product description', group: 'Product' },
  { value: 'product.shelfLifeMonths', label: 'Shelf life (months)', group: 'Product' },
  { value: 'product.defaultBatchSize', label: 'Default batch size', group: 'Product' },
  { value: 'template.docId', label: 'Document ID', group: 'Document' },
  { value: 'template.issueNo', label: 'Issue number', group: 'Document' },
  { value: 'template.revisionNo', label: 'Revision number', group: 'Document' },
  { value: 'template.effectiveDate', label: 'Effective date', group: 'Document' },
  { value: 'template.name', label: 'Template name', group: 'Document' },
  { value: 'process.sterilizationParams.temperatureC', label: 'Sterilization temperature', group: 'Process' },
  { value: 'process.sterilizationParams.durationHours', label: 'Sterilization duration', group: 'Process' },
  { value: 'process.sterilizationParams.etoCartridgeGrams', label: 'ETO cartridge (g)', group: 'Process' },
  { value: 'process.sterilizationParams.sopRef', label: 'Sterilization SOP', group: 'Process' },
  { value: 'process.sealingParams.temperatureC', label: 'Sealing temperature', group: 'Process' },
  { value: 'process.sealingParams.sopRef', label: 'Sealing SOP', group: 'Process' },
  { value: 'process.sterilitySop', label: 'Sterility SOP', group: 'Process' },
  { value: 'process.betSop', label: 'BET SOP', group: 'Process' },
  { value: 'process.storageCondition', label: 'Storage condition', group: 'Process' },
  { value: 'process.manufacturingInstruction', label: 'Manufacturing instruction', group: 'Process' },
  { value: 'eto.cartridgeBatchNo', label: 'ETO batch no.', group: 'ETO' },
  { value: 'eto.manufacturer', label: 'ETO manufacturer', group: 'ETO' },
  { value: 'eto.expiryDate', label: 'ETO expiry date', group: 'ETO' },
  { value: 'eto.receivedDate', label: 'ETO received date', group: 'ETO' },
  { value: 'eto.quantityGrams', label: 'ETO quantity (g)', group: 'ETO' },
  { value: 'eto.usedAt', label: 'ETO selected date/time', group: 'ETO' },
  { value: 'eto.cartridgeId', label: 'ETO cartridge id', group: 'ETO' },
  { value: 'attachments.count', label: 'Attachment count', group: 'Attachments' },
  { value: 'attachments.summary', label: 'Attachment list (summary)', group: 'Attachments' },
  { value: 'attachments.list', label: 'Attachment list (table/media)', group: 'Attachments' },
  { value: 'stages.rawMaterialQc.checks', label: 'RM QC checks (table)', group: 'Stage data' },
  { value: 'stages.rawMaterialConsumption.lines', label: 'RM consumption lines (table)', group: 'Stage data' },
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
  { value: 'approvals.preparedBy', label: 'Prepared by signature', group: 'Approvals' },
  { value: 'approvals.checkedBy', label: 'Checked by signature', group: 'Approvals' },
  { value: 'approvals.verifiedBy', label: 'Verified by signature', group: 'Approvals' },
  { value: 'approvals.approvedBy', label: 'Approved by signature', group: 'Approvals' },
  { value: 'approvals.authorizedSignatory', label: 'Authorized signatory', group: 'Approvals' },
].map((b) => ({ value: b.value, label: b.label, group: b.group }));

let counter = 0;
export function uid(prefix = 'id'): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || uid('c');
}

export function tableColumns(kind = 'dynamic'): Array<Record<string, any>> {
  const col = (label: string, type: string, width: number, extra: Record<string, any> = {}) => ({
    id: uid('col'),
    key: slug(label),
    label,
    type,
    width,
    align: 'left',
    binding: '',
    options: [],
    formula: '',
    required: false,
    defaultValue: '',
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
    case 'basic':
      return [
        col('Parameter', 'text', 50),
        col('Details', 'text', 50),
      ];
    default:
      return [col('Column 1', 'text', 34), col('Column 2', 'text', 33), col('Column 3', 'text', 33)];
  }
}

export function tablePreset(kind: string): Record<string, any> {
  const dataSourceByKind: Record<string, string> = {
    inspection: 'stages.inProcessQc.checks',
    materialConsumption: 'stages.rawMaterialConsumption.lines',
    manufacturing: 'stages.manufacturing.steps',
  };
  return {
    tableKind: kind,
    title: '',
    columns: tableColumns(kind),
    dataSource: dataSourceByKind[kind] && kind !== 'inspection' ? dataSourceByKind[kind] : 'manual',
    rows: kind === 'basic' || kind === 'custom' ? 4 : 3,
    repeatable: true,
    showRowNumbers: kind !== 'basic',
    repeatHeader: true,
    headerStyle: { bg: '#e8eef3', color: '#14212b', bold: true, fontSize: 8.5 },
    borderColor: '#7b8790',
    borderWidth: 0.6,
    cellPadding: 4,
    fontSize: 8.5,
    color: '#14212b',
    minRowHeight: 22,
    merges: [],
    conditionalFormats: [],
    width: 100,
    margin: 5,
  };
}

export interface LibraryItem {
  type: string;
  label: string;
  description?: string;
  icon: LucideIcon;
  preset?: Record<string, any>;
}

export interface LibraryGroup {
  id: string;
  label: string;
  items: LibraryItem[];
}

export const ELEMENT_LIBRARY: LibraryGroup[] = [
  {
    id: 'text',
    label: 'Text',
    items: [
      { type: 'heading', label: 'Section heading', icon: Heading },
      { type: 'subheading', label: 'Subheading', icon: Type },
      { type: 'paragraph', label: 'Paragraph', icon: AlignLeft },
      { type: 'richText', label: 'Rich text', icon: Text },
      { type: 'bulletList', label: 'Bullet list', icon: List },
      { type: 'numberedList', label: 'Numbered list', icon: ListOrdered },
      { type: 'instructions', label: 'Instructions box', icon: Info },
      { type: 'notes', label: 'Note / callout', icon: StickyNote },
      { type: 'divider', label: 'Divider line', icon: Minus },
      { type: 'spacer', label: 'Spacer', icon: MoveVertical },
    ],
  },
  {
    id: 'data',
    label: 'Data Fields',
    items: [
      { type: 'text', label: 'Single-line text', icon: Type },
      { type: 'textarea', label: 'Multi-line text', icon: AlignLeft },
      { type: 'number', label: 'Number', icon: Hash },
      { type: 'decimal', label: 'Decimal', icon: Hash },
      { type: 'date', label: 'Date', icon: Calendar },
      { type: 'time', label: 'Time', icon: Clock },
      { type: 'datetime', label: 'Date & time', icon: Calendar },
      { type: 'select', label: 'Dropdown', icon: ChevronDown },
      { type: 'radio', label: 'Radio options', icon: Square },
      { type: 'checkbox', label: 'Checkbox', icon: CheckSquare },
      { type: 'yesno', label: 'Yes / No', icon: ToggleLeft },
      { type: 'passfail', label: 'Pass / Fail', icon: CheckCircle2 },
      { type: 'calculated', label: 'Calculated value', icon: Calculator },
      { type: 'productInfo', label: 'Product information', icon: Package },
      { type: 'batchInfo', label: 'Batch information', icon: Boxes },
    ],
  },
  {
    id: 'tables',
    label: 'Tables',
    items: [
      { type: 'table', label: 'Basic table', icon: Table, preset: { tableKind: 'basic' } },
      { type: 'table', label: 'Dynamic records table', icon: Table, preset: { tableKind: 'dynamic' } },
      { type: 'table', label: 'Inspection table', icon: Table, preset: { tableKind: 'inspection' } },
      { type: 'table', label: 'Material consumption', icon: Table, preset: { tableKind: 'materialConsumption' } },
      { type: 'table', label: 'Manufacturing steps', icon: Table, preset: { tableKind: 'manufacturing' } },
      { type: 'table', label: 'Custom table', icon: Table, preset: { tableKind: 'custom' } },
    ],
  },
  {
    id: 'media',
    label: 'Media & Codes',
    items: [
      { type: 'image', label: 'Image', icon: Image },
      { type: 'imageGallery', label: 'Image gallery', icon: Images },
      { type: 'imageCaption', label: 'Image with caption', icon: Images },
      { type: 'attachment', label: 'Attachment list', icon: Paperclip },
      { type: 'pdfAttachment', label: 'PDF attachments', icon: FileText },
      { type: 'productLabel', label: 'Product label', icon: Tag },
      { type: 'qrCode', label: 'QR code', icon: QrCode },
      { type: 'barcode', label: 'Barcode', icon: Barcode },
    ],
  },
  {
    id: 'approval',
    label: 'Signatures & Approval',
    items: [
      { type: 'signature', label: 'Signature block', icon: PenLine },
      { type: 'authorizedSignature', label: 'Authorized signature', icon: ShieldCheck },
      { type: 'preparedBy', label: 'Prepared by', icon: PenLine },
      { type: 'checkedBy', label: 'Checked by', icon: BadgeCheck },
      { type: 'verifiedBy', label: 'Verified by', icon: UserCheck },
      { type: 'approvedBy', label: 'Approved by', icon: ThumbsUp },
      { type: 'designation', label: 'Designation', icon: User },
      { type: 'approvalDate', label: 'Approval date', icon: CalendarCheck },
      { type: 'digitalSignature', label: 'Digital signature', icon: Fingerprint },
    ],
  },
  {
    id: 'layout',
    label: 'Layout',
    items: [
      { type: 'columns', label: 'Two columns', icon: Columns, preset: { columns: 2 } },
      { type: 'columns', label: 'Three columns', icon: Columns, preset: { columns: 3 } },
      { type: 'columns', label: 'Grid of containers', icon: LayoutGrid, preset: { columns: 4 } },
      { type: 'container', label: 'Container box', icon: RectangleHorizontal },
      { type: 'pageBreak', label: 'Page break', icon: SeparatorHorizontal },
    ],
  },
];

const SIGNATURE_LABELS: Record<string, string> = {
  signature: 'Signature',
  authorizedSignature: 'Authorized Signatory',
  preparedBy: 'Prepared By',
  checkedBy: 'Checked By',
  verifiedBy: 'Verified By',
  approvedBy: 'Approved By',
  designation: 'Designation',
  approvalDate: 'Approval Date',
  digitalSignature: 'Digital Signature',
};

export function elementLabel(type: string): string {
  for (const g of ELEMENT_LIBRARY) {
    for (const it of g.items) {
      if (it.type === type && (!it.preset || type !== 'table')) return it.label;
    }
  }
  return SIGNATURE_LABELS[type] ?? type;
}

/** Create a new element instance with sensible defaults for its type. */
export function createElement(type: string, preset: Record<string, any> = {}): Record<string, any> {
  const id = uid('el');
  const base: Record<string, any> = { id, type, props: {} };
  const p: Record<string, any> = base.props;
  const sigBinding: Record<string, string> = {
    preparedBy: 'approvals.preparedBy',
    checkedBy: 'approvals.checkedBy',
    verifiedBy: 'approvals.verifiedBy',
    approvedBy: 'approvals.approvedBy',
    authorizedSignature: 'approvals.authorizedSignatory',
    signature: 'approvals.approvedBy',
    digitalSignature: 'approvals.approvedBy',
  };

  switch (type) {
    case 'heading':
      p.text = 'Section Heading';
      p.fontSize = 13.5;
      p.bold = true;
      p.color = '#0b4f6c';
      break;
    case 'subheading':
      p.text = 'Subheading';
      p.fontSize = 11;
      p.bold = true;
      break;
    case 'paragraph':
      p.text = 'Enter paragraph text here. Use the properties panel to change font, alignment and spacing.';
      p.fontSize = 9.5;
      break;
    case 'richText':
      p.text = '<p>Rich text with <b>bold</b>, <i>italic</i> and <u>underline</u>.</p>';
      p.fontSize = 9.5;
      break;
    case 'bulletList':
      p.items = ['First point', 'Second point'];
      p.fontSize = 9.5;
      break;
    case 'numberedList':
      p.items = ['First step', 'Second step'];
      p.fontSize = 9.5;
      break;
    case 'instructions':
      p.text = 'Instructions: complete all applicable fields in permanent ink / system entry.';
      break;
    case 'notes':
      p.text = 'Note: record any deviation with a justification.';
      break;
    case 'divider':
      p.borderColor = '#9fb0bd';
      p.borderWidth = 0.8;
      break;
    case 'spacer':
      p.height = 14;
      break;
    case 'text':
    case 'textarea':
    case 'number':
    case 'decimal':
    case 'date':
    case 'time':
    case 'datetime':
    case 'select':
    case 'radio':
    case 'checkbox':
    case 'yesno':
    case 'passfail':
    case 'calculated':
    case 'productInfo':
    case 'batchInfo': {
      const labels: Record<string, string> = {
        text: 'Text field',
        textarea: 'Observations',
        number: 'Number',
        decimal: 'Quantity',
        date: 'Date',
        time: 'Time',
        datetime: 'Date & Time',
        select: 'Select option',
        radio: 'Choose one',
        checkbox: 'Verified',
        yesno: 'Applicable?',
        passfail: 'Result',
        calculated: 'Calculated value',
        productInfo: 'Product information',
        batchInfo: 'Batch information',
      };
      p.label = labels[type] ?? 'Field';
      p.width = 100;
      if (type === 'textarea') p.rows = 3;
      if (type === 'select' || type === 'radio') p.options = ['Option 1', 'Option 2'];
      if (type === 'calculated') p.formula = '{batch.batchSize} * 1';
      if (type === 'productInfo') p.binding = 'product.description';
      if (type === 'batchInfo') p.binding = 'batch.status';
      break;
    }
    case 'table':
      Object.assign(p, tablePreset(String(preset.tableKind ?? 'dynamic')));
      break;
    case 'image':
      p.src = '';
      p.width = 60;
      p.caption = '';
      p.align = 'left';
      break;
    case 'imageGallery': {
      const cols: number = Number(preset.columns ?? 2);
      p.columns = cols;
      p.images = Array.from({ length: cols }, () => ({ src: '', caption: '' }));
      break;
    }
    case 'imageCaption':
      p.src = '';
      p.width = 60;
      p.caption = 'Figure caption';
      p.description = '';
      break;
    case 'attachment':
      p.title = 'Attachments';
      p.filter = 'all';
      break;
    case 'pdfAttachment':
      p.title = 'Attached PDF Documents';
      break;
    case 'productLabel':
      p.width = 55;
      p.caption = 'Product label';
      break;
    case 'qrCode':
      p.binding = 'batch.batchNo';
      p.value = '';
      p.size = 24;
      p.caption = '';
      break;
    case 'barcode':
      p.binding = 'batch.batchNo';
      p.value = '';
      p.width = 52;
      p.caption = '';
      break;
    case 'designation':
    case 'approvalDate':
      p.binding = sigBinding.signature;
      break;
    default:
      if (SIGNATURE_LABELS[type]) {
        p.label = SIGNATURE_LABELS[type];
        p.binding = sigBinding[type] ?? '';
        p.width = 100;
        if (type === 'signature') p.showStatement = true;
      } else if (type === 'columns') {
        const count: number = Math.max(2, Math.min(4, Number(preset.columns ?? 2)));
        base.props = { widths: Array.from({ length: count }, () => Math.round(100 / count)), gap: 8, margin: 5 };
        base.columns = Array.from({ length: count }, () => ({ id: uid('col'), elements: [] }));
        return base;
      } else if (type === 'container') {
        base.props = { padding: 6, margin: 5, borderWidth: 0.6, borderColor: '#c3ced7', bg: '#ffffff' };
        base.elements = [];
        return base;
      }
      break;
  }
  return base;
}

export function emptyBmrDocument(name: string): Record<string, any> {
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
    sections: [
      {
        id: uid('sec'),
        key: 'BATCH_DETAILS',
        title: 'Batch Details',
        hidden: false,
        pageBreakBefore: false,
        instructions: '',
        elements: [
          {
            id: uid('el'),
            type: 'columns',
            props: { widths: [50, 50], gap: 8, margin: 5 },
            columns: [
              {
                id: uid('col'),
                elements: [
                  { ...createElement('text'), props: { ...createElement('text').props, label: 'Batch No.', binding: 'batch.batchNo' } },
                  { id: uid('el'), type: 'text', props: { label: 'Product Name', binding: 'batch.productName', width: 100 } },
                ],
              },
              {
                id: uid('col'),
                elements: [
                  { id: uid('el'), type: 'text', props: { label: 'Batch Size', binding: 'batch.batchSize', width: 100 } },
                  { id: uid('el'), type: 'date', props: { label: 'Manufacturing Date', binding: 'batch.manufacturingDate', width: 100 } },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

export const STATUS_STYLES: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-700 border-slate-200',
  IN_REVIEW: 'bg-amber-50 text-amber-700 border-amber-200',
  APPROVED: 'bg-sky-50 text-sky-700 border-sky-200',
  PUBLISHED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  ARCHIVED: 'bg-rose-50 text-rose-700 border-rose-200',
  SUPERSEDED: 'bg-slate-50 text-slate-500 border-slate-200',
};
