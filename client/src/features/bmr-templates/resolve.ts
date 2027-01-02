/** Client-side preview resolvers — mirror server/src/services/bmrDocument.ts semantics. */

const pad2 = (n: number) => String(n).padStart(2, '0');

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
  if (format === 'date' || format === 'time' || format === 'datetime') return formatDateValue(value, format);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const label = obj.name ?? obj.label ?? obj.title ?? obj.result ?? obj.value;
    if (label !== undefined && label !== null && typeof label !== 'object') return String(label);
    return '';
  }
  return String(value);
}

export function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export function getPath(source: unknown, path: string): unknown {
  if (!path) return undefined;
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur: any = source;
  for (const part of parts) {
    if (cur === undefined || cur === null) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function evalCondition(rule: Record<string, any> | undefined | null, ctx: Record<string, any>): boolean {
  if (!rule?.field) return true;
  const actual = getPath(ctx, rule.field);
  const expected = String(rule.value ?? '');
  const a = isBlank(actual) ? '' : formatValue(actual);
  switch (rule.operator || 'equals') {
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

export function evaluateFormula(formula: string, scope: Record<string, any>): number | string {
  if (!formula) return '';
  let tokens = 0;
  let filled = 0;
  let expr = formula.replace(/\{([^{}]+)\}/g, (_m, key) => {
    tokens += 1;
    const raw = getPath(scope, String(key).trim());
    if (raw === undefined || raw === null || String(raw).trim() === '') return '0';
    const n = Number(raw);
    if (Number.isFinite(n)) {
      filled += 1;
      return String(n);
    }
    return '0';
  });
  if (tokens > 0 && filled === 0) return '';
  expr = expr
    .replace(/\bround\s*\(/g, 'Math.round(')
    .replace(/\bmin\s*\(/g, 'Math.min(')
    .replace(/\bmax\s*\(/g, 'Math.max(');
  if (!/^[0-9+\-*/().,\sMathroundinax]+$/.test(expr)) return '';
  try {
    // eslint-disable-next-line no-new-func
    const result = new Function(`"use strict"; return (${expr});`)();
    if (typeof result === 'number' && Number.isFinite(result)) return Math.round(result * 10000) / 10000;
    return '';
  } catch {
    return '';
  }
}

function sampleSig(name: string, designation: string, employeeId: string) {
  return {
    name,
    designation,
    employeeId,
    signedAt: '05/01/2026 10:30',
    method: 'PASSWORD',
    statement: 'I have reviewed the record and confirm the entries are correct.',
  };
}

export function buildSampleContext(templateName = 'Sample BMR Template'): Record<string, any> {
  const sig = sampleSig('A. Sharma', 'Production Chemist', 'EMP-102');
  const qc = sampleSig('P. Rao', 'QC Officer', 'EMP-118');
  const qa = sampleSig('S. Iyer', 'QA Approver', 'EMP-141');
  const stages: Record<string, any> = {
    rawMaterialQc: {
      checks: [
        { process: 'Hub checking', result: 'PASS', observation: 'Complies', checkedBy: sig, doneBy: sig },
        { process: 'Bevel checking', result: 'PASS', observation: 'Complies', checkedBy: qc, doneBy: sig },
        { process: 'Guide wire passing', result: 'PASS', observation: 'Complies', checkedBy: qc, doneBy: sig },
        { process: 'Visual inspection', result: 'PASS', observation: 'Dust, burrs and foreign particles absent', checkedBy: qc, doneBy: sig },
      ],
    },
    rawMaterialConsumption: {
      lines: [
        { rawMaterialName: 'Sample Raw Material A', supplierBatchNo: 'RM-2026-001', quantityWithdrawn: 12.5, uom: 'kg', doneBy: sig },
        { rawMaterialName: 'Sample Raw Material B', supplierBatchNo: 'RM-2026-002', quantityWithdrawn: 4.25, uom: 'kg', doneBy: sig },
      ],
    },
    manufacturing: {
      status: 'COMPLETED',
      process: 'The needles are made ready for sterilization.',
      steps: [
        { step: 'Issue of approved raw materials to production', observation: 'Completed', doneBy: sig },
        { step: 'Compounding and dipping as per batch instruction', observation: 'Completed', doneBy: sig },
      ],
    },
    inProcessQc: {
      checks: [
        { check: 'Dust free', result: 'PASS' },
        { check: 'Burr free', result: 'PASS' },
        { check: 'Foreign particle free', result: 'PASS' },
      ],
    },
    visualInspection: { result: 'PASS', observation: 'No visual defects observed', doneBy: qc },
    packing: { packedQuantity: 10000, doneBy: sig },
    sealing: { temperatureC: 200, sopRef: 'SOP/MF/011', doneBy: sig },
    sterilization: { cycleStatus: 'COMPLETED', temperatureC: 55, durationHours: 4, etoCartridgeGrams: 40, doneBy: sig },
    labelling: { doneBy: sig },
    sterilityTest: { result: 'PASS', doneBy: qc },
    betTest: { result: 'PASS', doneBy: qc },
    qaReview: { decision: 'APPROVED', approvedBy: qa, checkedBy: qa },
    finishedGoods: { quantity: 10000, storageCondition: 'Store at Room Temperature', doneBy: sig },
  };
  return {
    eto: {
      cartridgeId: 'sample-eto-cartridge',
      cartridgeBatchNo: 'ETO-SAMPLE-001',
      batchNo: 'ETO-SAMPLE-001',
      cartridgeNo: 'ETO-SAMPLE-001',
      manufacturer: 'Sample ETO Supplier',
      expiryDate: '04/01/2028',
      receivedDate: '05/01/2026',
      quantityGrams: 40,
      quantity: 40,
      usedAt: '06/01/2026 11:15',
      selected: true,
    },
    template: { name: templateName, docId: 'ST/BMR/SAMPLE-01', issueNo: '01', revisionNo: 1, effectiveDate: '05/01/2026' },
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
        { id: 'sample-1', originalName: 'inspection-photo.jpg', mimeType: 'image/jpeg', stageSlug: 'inspection', createdAt: '05/01/2026', url: '' },
        { id: 'sample-2', originalName: 'certificate-of-analysis.pdf', mimeType: 'application/pdf', stageSlug: 'qa', createdAt: '05/01/2026', url: '' },
      ],
    },
    approvals: { preparedBy: sig, checkedBy: qc, verifiedBy: qc, approvedBy: qa, authorizedSignatory: qa },
  };
}

export interface FieldDisplay {
  text: string;
  raw: unknown;
  hasValue: boolean;
  checked: boolean;
}

export function resolveField(el: Record<string, any>, ctx: Record<string, any>): FieldDisplay {
  const p = el.props ?? {};
  const type = String(el.type);
  const binding = typeof p.binding === 'string' ? p.binding.trim() : '';
  let raw: unknown;
  if (binding) {
    raw = getPath(ctx, binding);
    if (type === 'calculated' && isBlank(raw) && p.formula) raw = evaluateFormula(String(p.formula), ctx);
  } else if (type === 'calculated' && p.formula) {
    raw = evaluateFormula(String(p.formula), ctx);
  }
  if (isBlank(raw) && p.defaultValue !== undefined && p.defaultValue !== '') raw = p.defaultValue;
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
  const format = p.format || (type === 'date' ? 'date' : type === 'time' ? 'time' : type === 'datetime' ? 'datetime' : undefined);
  return { text: resolveEtoPlaceholders(formatValue(raw, format), ctx), raw, hasValue: !isBlank(raw), checked: false };
}

export interface SignatureDisplay {
  label: string;
  name: string;
  designation: string;
  employeeId: string;
  signedAt: string;
  method: string;
  statement: string;
  hasValue: boolean;
}

export function resolveSignature(el: Record<string, any>, ctx: Record<string, any>): SignatureDisplay {
  const p = el.props ?? {};
  const binding = typeof p.binding === 'string' ? p.binding.trim() : '';
  const value = binding ? getPath(ctx, binding) : undefined;
  const label = String(p.label ?? '').trim();
  if (!value || typeof value !== 'object') {
    return { label, name: '', designation: '', employeeId: '', signedAt: '', method: '', statement: '', hasValue: false };
  }
  const v = value as Record<string, any>;
  return {
    label,
    name: String(v.name ?? ''),
    designation: String(v.designation ?? ''),
    employeeId: String(v.employeeId ?? ''),
    signedAt: v.signedAt ? formatDateValue(v.signedAt, 'datetime') : '',
    method: String(v.method ?? ''),
    statement: String(v.statement ?? ''),
    hasValue: Boolean(v.name || v.signedAt),
  };
}

export interface ResolvedColumn {
  id: string;
  key: string;
  label: string;
  type: string;
  width: number;
  align: string;
  options: string[];
  isRowNumber?: boolean;
}

export interface ResolvedCell {
  text: string;
  checked: boolean;
  raw: unknown;
  bg?: string;
  color?: string;
}

export interface ResolvedRow {
  cells: ResolvedCell[];
  bg?: string;
  color?: string;
}

function matchRule(value: unknown, op: string, expected: string): boolean {
  const a = isBlank(value) ? '' : formatValue(value);
  switch (op) {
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

function cellText(value: unknown, type: string): { text: string; checked: boolean } {
  if (type === 'checkbox') {
    const checked = value === true || value === 'true' || value === 'Yes' || value === 'on' || value === 1 || value === '1';
    return { text: checked ? 'Yes' : '', checked };
  }
  if (type === 'signature') {
    if (value && typeof value === 'object') {
      const v = value as Record<string, any>;
      const date = v.signedAt ? formatDateValue(v.signedAt, 'date') : '';
      return { text: [v.name ?? '', date].filter(Boolean).join(' / '), checked: false };
    }
    return { text: formatValue(value), checked: false };
  }
  if (type === 'date' || type === 'time' || type === 'datetime') {
    return { text: formatValue(value, type), checked: false };
  }
  if (type === 'passfail') {
    if (value === true) return { text: 'PASS', checked: false };
    if (value === false) return { text: 'FAIL', checked: false };
  }
  return { text: formatValue(value), checked: false };
}

export interface ResolvedTable {
  columns: ResolvedColumn[];
  rows: ResolvedRow[];
  headerMerges: Array<{ col: number; colSpan: number }>;
  merges: Array<{ row: number; col: number; colSpan: number }>;
  fromAuto: boolean;
}

export function resolveTable(el: Record<string, any>, ctx: Record<string, any>): ResolvedTable {
  const p = el.props ?? {};
  const colsRaw: Array<Record<string, any>> = Array.isArray(p.columns) ? p.columns : [];
  const columns: ResolvedColumn[] = [];
  if (p.showRowNumbers) {
    columns.push({
      id: '__rownum',
      key: '__rownum',
      label: String(p.rowNumberLabel || '#'),
      type: 'rownum',
      width: Number(p.rowNumberWidth) || 5,
      align: 'center',
      options: [],
      isRowNumber: true,
    });
  }
  for (const c of colsRaw) {
    columns.push({
      id: String(c.id),
      key: String(c.key),
      label: resolveBmrText(c.label || c.key, ctx),
      type: String(c.type || 'text'),
      width: Number(c.width) || 10,
      align: c.align || 'left',
      options: Array.isArray(c.options) ? c.options : [],
    });
  }
  const total = columns.reduce((s, c) => s + c.width, 0) || 1;
  for (const c of columns) c.width = (c.width / total) * 100;
  const mergesRaw: Array<{ row: number; col: number; colSpan: number }> = Array.isArray(p.merges) ? p.merges : [];
  // Merges are authored against the user columns; shift when the automatic row-number column is present.
  const mergeOffset = p.showRowNumbers ? 1 : 0;
  const mergeShifted = mergesRaw.map((m) => {
    const col = Math.min(columns.length - 1, Math.max(0, (Number(m.col) || 0) + mergeOffset));
    return { row: m.row, col, colSpan: Math.max(1, Math.min(Number(m.colSpan) || 2, columns.length - col)) };
  });
  const headerMerges = mergeShifted
    .filter((m) => m.row === -1)
    .map((m) => ({ col: m.col, colSpan: m.colSpan }));
  const merges = mergeShifted.filter((m) => m.row >= 0);
  const colDefs = new Map<string, Record<string, any>>();
  for (const c of colsRaw) {
    colDefs.set(String(c.key), c);
    colDefs.set(String(c.id), c);
  }
  const rules: Array<Record<string, any>> = Array.isArray(p.conditionalFormats) ? p.conditionalFormats : [];

  const buildRow = (src: Record<string, any> | null, index: number): ResolvedRow => {
    const cells: ResolvedCell[] = [];
    for (const col of columns) {
      if (col.isRowNumber) {
        const number = index + 1 + (Number(p.rowNumberStart) || 0);
        const format = String(p.rowNumberFormat || 'plain');
        const text = format === 'paddedDot' ? `${String(number).padStart(2, '0')}.` : format === 'padded' ? String(number).padStart(2, '0') : String(number);
        cells.push({ text, checked: false, raw: number });
        continue;
      }
      const def = colDefs.get(col.key) ?? {};
      let value: unknown;
      if (src) {
        const bp = String(def.binding ?? '').trim();
        if (bp) value = getPath(src, bp);
        if (value === undefined) value = src[col.key];
        if (value === undefined && def.id !== col.key) value = src[String(def.id)];
        if (col.type === 'calculated' && def.formula) {
          value = evaluateFormula(String(def.formula), { ...ctx, ...src, row: src, index });
        }
      }
      if (value === undefined && def.defaultValue !== undefined && def.defaultValue !== null && def.defaultValue !== '') {
        value = def.defaultValue;
      }
      const display = cellText(value ?? '', col.type);
      const cell: ResolvedCell = { text: resolveBmrText(display.text, ctx), checked: display.checked, raw: value };
      for (const rule of rules) {
        if (rule.column !== '__row' && rule.column !== col.key) continue;
        if (matchRule(value, String(rule.operator), String(rule.value ?? ''))) {
          cell.bg = rule.bg;
          cell.color = rule.color;
        }
      }
      cells.push(cell);
    }
    const row: ResolvedRow = { cells };
    for (const rule of rules) {
      if (rule.column !== '__row') continue;
      if (cells.some((c) => matchRule(c.raw, String(rule.operator), String(rule.value ?? '')))) {
        row.bg = rule.bg;
        row.color = rule.color;
      }
    }
    return row;
  };

  const source = String(p.dataSource ?? 'manual').trim();
  let rows: ResolvedRow[] = [];
  let fromAuto = false;
  if (source && source !== 'manual') {
    const bound = getPath(ctx, source);
    if (Array.isArray(bound) && bound.length > 0) {
      fromAuto = true;
      rows = bound.map((item, i) => buildRow(item && typeof item === 'object' ? (item as Record<string, any>) : { value: item }, i));
    }
  }
  if (!fromAuto) {
    if (p.rowsFromColumn) {
      const colDef =
        colDefs.get(String(p.rowsFromColumn)) ??
        colsRaw.find((c) => String(c.label ?? '') === String(p.rowsFromColumn));
      if (colDef) {
        const values: string[] =
          Array.isArray(colDef.options) && colDef.options.length > 0
            ? colDef.options.map(String)
            : String(colDef.defaultValue ?? '')
                .split(/\r?\n/)
                .map((s: string) => s.trim())
                .filter(Boolean);
        if (values.length > 0) {
          rows = values.map((value, i) => buildRow({ [String(colDef.key ?? colDef.id)]: value }, i));
        }
      }
    }
    if (rows.length === 0) {
      rows = Array.from({ length: Math.max(0, Number(p.rows) || 0) }, (_, i) => buildRow(null, i));
    }
  }
  return { columns, rows, headerMerges, merges, fromAuto };
}

export function stripHtmlToText(html: string): string {
  return String(html ?? '')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------------------
// SOP placeholder resolution — mirrors server/src/services/bmrDocument.ts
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

function sopPickFirst(...values: unknown[]): string {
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
  return sopPickFirst(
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
      return sopPickFirst(process.betSop, stages.betTest?.sopRef);
    case 'sterility':
      return sopPickFirst(process.sterilitySop, stages.sterilityTest?.sopRef);
    case 'eto':
      return sopPickFirst(process.sterilizationParams?.sopRef, stages.sterilization?.sopRef);
    case 'sealing':
      return sealingSopFor(ctx, text, false);
    default:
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

/** Resolve ETO placeholders such as `{eto_batch_no}` or `{eto.manufacturer}`. */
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
 * Resolve `{data_sop}` and ETO placeholders in BMR template text using batch/process context.
 * `sopSelection` may be a single legacy value (applies to every occurrence) or an
 * array of per-occurrence selections. `occurrenceOffset` allows list renderers to
 * pass a continuation slice of selections for each item.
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

/**
 * Build a preview/render context from a batch detail payload for client-side
 * SOP placeholder resolution. Mirrors server buildDataContext fields used by
 * resolveBmrText.
 */
export function buildBatchDataContext(batch: Record<string, any> | null | undefined): Record<string, any> {
  const b = batch ?? {};
  const snap = (b.bmrTemplateSnapshot ?? {}) as Record<string, any>;
  const process = (b.processParamsSnapshot ?? {}) as Record<string, any>;
  return {
    sample: false,
    eto: buildEtoContext((b.bmrData as Record<string, any> | undefined)?.__etoBatch),
    template: {
      name: snap.templateName ?? '',
      docId: snap.docId ?? '',
      issueNo: snap.issueNo ?? '',
      revisionNo: snap.revisionNo ?? '',
      effectiveDate: snap.effectiveDate ?? '',
    },
    product: {
      name: b.productName ?? '',
      catalogueNo: b.catalogueNo ?? '',
      size: b.size ?? '',
    },
    batch: {
      batchNo: b.batchNo ?? '',
      productName: b.productName ?? '',
      catalogueNo: b.catalogueNo ?? '',
      size: b.size ?? '',
      batchSize: b.batchSize ?? '',
      manufacturingDate: b.manufacturingDate ?? '',
      sterilityDate: b.sterilityDate ?? '',
      expiryDate: b.expiryDate ?? '',
      status: b.status ?? '',
      currentRevision: b.currentRevision ?? '',
      createdAt: b.createdAt ?? '',
    },
    process: {
      ...process,
      sterilizationParams: { ...(process.sterilizationParams ?? {}) },
      sealingParams: { ...(process.sealingParams ?? {}) },
      sealingModes: Array.isArray(process.sealingModes) ? process.sealingModes : [],
    },
    stages: (b.stages ?? {}) as Record<string, any>,
    bmrData: (b.bmrData ?? {}) as Record<string, any>,
    approvals: {},
  };
}
