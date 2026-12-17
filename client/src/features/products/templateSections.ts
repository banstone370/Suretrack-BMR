import type { Product, Role } from '../../types';

/** Template shape used to seed the section builder (saved template or a blank draft). */
export type TemplateSectionsSource = Partial<
  Exclude<NonNullable<Product['processTemplateId']>, string>
>;

export type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'time'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'user';

export type SectionLayout = 'table' | 'keyValue';

export interface SectionFieldRow {
  key: string;
  label: string;
  type: FieldType;
  options: string;
  /** Role strings allowed to edit this field's value. */
  roles: string[];
  /** User ids allowed to edit this field's value. */
  users: string[];
}

export interface SectionRow {
  key: string;
  custom: boolean;
  title: string;
  /** Extra centred headings, one per line. */
  headings: string;
  instructionHeading: string;
  instructions: string;
  tableHeading: string;
  fields: SectionFieldRow[];
  labels: Record<string, string>;
  enabled: boolean;
  instructionHeadingEnabled: boolean;
  instructionsEnabled: boolean;
  tableEnabled: boolean;
  layout: SectionLayout;
}

export interface SectionDef {
  key: string;
  label: string;
  defaultTitle: string;
  instructionHeading?: string;
  tableHeading?: string;
  columns: string[];
  labels?: Array<{ key: string; label: string }>;
}

export const FIELD_TYPES: Array<{ value: FieldType; label: string }> = [
  { value: 'text', label: 'Simple text' },
  { value: 'textarea', label: 'Text area' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'time', label: 'Time' },
  { value: 'select', label: 'Dropdown' },
  { value: 'radio', label: 'Radio button' },
  { value: 'checkbox', label: 'Checkbox / multiple choice' },
  { value: 'user', label: 'User (Done by / Checked by)' },
];

/** Roles that can be granted edit access on a single table column. */
export const FIELD_ROLES: Role[] = [
  'ADMIN',
  'PRODUCTION_CHEMIST',
  'QC_OFFICER',
  'PACKING_OPERATOR',
  'STERILIZATION_OPERATOR',
  'QA_APPROVER',
  'DISPATCH_USER',
];

/** Every built-in BMR PDF section with its default headings and table columns. */
const SECTION_DEFS: SectionDef[] = [
  {
    key: 'RAW_MATERIAL_QC',
    label: 'Raw material QC',
    defaultTitle: 'QUALITY CHECKING OF RAW MATERIAL',
    instructionHeading: 'GENERAL INSTRUCTION FOR QUALITY CHECKING',
    columns: [
      'Sr. No.',
      'PROCESS',
      'DONE ON',
      'START TIME',
      'END TIME',
      'OBSERVATION / NOTE',
      'DONE BY',
      'CHECKED BY',
    ],
    labels: [
      { key: 'defaultObservation', label: 'Default observation for new rows' },
      { key: 'defaultResult', label: 'Default result (PASS / FAIL / NA)' },
    ],
  },
  {
    key: 'RAW_MATERIAL_CONSUMPTION',
    label: 'Raw material consumption',
    defaultTitle: 'RAW MATERIAL CONSUMPTION RECORD',
    instructionHeading: 'GENERAL INSTRUCTION FOR ISSUE OF RAW MATERIAL',
    columns: [
      'Sr. No.',
      'RAW MATERIAL NAME',
      'BATCH NO',
      'QUALITY CHECKED ON',
      'QUANTITY',
      'DONE BY',
      'CHECKED BY',
    ],
  },
  {
    key: 'MANUFACTURING',
    label: 'Manufacturing',
    defaultTitle: 'MANUFACTURING PROCESS',
    instructionHeading: 'GENERAL INSTRUCTION FOR MANUFACTURING PROCESS',
    tableHeading: 'RECORD FOR AREA/EQUIPMENT LINE CLEARANCE FOR MANUFACTURING PROCESS',
    columns: ['Sr. No.', 'PROCESS', 'DONE ON', 'START TIME', 'END TIME', 'DONE BY'],
    labels: [
      { key: 'checkedBy', label: 'Clearance label' },
      { key: 'totalManufactured', label: 'Total manufactured label' },
      { key: 'totalRejected', label: 'Total rejected label' },
      { key: 'verifiedBy', label: 'Verified by label' },
    ],
  },
  {
    key: 'IN_PROCESS_QC',
    label: 'In-process QC',
    defaultTitle: 'INPROCESS QUALITY CHECKING',
    instructionHeading: 'GENERAL INSTRUCTIONS FOR IN-PROCESS QUALITY CHECKING',
    columns: ['Sr. No.', 'PROCESS', 'DONE ON', 'OBSERVATION / NOTE', 'DONE BY'],
    labels: [
      { key: 'totalInspected', label: 'Total inspected label' },
      { key: 'totalRejected', label: 'Total rejected label' },
      { key: 'totalGood', label: 'Total good label' },
      { key: 'verifiedBy', label: 'Verified by label' },
    ],
  },
  {
    key: 'PACKING',
    label: 'Packing',
    defaultTitle: 'PACKING RECORD',
    instructionHeading: 'GENERAL INSTRUCTIONS FOR PACKING PROCESS',
    tableHeading: 'RECORD FOR LINE CLEARANCE FOR PACKING PROCESS',
    columns: [
      'Sr. No.',
      'Date of packing',
      'Quantity Of Pouch Taken',
      'Quantity Of Device Packed',
      'No. Of Pouches Damaged',
      'Done by',
      'Checked by',
    ],
    labels: [
      { key: 'checkedBy', label: 'Clearance label' },
      { key: 'verifiedBy', label: 'Verified by label' },
    ],
  },
  {
    key: 'SEALING',
    label: 'Sealing',
    defaultTitle: 'SEALING RECORD',
    instructionHeading: 'GENERAL INSTRUCTIONS FOR SEALING PROCESS',
    tableHeading: 'RECORD FOR LINE CLEARANCE FOR SEALING PROCESS',
    columns: [
      'Sr. No.',
      'Date of sealing',
      'Quantity Of Devises Sealed',
      'Total Damages In The Process',
      'Done by',
      'Checked by',
    ],
    labels: [
      { key: 'checkedBy', label: 'Clearance label' },
      { key: 'verifiedBy', label: 'Verified by label' },
    ],
  },
  {
    key: 'VISUAL_INSPECTION',
    label: 'Visual inspection',
    defaultTitle: 'VISUAL INSPECTION FOR DUST/FOREIGN PARTICLES',
    tableHeading: 'RECORD FOR LINE CLEARANCE FOR VISUAL INSPECTION PROCESS',
    columns: [
      'Sr. No.',
      'Date of visual inspection',
      'Total number of units checked',
      'Number of units with white particles found',
      'Total number of good units found',
      'Done by',
      'Checked by',
    ],
    labels: [
      { key: 'checkedBy', label: 'Clearance label' },
      { key: 'verifiedBy', label: 'Verified by label' },
    ],
  },
  {
    key: 'STERILIZATION',
    label: 'Sterilization',
    defaultTitle: 'STERILIZATION RECORD',
    instructionHeading: 'GENERAL INSTRUCTIONS FOR STERILIZATION PROCESS',
    tableHeading: 'RECORD FOR LINE CLEARANCE FOR THE ETO STERILIZER',
    columns: [
      'DATE',
      'QUANTITY',
      'START TIME',
      'END TIME',
      'OPERATOR',
      'CHECKED BY',
      'BATCH NO',
      'RECEIVED ON',
      'EXPIRY DATE',
    ],
    labels: [
      { key: 'checkedBy', label: 'Clearance label' },
      { key: 'verifiedBy', label: 'Verified by label' },
      { key: 'paramsHeading', label: 'Process parameters heading' },
      { key: 'cartridgeTitle', label: 'ETO cartridge table heading' },
    ],
  },
  {
    key: 'LABELLING',
    label: 'Labelling',
    defaultTitle: 'BATCH LABELLING RECORD',
    instructionHeading: 'GENERAL INSTRUCTIONS FOR LABELLING PROCESS',
    tableHeading: 'RECORD FOR LINE CLEARANCE FOR THE LABELLING PROCESS',
    columns: [],
    labels: [
      { key: 'checkedBy', label: 'Clearance label' },
      { key: 'verifiedBy', label: 'Verified by label' },
      { key: 'activityTitle', label: 'Activity heading' },
      { key: 'labelsPrintedBy', label: 'Labels printed by label' },
      { key: 'labelsPrinted', label: 'Labels printed label' },
      { key: 'devicesLabelled', label: 'Devices labelled label' },
      { key: 'labelsDestroyed', label: 'Labels destroyed label' },
      { key: 'doneOn', label: 'Done on label' },
    ],
  },
  {
    key: 'STERILITY_TEST',
    label: 'Sterility test',
    defaultTitle: 'STERILITY TEST RECORD',
    columns: [],
    labels: [
      { key: 'sop', label: 'SOP label' },
      { key: 'sampleQuantity', label: 'Sample quantity label' },
      { key: 'doneOn', label: 'Done on label' },
      { key: 'reportNo', label: 'Report no label' },
      { key: 'result', label: 'Result label' },
      { key: 'checkedBy', label: 'Checked by label' },
      { key: 'startTime', label: 'Start time label' },
      { key: 'endTime', label: 'End time label' },
    ],
  },
  {
    key: 'BET_TEST',
    label: 'BET test',
    defaultTitle: 'BET TEST RECORD',
    columns: [],
    labels: [
      { key: 'sop', label: 'SOP label' },
      { key: 'sampleQuantity', label: 'Sample quantity label' },
      { key: 'doneOn', label: 'Done on label' },
      { key: 'reportNo', label: 'Report no label' },
      { key: 'result', label: 'Result label' },
      { key: 'checkedBy', label: 'Checked by label' },
      { key: 'startTime', label: 'Start time label' },
      { key: 'endTime', label: 'End time label' },
    ],
  },
  {
    key: 'CONTROL_SAMPLE',
    label: 'Control sample',
    defaultTitle: 'CONTROL SAMPLE RECORD',
    columns: [],
    labels: [
      { key: 'sampleRetained', label: 'Sample retained label' },
      { key: 'sampleQuantity', label: 'Sample quantity label' },
      { key: 'doneBy', label: 'Done by label' },
      { key: 'checkedBy', label: 'Checked by label' },
    ],
  },
  {
    key: 'FINISHED_GOODS',
    label: 'Finished goods',
    defaultTitle: 'BATCH PACKING RECORD',
    tableHeading: 'AFTER COMPLIANCE MATERIAL SHIFTED TO FINISHED GOODS',
    columns: [],
    labels: [
      { key: 'quantity', label: 'Finished products label' },
      { key: 'transferDate', label: 'Transfer date label' },
      { key: 'transferNote', label: 'Transfer note label' },
    ],
  },
  {
    key: 'LABEL_OF_PRODUCT',
    label: 'Label of the product',
    defaultTitle: 'LABEL OF THE PRODUCT :-',
    columns: [],
  },
  {
    key: 'DISPATCH',
    label: 'Dispatch',
    defaultTitle: 'MATERIAL DISPATCH RECORD',
    columns: ['NAME OF CUSTOMER', 'BILL NO.', 'DATE OF DISPATCH', 'QTY DISPATCHED'],
    labels: [
      { key: 'authorizedSignatory', label: 'Authorized signatory label' },
      { key: 'signatoryRole', label: 'Signatory role label' },
    ],
  },
];

/** Sections that print no instruction text unless the template supplies some. */
const NO_DEFAULT_INSTRUCTIONS = new Set([
  'IN_PROCESS_QC',
  'STERILITY_TEST',
  'BET_TEST',
  'CONTROL_SAMPLE',
  'LABEL_OF_PRODUCT',
  'FINISHED_GOODS',
  'DISPATCH',
]);

export function sectionDef(key: string): SectionDef | undefined {
  return SECTION_DEFS.find((def) => def.key === key);
}

export function sectionLabel(key: string): string {
  return sectionDef(key)?.label ?? key.replace(/_/g, ' ');
}

export function instructionHint(key: string, custom: boolean): string {
  if (custom) return 'Blank = no instructions are printed for this section.';
  if (key === 'SEALING') {
    return 'Blank = sealing instructions are generated from the sealing modes above.';
  }
  if (NO_DEFAULT_INSTRUCTIONS.has(key)) {
    return 'Blank = no instructions are printed for this section.';
  }
  return 'Blank = the standard instructions for this section are printed.';
}

export function makeFields(labels: string[]): SectionFieldRow[] {
  return labels.map((label, index) => ({
    key: `col${index + 1}`,
    label,
    type: 'text',
    options: '',
    roles: [],
    users: [],
  }));
}

/** Merge the saved section list with the full catalogue, keeping saved order. */
export function initialSections(t: TemplateSectionsSource): SectionRow[] {
  const saved = t.sections ?? [];
  const rows: SectionRow[] = [];
  for (const section of saved) {
    const key = String(section?.key ?? '');
    if (!key || rows.some((row) => row.key === key)) continue;
    const def = sectionDef(key);
    const savedFields = (section.fields ?? []).map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      options: (field.options ?? []).join('\n'),
      roles: [...(field.roles ?? [])],
      users: [...(field.users ?? [])],
    }));
    const fields =
      savedFields.length > 0
        ? savedFields
        : def
          ? makeFields(section.columns?.length ? section.columns : def.columns)
          : makeFields(['Column 1', 'Column 2']);
    rows.push({
      key,
      custom: !def,
      title: section.title ?? '',
      headings: (section.headings ?? []).join('\n'),
      instructionHeading: section.instructionHeading ?? '',
      // The MANUFACTURING section prints the template-level manufacturing
      // instruction, so its own (now removed) editor never holds a list.
      instructions:
        section.key === 'MANUFACTURING' ? '' : (section.instructions ?? []).join('\n'),
      tableHeading: section.tableHeading ?? '',
      fields,
      labels: { ...(section.labels ?? {}) },
      enabled: section.enabled !== false,
      instructionHeadingEnabled: section.instructionHeadingEnabled !== false,
      instructionsEnabled: section.instructionsEnabled !== false,
      tableEnabled: section.tableEnabled !== false,
      layout: section.layout === 'keyValue' ? 'keyValue' : 'table',
    });
  }
  for (const def of SECTION_DEFS) {
    if (rows.some((row) => row.key === def.key)) continue;
    // Legacy templates have no section list; control sample and product label
    // were opt-in via extraSections, so keep that off state.
    const legacyExtraOff =
      saved.length === 0 &&
      (def.key === 'CONTROL_SAMPLE' || def.key === 'LABEL_OF_PRODUCT') &&
      !(t.extraSections ?? []).includes(def.key);
    rows.push({
      key: def.key,
      custom: false,
      title: '',
      headings: '',
      instructionHeading: '',
      instructions: '',
      tableHeading: '',
      fields: makeFields(def.columns),
      labels: {},
      enabled: !legacyExtraOff,
      instructionHeadingEnabled: true,
      instructionsEnabled: true,
      tableEnabled: true,
      layout: 'table',
    });
  }
  return rows;
}


/** Split a textarea value into trimmed non-empty lines. */
export function parseLines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Convert builder rows into the payload accepted by PUT /products/:id/template. */
export function serializeSections(sections: SectionRow[]) {
  return sections.map((section) => {
    const fields = section.fields
      .filter((field) => field.label.trim())
      .map((field) => {
        const options = field.options
          .split(/[\n,]/)
          .map((option) => option.trim())
          .filter(Boolean);
        return {
          key: field.key.trim() || field.label.trim().toLowerCase().replace(/\W+/g, '_'),
          label: field.label.trim(),
          type: field.type,
          options: options.length > 0 ? options : undefined,
          roles: field.roles.length > 0 ? field.roles : undefined,
          users: field.users.length > 0 ? field.users : undefined,
        };
      });
    return {
      key: section.key,
      title: section.title.trim() || undefined,
      headings: parseLines(section.headings),
      instructionHeading: section.instructionHeading.trim() || undefined,
      // MANUFACTURING prints the template-level manufacturing instruction
      // (single source of truth) — see manufacturingSection() in the PDF renderer.
      instructions: section.key === 'MANUFACTURING' ? [] : parseLines(section.instructions),
      tableHeading: section.tableHeading.trim() || undefined,
      columns: fields.map((field) => field.label),
      fields,
      labels: Object.fromEntries(
        Object.entries(section.labels)
          .map(([key, value]) => [key, value.trim()])
          .filter(([, value]) => value),
      ),
      enabled: section.enabled,
      instructionHeadingEnabled: section.instructionHeadingEnabled,
      instructionsEnabled: section.instructionsEnabled,
      tableEnabled: section.tableEnabled,
      layout: section.layout,
    };
  });
}

/** A fresh section list for a brand-new product template (all defaults). */
export function defaultSections(): SectionRow[] {
  return initialSections({ extraSections: [] });
}

/** Blank custom section row used by the builder's Add section button. */
export function newCustomSection(): SectionRow {
  return {
    key: `CUSTOM_${Date.now()}`,
    custom: true,
    title: 'NEW RECORD SECTION',
    headings: '',
    instructionHeading: 'GENERAL INSTRUCTIONS',
    instructions: '',
    tableHeading: '',
    fields: [
      { key: 'col1', label: 'Sr. No.', type: 'text', options: '', roles: [], users: [] },
      { key: 'col2', label: 'Details', type: 'textarea', options: '', roles: [], users: [] },
    ],
    labels: {},
    enabled: true,
    instructionHeadingEnabled: true,
    instructionsEnabled: true,
    tableEnabled: true,
    layout: 'table',
  };
}
