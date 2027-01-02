/**
 * Builds a downloadable Excel "component sheet" for one BMR template.
 *
 * Workbook layout:
 *  - Overview   : template metadata + section-by-section summary
 *  - Components : every component in template order, section-wise, including
 *                 nested columns/containers and table columns as sub-components
 *  - Links      : every relationship (data bindings, table sources, formula
 *                 references, visibility conditions, SOP placeholders, sign-off
 *                 roles, shared bindings, parent/table links)
 */
import {
  DATA_BINDINGS,
  countSopOccurrences,
  fieldSopSelections,
  type DocumentLike,
  type SopSelectionInput,
} from './bmrDocument.js';
import {
  defaultSignRoleLabel,
  normalizeSignRoles,
  resolveSectionSignatureBindings,
  type SignRoleDef,
} from './bmrSignRoles.js';
import { buildXlsx, type XlsxRowCell, type XlsxSheet } from '../utils/xlsxWriter.js';

const S_HEADER = 1;
const S_BODY = 2;
const S_TITLE = 3;
const S_LABEL = 4;
const S_BAND = 5;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

function plainText(value: unknown): string {
  return String(value ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|li|div|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function shortText(value: string, max = 600): string {
  const s = value.trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function bindingLabel(path: string): string {
  const found = DATA_BINDINGS.find((b) => b.value === path);
  return found ? `${found.label} (${found.group})` : '';
}

function conditionText(rule: Record<string, any> | undefined | null): string {
  if (!rule || !rule.field) return '';
  const op = String(rule.operator ?? 'equals');
  const val = rule.value === undefined || rule.value === null || rule.value === '' ? '' : ` "${String(rule.value)}"`;
  return `${rule.field} ${op}${val}`;
}

const TYPE_LABELS: Record<string, string> = {
  heading: 'Heading',
  subheading: 'Subheading',
  paragraph: 'Paragraph',
  richText: 'Rich text',
  bulletList: 'Bullet list',
  numberedList: 'Numbered list',
  instructions: 'Instruction box',
  notes: 'Note / callout',
  divider: 'Divider',
  spacer: 'Spacer',
  text: 'Text field',
  textarea: 'Multi-line text field',
  number: 'Number field',
  decimal: 'Decimal field',
  date: 'Date field',
  time: 'Time field',
  datetime: 'Date & time field',
  select: 'Dropdown field',
  radio: 'Radio field',
  checkbox: 'Checkbox',
  yesno: 'Yes / No field',
  passfail: 'Pass / Fail field',
  calculated: 'Calculated field',
  productInfo: 'Product info',
  batchInfo: 'Batch info',
  table: 'Table',
  image: 'Image',
  imageGallery: 'Image gallery',
  imageCaption: 'Image caption',
  attachment: 'Attachment',
  pdfAttachment: 'PDF attachment',
  productLabel: 'Product label',
  qrCode: 'QR code',
  barcode: 'Barcode',
  signature: 'Signature',
  authorizedSignature: 'Authorized signature',
  preparedBy: 'Prepared by',
  checkedBy: 'Checked by',
  verifiedBy: 'Verified by',
  approvedBy: 'Approved by',
  designation: 'Designation',
  approvalDate: 'Approval date',
  digitalSignature: 'Digital signature',
  columns: 'Columns layout',
  container: 'Container',
  pageBreak: 'Page break',
};

const SIGNATURE_TYPES = new Set([
  'signature',
  'authorizedSignature',
  'preparedBy',
  'checkedBy',
  'verifiedBy',
  'approvedBy',
  'digitalSignature',
]);

function elementLabel(el: Record<string, any>): string {
  const p = el.props ?? {};
  const type = String(el.type ?? '');
  if (type === 'bulletList' || type === 'numberedList') {
    const items = Array.isArray(p.items) ? p.items.map((i: unknown) => plainText(i)).filter(Boolean) : [];
    return items.map((item: string, i: number) => `${type === 'numberedList' ? `${i + 1}.` : '•'} ${item}`).join('\n');
  }
  if (type === 'columns') {
    const cols = Array.isArray(el.columns) ? el.columns.length : 0;
    return `Columns layout (${cols} column${cols === 1 ? '' : 's'})`;
  }
  if (type === 'table') return plainText(p.title) || 'Table';
  if (['heading', 'subheading', 'paragraph', 'richText', 'instructions', 'notes'].includes(type)) {
    return plainText(p.text);
  }
  if (SIGNATURE_TYPES.has(type)) {
    return plainText(p.label ?? p.roleLabel) || TYPE_LABELS[type] || type;
  }
  if (['designation', 'approvalDate'].includes(type)) return plainText(p.label) || TYPE_LABELS[type] || type;
  if (['image', 'imageGallery', 'imageCaption', 'productLabel'].includes(type)) {
    return plainText(p.caption ?? p.title ?? p.alt ?? p.description);
  }
  if (['attachment', 'pdfAttachment'].includes(type)) return plainText(p.label ?? p.title) || 'Attachment';
  if (['qrCode', 'barcode'].includes(type)) return plainText(p.label ?? p.value) || TYPE_LABELS[type] || type;
  if (type === 'divider' || type === 'spacer' || type === 'pageBreak') return '';
  return plainText(p.label ?? p.title ?? p.text);
}

function elementDetails(el: Record<string, any>): string {
  const p = el.props ?? {};
  const type = String(el.type ?? '');
  const bits: string[] = [];
  if (type === 'columns') {
    const widths = Array.isArray(p.widths) ? p.widths.join(' / ') : '';
    bits.push(`Widths: ${widths}%`, `Gap: ${p.gap ?? 0}`);
  } else if (type === 'container') {
    if (p.borderWidth) bits.push(`Border: ${p.borderWidth}px`);
    if (p.padding) bits.push(`Padding: ${p.padding}`);
  } else if (type === 'table') {
    bits.push(`Table kind: ${p.tableKind ?? 'dynamic'}`);
    bits.push(`Rows: ${p.rows ?? 0}`);
    bits.push(`Repeatable: ${p.repeatable !== false ? 'Yes' : 'No'}`);
    if (p.rowsFromColumn) bits.push(`Rows generated from column: ${p.rowsFromColumn}`);
    if (p.showRowNumbers) bits.push('Row numbers shown');
    if (p.lockedRows) bits.push('Rows locked');
  } else if (type === 'calculated' && p.formula) {
    bits.push(`Formula: ${p.formula}`);
  } else if (['select', 'radio'].includes(type) && Array.isArray(p.options) && p.options.length) {
    bits.push(`Options: ${p.options.join(' | ')}`);
  }
  if (p.required) bits.push('Required');
  if (p.defaultValue !== undefined && p.defaultValue !== null && p.defaultValue !== '') {
    bits.push(`Default: ${plainText(p.defaultValue)}`);
  }
  if (p.width !== undefined && type !== 'columns' && type !== 'table') bits.push(`Width: ${p.width}%`);
  if (['image', 'imageCaption', 'productLabel'].includes(type)) {
    bits.push(p.src ? 'Static image' : p.binding ? `Dynamic image binding: ${p.binding}` : 'No image source');
  }
  if (type === 'imageGallery') bits.push(`Gallery columns: ${p.columns ?? 2}`);
  if (['attachment', 'pdfAttachment'].includes(type)) {
    bits.push(p.binding ? `Source: ${p.binding}` : 'Source: batch attachments');
    if (p.stageFilter) bits.push(`Stage filter: ${p.stageFilter}`);
  }
  if (['qrCode', 'barcode'].includes(type)) bits.push(p.value ? `Value: ${plainText(p.value)}` : '');
  if (type === 'digitalSignature') bits.push('Electronic signature with statement/method');
  return bits.filter(Boolean).join('; ');
}

function resolveRoles(section: Record<string, any>): SignRoleDef[] {
  const roles = normalizeSignRoles(section as any);
  return roles.length ? roles : normalizeSignRoles({});
}

function roleLabel(roles: SignRoleDef[], roleId: string | undefined): string {
  if (!roleId) return '';
  const role = roles.find((r) => r.id === roleId);
  const label = role?.label ?? defaultSignRoleLabel(roleId);
  const assignee = role?.userId ? ` [assigned user: ${role.userId}]` : '';
  return `${label} (${roleId})${assignee}`;
}

interface SopDescriptor {
  field: string;
  index: number;
  selection: string;
}

function sopSelectionText(value: string | null | undefined): string {
  const s = String(value ?? '').trim();
  if (!s) return 'Auto — match section / line context';
  return shortText(s, 400);
}

function collectSopDescriptors(
  props: Record<string, any> | Record<string, any>,
  fields: string[],
  items?: { texts: string[]; selections: SopSelectionInput },
): SopDescriptor[] {
  const out: SopDescriptor[] = [];
  if (items) {
    let offset = 0;
    items.texts.forEach((text) => {
      const count = countSopOccurrences(text);
      const isList = Array.isArray(items.selections);
      for (let i = 0; i < count; i += 1) {
        const idx = offset + i;
        const sel = isList ? (items.selections as Array<string | null | undefined>)[idx] : (items.selections as string | undefined);
        out.push({ field: 'items', index: idx + 1, selection: sopSelectionText(sel) });
      }
      offset += count;
    });
    return out;
  }
  for (const field of fields) {
    const count = countSopOccurrences(props?.[field]);
    if (count <= 0) continue;
    const raw = fieldSopSelections(props, field);
    const isList = Array.isArray(raw);
    for (let i = 0; i < count; i += 1) {
      const sel = isList ? (raw as Array<string | null | undefined>)[i] : (raw as string | undefined);
      out.push({ field, index: i + 1, selection: sopSelectionText(sel) });
    }
  }
  return out;
}

function sopSummary(descriptors: SopDescriptor[]): string {
  return descriptors.map((d) => `#${d.index} ${d.selection}`).join('; ');
}

function formulaTokens(formula: unknown): string[] {
  const raw = String(formula ?? '');
  if (!raw) return [];
  const tokens = new Set<string>();
  const re = /\{([^{}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw))) {
    const token = match[1].trim();
    if (token) tokens.add(token);
  }
  return Array.from(tokens);
}

interface ComponentRow {
  seq: number;
  ref: string;
  sectionNo: number;
  sectionRef: string;
  sectionTitle: string;
  sectionKey: string;
  inSectionSeq: number;
  parentRef: string;
  parentLabel: string;
  position: string;
  depth: number;
  type: string;
  typeLabel: string;
  kind: 'Component' | 'Table Column';
  label: string;
  binding: string;
  bindingPath: string;
  dataSource: string;
  tableSource: string;
  tableId: string;
  columnKey: string;
  signatureRole: string;
  sopLinks: string;
  formula: string;
  formulaRefs: string[];
  condition: string;
  details: string;
  linkedSummary: string[];
}

interface LinkRow {
  fromRef: string;
  fromLabel: string;
  section: string;
  relationship: string;
  targetRef: string;
  target: string;
  targetLabel: string;
  details: string;
  order: number;
}

interface SectionSummary {
  sectionNo: number;
  ref: string;
  title: string;
  key: string;
  hidden: boolean;
  signatureRoles: string;
  condition: string;
  instructions: string;
  sopLinks: string;
  componentCount: number;
  tableColumnCount: number;
}

function cell(value: unknown, style = S_BODY): XlsxRowCell {
  if (value === null || value === undefined || value === '') return { v: '', s: style };
  if (typeof value === 'number' && Number.isFinite(value)) return { v: value, s: style };
  return { v: String(value), s: style };
}

export interface ComponentSheetTemplateMeta {
  name: string;
  docId?: string;
  issueNo?: string;
  revisionNo?: number;
  effectiveDate?: string | Date | null;
  status?: string;
  description?: string;
  version?: number;
}

function formatMetaDate(value: unknown): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function safeSheetFilename(name: string): string {
  const cleaned = String(name || 'BMR Template')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return `${cleaned || 'BMR Template'} - Component Sheet.xlsx`;
}

export function buildBmrComponentWorkbook(template: ComponentSheetTemplateMeta, documentInput: DocumentLike): Buffer {
  const doc = documentInput ?? {};
  const sections = Array.isArray(doc.sections) ? doc.sections : [];
  const rows: ComponentRow[] = [];
  const links: LinkRow[] = [];
  const summaries: SectionSummary[] = [];

  let globalSeq = 0;
  let linkSeq = 0;
  const addLink = (link: Omit<LinkRow, 'order'>) => {
    linkSeq += 1;
    links.push({ ...link, order: linkSeq });
  };

  const addSummaryLink = (row: ComponentRow, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!row.linkedSummary.includes(trimmed)) row.linkedSummary.push(trimmed);
  };

  sections.forEach((section, si) => {
    const sectionNo = si + 1;
    const sectionRef = `S-${pad(sectionNo)}`;
    const sectionTitle = String(section.title ?? `Section ${sectionNo}`);
    const sectionKey = String(section.key ?? '');
    const roles = resolveRoles(section);
    const sigBindings = resolveSectionSignatureBindings(section.elements ?? [], roles);
    const elements = Array.isArray(section.elements) ? section.elements : [];

    // Section-level metadata links
    const secCondition = conditionText(section.condition);
    if (secCondition) {
      addLink({
        fromRef: sectionRef,
        fromLabel: sectionTitle,
        section: `${sectionNo}. ${sectionTitle}`,
        relationship: 'Section visibility condition',
        targetRef: '',
        target: String(section.condition?.field ?? ''),
        targetLabel: bindingLabel(String(section.condition?.field ?? '')),
        details: `Section is shown only when ${secCondition}`,
      });
    }
    for (const role of roles) {
      addLink({
        fromRef: sectionRef,
        fromLabel: sectionTitle,
        section: `${sectionNo}. ${sectionTitle}`,
        relationship: 'Section sign-off role',
        targetRef: '',
        target: role.id,
        targetLabel: role.label,
        details: role.userId ? `Assigned user: ${role.userId}` : 'No specific user assigned (any authorised user with the role)',
      });
    }
    const secSop = collectSopDescriptors(
      { sopSelections: section.sopSelections, sopSelection: section.sopSelection } as Record<string, any>,
      [],
      {
        texts: [String(section.instructions ?? '')],
        selections: Array.isArray(section.sopSelections)
          ? section.sopSelections
          : ((section.sopSelection as string | undefined) ?? ''),
      },
    );
    secSop.forEach((s) => {
      addLink({
        fromRef: sectionRef,
        fromLabel: sectionTitle,
        section: `${sectionNo}. ${sectionTitle}`,
        relationship: 'Section instruction SOP source',
        targetRef: '',
        target: s.selection,
        targetLabel: s.selection.startsWith('Auto') ? 'Auto-resolved at batch time' : 'Selected SOP source',
        details: `Section instructions {data_sop} occurrence #${s.index}`,
      });
    });
    // fieldSopSelections fallback for section instructions uses props sopSelection; above handles both explicitly.

    const sectionMeta = { componentCount: 0, tableColumnCount: 0 };
    const pendingRowsFromColumn: Array<{ ref: string; label: string; value: string }> = [];
    let inSectionSeq = 0;

    const addRow = (
      el: Record<string, any>,
      info: {
        parentRef: string;
        parentLabel: string;
        position: string;
        depth: number;
        kind: 'Component' | 'Table Column';
        isTableColumn?: boolean;
        columnData?: Record<string, any>;
        parentTableId?: string;
      },
    ): ComponentRow => {
      const type = info.isTableColumn ? 'table-column' : String(el.type ?? '');
      const p = el.props ?? {};
      globalSeq += 1;
      inSectionSeq += 1;
      const ref = `C-${pad(globalSeq, 3)}`;
      const isCol = Boolean(info.isTableColumn);
      const col = info.columnData ?? {};
      const typeLabel = isCol ? 'Table column' : (TYPE_LABELS[type] ?? type);

      let label = '';
      let binding = '';
      let bindingPath = '';
      let dataSource = '';
      let tableSource = '';
      let tableId = '';
      let columnKey = '';
      let signatureRole = '';
      let formula = '';
      let condition = '';
      let details = '';
      let sopDescriptors: SopDescriptor[] = [];

      if (isCol) {
        const parentRow = info.parentRef ? rows.find((r) => r.ref === info.parentRef) : undefined;
        const parentSource = String(parentRow?.tableSource ?? parentRow?.dataSource ?? 'manual');
        const parentTableId = String(info.parentTableId ?? parentRow?.tableId ?? '');
        label = plainText(col.label) || String(col.key ?? '') || 'Column';
        binding = String(col.binding ?? '');
        bindingPath = binding ? `${parentSource && parentSource !== 'manual' ? parentSource : 'row'}[].${binding}` : '';
        dataSource = parentSource || 'manual';
        tableSource = parentSource;
        tableId = parentTableId;
        columnKey = String(col.key ?? '');
        const roleId =
          sigBindings.columnRoles[parentTableId]?.[String(col.id ?? '')] ??
          sigBindings.columnRoles[parentTableId]?.[String(col.key ?? '')] ??
          (col.signatureRole ? String(col.signatureRole).toUpperCase() : '');
        signatureRole = roleLabel(roles, roleId);
        formula = String(col.formula ?? '');
        const parts: string[] = [];
        parts.push(`Column key: ${columnKey || '—'}`);
        parts.push(`Column type: ${String(col.type ?? 'text')}`);
        parts.push(`Width: ${col.width ?? '—'}%`);
        if (col.required === true) parts.push('Required');
        if (col.defaultValue !== undefined && col.defaultValue !== null && col.defaultValue !== '') {
          parts.push(`Default: ${plainText(col.defaultValue)}`);
        }
        if (Array.isArray(col.options) && col.options.length) parts.push(`Options: ${col.options.join(' | ')}`);
        if (formula) parts.push(`Formula: ${formula}`);
        details = parts.join('; ');
      } else {
        label = elementLabel(el);
        binding = String(p.binding ?? '');
        bindingPath = binding;
        dataSource = type === 'table' ? String(p.dataSource ?? 'manual') : binding;
        tableSource = type === 'table' ? String(p.dataSource ?? 'manual') : '';
        tableId = type === 'table' ? String(el.id ?? '') : '';
        signatureRole =
          SIGNATURE_TYPES.has(type) || type === 'designation' || type === 'approvalDate'
            ? roleLabel(roles, sigBindings.elementRoles[String(el.id ?? '')] ?? p.signatureRole)
            : '';
        formula = String(p.formula ?? '');
        condition = conditionText(p.visibleWhen);
        details = elementDetails(el);
        if (type === 'bulletList' || type === 'numberedList') {
          const texts = Array.isArray(p.items) ? p.items.map((i: unknown) => String(i ?? '')) : [];
          sopDescriptors = collectSopDescriptors(p, [], {
            texts,
            selections: fieldSopSelections(p, 'items'),
          });
        } else {
          sopDescriptors = collectSopDescriptors(p, ['text', 'label', 'title']);
        }
      }

      const row: ComponentRow = {
        seq: globalSeq,
        ref,
        sectionNo,
        sectionRef,
        sectionTitle,
        sectionKey,
        inSectionSeq,
        parentRef: info.parentRef,
        parentLabel: info.parentLabel,
        position: info.position,
        depth: info.depth,
        type,
        typeLabel,
        kind: info.kind,
        label,
        binding,
        bindingPath,
        dataSource,
        tableSource,
        tableId,
        columnKey,
        signatureRole,
        sopLinks: sopSummary(sopDescriptors),
        formula,
        formulaRefs: formulaTokens(formula),
        condition,
        details,
        linkedSummary: [],
      };
      rows.push(row);
      if (info.kind === 'Table Column') sectionMeta.tableColumnCount += 1;
      else sectionMeta.componentCount += 1;

      // Parent / table relationship
      if (info.parentRef) {
        const relation = isCol ? 'Table column of' : 'Nested inside component';
        addLink({
          fromRef: ref,
          fromLabel: label || typeLabel,
          section: `${sectionNo}. ${sectionTitle}`,
          relationship: relation,
          targetRef: info.parentRef,
          target: info.parentRef,
          targetLabel: info.parentLabel,
          details: `${typeLabel}${info.position ? ` in ${info.position}` : ''}`,
        });
        addSummaryLink(row, `${relation}: ${info.parentRef}${info.parentLabel ? ` (${info.parentLabel})` : ''}`);
      }

      // Data binding links
      if (isCol && bindingPath) {
        addLink({
          fromRef: ref,
          fromLabel: row.label,
          section: `${sectionNo}. ${sectionTitle}`,
          relationship: 'Column row-field binding',
          targetRef: '',
          target: bindingPath,
          targetLabel: 'Field of table row',
          details: `Reads row property "${col.binding || col.key}" from source ${tableSource || 'manual'}`,
        });
      } else if (type === 'table') {
        const source = String(dataSource || 'manual');
        addLink({
          fromRef: ref,
          fromLabel: row.label || typeLabel,
          section: `${sectionNo}. ${sectionTitle}`,
          relationship: 'Table row source',
          targetRef: '',
          target: source,
          targetLabel: source === 'manual' ? 'Manual entry' : bindingLabel(source) || 'Data source',
          details:
            source === 'manual'
              ? 'Rows are entered manually during batch execution'
              : `Rows populated from ${source}${bindingLabel(source) ? ` — ${bindingLabel(source)}` : ''}`,
        });
      } else if (binding) {
        addLink({
          fromRef: ref,
          fromLabel: row.label || typeLabel,
          section: `${sectionNo}. ${sectionTitle}`,
          relationship: 'Data binding',
          targetRef: '',
          target: binding,
          targetLabel: bindingLabel(binding),
          details: `Value resolved from ${binding}${bindingLabel(binding) ? ` — ${bindingLabel(binding)}` : ''}`,
        });
      }
      if (type === 'table' && p.rowsFromColumn) {
        pendingRowsFromColumn.push({
          ref,
          label: row.label || typeLabel,
          value: String(p.rowsFromColumn),
        });
      }

      // Visibility condition
      if (condition) {
        addLink({
          fromRef: ref,
          fromLabel: row.label || typeLabel,
          section: `${sectionNo}. ${sectionTitle}`,
          relationship: 'Visibility condition',
          targetRef: '',
          target: String(p.visibleWhen?.field ?? ''),
          targetLabel: bindingLabel(String(p.visibleWhen?.field ?? '')),
          details: `Component is shown only when ${condition}`,
        });
      }

      // Signature role
      if (signatureRole) {
        const roleId = info.isTableColumn
          ? sigBindings.columnRoles[String(info.parentTableId ?? '')]?.[String(col.id ?? '')] ??
            sigBindings.columnRoles[String(info.parentTableId ?? '')]?.[String(col.key ?? '')] ??
            String(col.signatureRole ?? '').toUpperCase()
          : sigBindings.elementRoles[String(el.id ?? '')] ?? String(p.signatureRole ?? '');
        addLink({
          fromRef: ref,
          fromLabel: row.label || typeLabel,
          section: `${sectionNo}. ${sectionTitle}`,
          relationship: 'Sign-off role',
          targetRef: '',
          target: roleId,
          targetLabel: signatureRole,
          details: `Signature captured under section role ${roleId || '—'}`,
        });
      }

      // SOP placeholders
      sopDescriptors.forEach((s) => {
        addLink({
          fromRef: ref,
          fromLabel: row.label || typeLabel,
          section: `${sectionNo}. ${sectionTitle}`,
          relationship: 'SOP placeholder source',
          targetRef: '',
          target: s.selection,
          targetLabel: s.selection.startsWith('Auto') ? 'Auto-resolved at batch time' : 'Selected SOP source',
          details: `${s.field} {data_sop} occurrence #${s.index}`,
        });
      });

      return row;
    };

    const walk = (
      els: unknown,
      parentRef: string,
      parentLabel: string,
      depth: number,
      position: string,
    ) => {
      if (!Array.isArray(els)) return;
      for (const raw of els) {
        if (!raw || typeof raw !== 'object') continue;
        const el = raw as Record<string, any>;
        const type = String(el.type ?? '');
        const row = addRow(el, {
          parentRef,
          parentLabel,
          position,
          depth,
          kind: 'Component',
        });
        const currentLabel = row.label || row.typeLabel;
        if (type === 'columns' && Array.isArray(el.columns)) {
          el.columns.forEach((column: Record<string, any>, ci: number) => {
            walk(column?.elements, row.ref, currentLabel, depth + 1, `Column ${ci + 1}`);
          });
        } else if (type === 'container' && Array.isArray(el.elements)) {
          walk(el.elements, row.ref, currentLabel, depth + 1, 'Container body');
        } else if (type === 'table' && Array.isArray(el.props?.columns)) {
          el.props.columns.forEach((col: Record<string, any>, ci: number) => {
            addRow(el, {
              parentRef: row.ref,
              parentLabel: currentLabel,
              position: `Column ${ci + 1}`,
              depth: depth + 1,
              kind: 'Table Column',
              isTableColumn: true,
              columnData: col,
              parentTableId: String(el.id ?? ''),
            });
          });
        }
      }
    };

    walk(elements, '', '', 0, '');

    for (const pending of pendingRowsFromColumn) {
      const match = rows.find(
        (r) => r.kind === 'Table Column' && r.parentRef === pending.ref && (r.columnKey === pending.value || r.label === pending.value),
      );
      addLink({
        fromRef: pending.ref,
        fromLabel: pending.label,
        section: `${sectionNo}. ${sectionTitle}`,
        relationship: 'Rows generated from column',
        targetRef: match?.ref ?? '',
        target: match?.ref ?? pending.value,
        targetLabel: match ? match.label : pending.value,
        details: 'One row is generated for each option/default value of this column',
      });
      if (match) {
        const tableRow = rows.find((r) => r.ref === pending.ref);
        if (tableRow) addSummaryLink(tableRow, `Rows generated from column: ${match.ref} (${match.label})`);
      }
    }

    summaries.push({
      sectionNo,
      ref: sectionRef,
      title: sectionTitle,
      key: sectionKey,
      hidden: section.hidden === true,
      signatureRoles: roles.map((r) => `${r.label} (${r.id})${r.userId ? ' *' : ''}`).join('; '),
      condition: secCondition,
      instructions: shortText(plainText(section.instructions), 1500),
      sopLinks: sopSummary(secSop),
      componentCount: sectionMeta.componentCount,
      tableColumnCount: sectionMeta.tableColumnCount,
    });
  });

  // -------------------------------------------------------------------------
  // Cross-component links: shared bindings, formula references, table links
  // -------------------------------------------------------------------------
  const byBinding = new Map<string, ComponentRow[]>();
  for (const row of rows) {
    if (!row.bindingPath) continue;
    const key = row.bindingPath;
    const list = byBinding.get(key) ?? [];
    list.push(row);
    byBinding.set(key, list);
  }
  for (const [path, list] of byBinding) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i];
        const b = list[j];
        addLink({
          fromRef: a.ref,
          fromLabel: a.label || a.typeLabel,
          section: `${a.sectionNo}. ${a.sectionTitle}`,
          relationship: 'Shares data binding with',
          targetRef: b.ref,
          target: b.ref,
          targetLabel: `${b.label || b.typeLabel} (${b.typeLabel})`,
          details: `Both components resolve the same data path: ${path}`,
        });
        addSummaryLink(a, `Same binding: ${b.ref} (${b.label || b.typeLabel})`);
        addSummaryLink(b, `Same binding: ${a.ref} (${a.label || a.typeLabel})`);
      }
    }
  }

  for (const row of rows) {
    if (row.formulaRefs.length === 0) continue;
    for (const token of row.formulaRefs) {
      const matches = byBinding.get(token) ?? [];
      const sameTableMatches =
        row.kind === 'Table Column'
          ? rows.filter((r) => r.kind === 'Table Column' && r.parentRef === row.parentRef && (r.columnKey === token || r.binding === token))
          : [];
      const targets = [...sameTableMatches, ...matches].filter((r) => r.ref !== row.ref);
      const unique = new Map<string, ComponentRow>();
      for (const t of targets) unique.set(t.ref, t);
      if (unique.size === 0) {
        addLink({
          fromRef: row.ref,
          fromLabel: row.label || row.typeLabel,
          section: `${row.sectionNo}. ${row.sectionTitle}`,
          relationship: 'Formula reference',
          targetRef: '',
          target: token,
          targetLabel: bindingLabel(token),
          details: `Formula: ${row.formula}`,
        });
      } else {
        for (const t of unique.values()) {
          addLink({
            fromRef: row.ref,
            fromLabel: row.label || row.typeLabel,
            section: `${row.sectionNo}. ${row.sectionTitle}`,
            relationship: 'Formula reference',
            targetRef: t.ref,
            target: t.ref,
            targetLabel: `${t.label || t.typeLabel} (${t.typeLabel})`,
            details: `Formula token {${token}} — ${row.formula}`,
          });
          addSummaryLink(row, `Formula {${token}} → ${t.ref} (${t.label || t.typeLabel})`);
        }
      }
    }
  }

  // Section summary SOP summary link already added.

  // -------------------------------------------------------------------------
  // Workbook sheets
  // -------------------------------------------------------------------------
  const metaRows: XlsxRowCell[][] = [
    [cell('BMR Template Component Sheet', S_TITLE), { v: '', s: S_TITLE }, { v: '', s: S_TITLE }, { v: '', s: S_TITLE }],
    [cell('Template', S_LABEL), cell(template.name), cell('Document ID', S_LABEL), cell(template.docId || '—')],
    [cell('Status', S_LABEL), cell(template.status || '—'), cell('Issue No.', S_LABEL), cell(template.issueNo || '—')],
    [cell('Revision No.', S_LABEL), cell(template.revisionNo ?? '—'), cell('Effective Date', S_LABEL), cell(formatMetaDate(template.effectiveDate) || '—')],
    [cell('Version', S_LABEL), cell(template.version ?? '—'), cell('Generated', S_LABEL), cell(formatMetaDate(new Date()))],
    [cell('Description', S_LABEL), cell(template.description || '—'), cell('Sections', S_LABEL), cell(summaries.length)],
    [
      cell('Total Components', S_LABEL),
      cell(rows.filter((r) => r.kind === 'Component').length),
      cell('Table Columns', S_LABEL),
      cell(rows.filter((r) => r.kind === 'Table Column').length),
    ],
    [
      cell('Total Rows', S_LABEL),
      cell(rows.length),
      cell('Total Links', S_LABEL),
      cell(links.length),
    ],
  ];

  const overviewRows: XlsxRowCell[][] = [...metaRows];
  overviewRows.push([]);
  overviewRows.push([
    cell('Section Summary', S_BAND),
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
    { v: '', s: S_BAND },
  ]);
  overviewRows.push(
    [
      'Section No.',
      'Section Ref',
      'Section Title',
      'Section Key',
      'Hidden',
      'Components',
      'Table Columns',
      'Sign-off Roles',
      'Condition',
      'Section Instructions SOP Sources',
      'Section Instructions',
    ].map((h) => cell(h, S_HEADER)),
  );
  summaries.forEach((s) => {
    overviewRows.push([
      cell(s.sectionNo),
      cell(s.ref),
      cell(s.title),
      cell(s.key),
      cell(s.hidden ? 'YES' : 'No'),
      cell(s.componentCount),
      cell(s.tableColumnCount),
      cell(s.signatureRoles),
      cell(s.condition),
      cell(s.sopLinks),
      cell(s.instructions),
    ]);
  });
  overviewRows.push([]);
  const legendRow = overviewRows.length + 1;
  overviewRows.push([cell('Legend', S_BAND), { v: '', s: S_BAND }, { v: '', s: S_BAND }]);
  overviewRows.push([cell('Component Ref', S_LABEL), cell('C-001, C-002 … sequential component reference in template order')]);
  overviewRows.push([cell('Section Ref', S_LABEL), cell('S-01, S-02 … section reference in document order')]);
  overviewRows.push([cell('Data binding', S_LABEL), cell('Where a component reads its value from batch/product/template/process data')]);
  overviewRows.push([cell('SOP source', S_LABEL), cell('Selected SOP for each {data_sop} placeholder, or Auto (resolved at batch time by context)')]);
  overviewRows.push([cell('Links sheet', S_LABEL), cell('Every component-to-component and component-to-data relationship')]);

  const componentHeader = [
    'Component No.',
    'Component Ref',
    'Section No.',
    'Section Title',
    'Section Key',
    'Section Ref',
    'Within Section #',
    'Level',
    'Parent Ref',
    'Parent Component',
    'Position',
    'Component Type',
    'Component Kind',
    'Label / Text / Title',
    'Data Binding',
    'Data Source',
    'Signature Role',
    'SOP Links',
    'Formula',
    'Formula References',
    'Condition',
    'Details',
    'Linked Components',
  ];
  const componentRows: XlsxRowCell[][] = [componentHeader.map((h) => cell(h, S_HEADER))];
  let lastSectionNo = 0;
  for (const row of rows) {
    if (row.sectionNo !== lastSectionNo) {
      lastSectionNo = row.sectionNo;
      componentRows.push([
        {
          v: `Section ${row.sectionNo}: ${row.sectionTitle}${row.sectionKey ? ` [${row.sectionKey}]` : ''}`,
          s: S_BAND,
        },
        ...Array.from({ length: componentHeader.length - 1 }, () => ({ v: '', s: S_BAND })),
      ]);
    }
    componentRows.push([
      cell(row.seq),
      cell(row.ref),
      cell(row.sectionNo),
      cell(row.sectionTitle),
      cell(row.sectionKey),
      cell(row.sectionRef),
      cell(row.inSectionSeq),
      cell(row.depth + 1),
      cell(row.parentRef),
      cell(row.parentLabel),
      cell(row.position),
      cell(row.typeLabel),
      cell(row.kind),
      cell(row.label),
      cell(row.binding),
      cell(row.dataSource),
      cell(row.signatureRole),
      cell(row.sopLinks),
      cell(row.formula),
      cell(row.formulaRefs.length ? row.formulaRefs.map((t) => `{${t}}`).join(', ') : ''),
      cell(row.condition),
      cell(row.details),
      cell(row.linkedSummary.join('\n')),
    ]);
  }

  const linkHeader = [
    'Link No.',
    'From Ref',
    'From Component',
    'Section',
    'Relationship',
    'Target Ref / Component',
    'Target Data Path / Role / SOP',
    'Target Label',
    'Details',
  ];
  const linkRows: XlsxRowCell[][] = [linkHeader.map((h) => cell(h, S_HEADER))];
  for (const link of links) {
    linkRows.push([
      cell(link.order),
      cell(link.fromRef),
      cell(link.fromLabel),
      cell(link.section),
      cell(link.relationship),
      cell(link.targetRef === link.target && link.targetRef ? link.targetRef : link.targetRef || '—'),
      cell(link.target),
      cell(link.targetLabel),
      cell(link.details),
    ]);
  }

  const sheets: XlsxSheet[] = [
    {
      name: 'Overview',
      columns: [20, 30, 22, 24, 22, 16, 16, 34, 28, 34, 50],
      rows: overviewRows,
      merges: ['A1:K1', `A${legendRow}:K${legendRow}`],
      rowHeights: [24],
    },
    {
      name: 'Components',
      columns: [9, 11, 8, 24, 18, 9, 10, 7, 10, 22, 12, 20, 13, 42, 26, 26, 24, 34, 28, 22, 26, 44, 42],
      rows: componentRows,
      rowHeights: [32],
      freezeRow: 1,
      autoFilter: `A1:W${Math.max(1, componentRows.length)}`,
    },
    {
      name: 'Links',
      columns: [8, 10, 30, 28, 26, 16, 34, 30, 50],
      rows: linkRows,
      rowHeights: [30],
      freezeRow: 1,
      autoFilter: `A1:I${Math.max(1, linkRows.length)}`,
    },
  ];

  return buildXlsx(sheets);
}
