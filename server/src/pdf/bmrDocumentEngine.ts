/**
 * Schema-driven BMR PDF rendering engine.
 *
 * Renders the same JSON document schema the visual builder edits: A4
 * portrait/landscape, custom margins, repeating header/footer with dynamic
 * page numbers, headings, rich text, lists, data fields, dynamic tables
 * (repeated headers, merges, calculated columns, conditional formatting),
 * images, QR/barcodes, attachment lists, signature/approval blocks and
 * multi-column layouts. Content flows across pages automatically.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import bwipjs from 'bwip-js';
import {
  type DocumentLike,
  type ResolvedTableColumn,
  type ResolvedTableRow,
  buildDataContext,
  buildSampleContext,
  evalCondition,
  formatValue,
  getPath,
  isBlank,
  normalizeDocument,
  normalizeTableProps,
  parseRichText,
  resolveAttachments,
  resolveBmrText,
  resolveFieldDisplay,
  resolveSignature,
  resolveTable,
} from '../services/bmrDocument.js';
import {
  buildSignatureSequence,
  normalizeSignRoles,
  numberedSignatureLabel,
  type SignatureSequence,
} from '../services/bmrSignRoles.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOAD_ROOT = path.resolve(__dirname, '../../uploads');
export const BMR_ASSET_ROOT = path.join(UPLOAD_ROOT, 'bmr-assets');

export const ASSET_URL_PREFIX = '/api/v1/bmr-templates/assets/';

const MM = 72 / 25.4;
const PAGE_W = 210 * MM;
const PAGE_H = 297 * MM;

type Align = 'left' | 'center' | 'right';
type AnyEl = Record<string, any>;

// ---------------------------------------------------------------------------
// Text / colour / font helpers
// ---------------------------------------------------------------------------

function safeText(value: unknown): string {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '\u0095')
    .replace(/\u20B9/g, 'Rs.')
    .replace(/\u2192/g, '->')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u00A0/g, ' ')
    .replace(
      /[^\x09\x0A\x20-\x7E\xA0-\xFF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2020\u2021\u2030\u2039\u203A\u20AC\u2122\u0095]/g,
      '?',
    );
}

function color(value: unknown, fallback: string): string {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value.trim())) return value.trim();
  return fallback;
}

function num(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function alignOf(value: unknown, fallback: Align = 'left'): Align {
  return value === 'center' || value === 'right' || value === 'left' ? value : fallback;
}

function resolveFont(family: unknown, bold = false, italic = false): string {
  const fam = String(family ?? '').toLowerCase();
  let base: 'helvetica' | 'times' | 'courier' = 'helvetica';
  if (fam.includes('times') || fam.includes('georgia') || fam.includes('serif') && !fam.includes('sans')) base = 'times';
  else if (fam.includes('courier') || fam.includes('mono') || fam.includes('consolas')) base = 'courier';
  if (base === 'times') {
    if (bold && italic) return 'Times-BoldItalic';
    if (bold) return 'Times-Bold';
    if (italic) return 'Times-Italic';
    return 'Times-Roman';
  }
  if (base === 'courier') {
    if (bold && italic) return 'Courier-BoldOblique';
    if (bold) return 'Courier-Bold';
    if (italic) return 'Courier-Oblique';
    return 'Courier';
  }
  if (bold && italic) return 'Helvetica-BoldOblique';
  if (bold) return 'Helvetica-Bold';
  if (italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

type FontSpec = { font: string; size: number };

function textWidth(doc: PDFKit.PDFDocument, text: string, f: FontSpec): number {
  doc.font(f.font).fontSize(f.size);
  return doc.widthOfString(text);
}

/** Word-wrap into lines using measured widths. */
function wrapPlain(doc: PDFKit.PDFDocument, text: string, f: FontSpec, width: number): string[] {
  const out: string[] = [];
  doc.font(f.font).fontSize(f.size);
  const safeWidth = Math.max(8, width);
  for (const para of safeText(text).split('\n')) {
    if (para.trim() === '') {
      out.push('');
      continue;
    }
    const words = para.split(/ +/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (doc.widthOfString(candidate) <= safeWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        out.push(line);
        line = '';
      }
      if (doc.widthOfString(word) <= safeWidth) {
        line = word;
      } else {
        let chunk = '';
        for (const ch of word) {
          if (chunk && doc.widthOfString(chunk + ch) > safeWidth) {
            out.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      }
    }
    out.push(line);
  }
  return out.length > 0 ? out : [''];
}

function fmtTemplate(str: string, vars: Record<string, string | number>): string {
  return str.replace(/\{(\w+)\}/g, (_m, key) => String(vars[key] ?? ''));
}

// ---------------------------------------------------------------------------
// Public inputs
// ---------------------------------------------------------------------------

export interface RenderBmrDocOptions {
  document: unknown;
  template?: {
    name?: string;
    docId?: string;
    issueNo?: string;
    revisionNo?: number | string;
    effectiveDate?: string;
    version?: number | string;
  };
  batch?: Record<string, any> | null;
  product?: Record<string, any> | null;
  /** Manual BMR entry data keyed by element id. */
  data?: Record<string, any>;
  /** Batch attachments (id, originalName, mimeType, stageSlug, storedName, createdAt). */
  attachments?: Array<Record<string, any>>;
  /** Sample data for design-time previews (ignores batch/product). */
  sample?: boolean;
}

interface AttachmentFile {
  id: string;
  originalName: string;
  mimeType: string;
  stageSlug: string;
  storedName: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Text layout model (shared by measure + draw)
// ---------------------------------------------------------------------------

interface Seg {
  text: string;
  font: string;
  underline?: boolean;
  width: number;
}

interface TextLine {
  segments: Seg[];
  marker?: string;
  markerFont?: string;
  indent: number;
  lineHeight: number;
  align: Align;
}

interface TextLayout {
  lines: TextLine[];
  innerWidth: number;
  padding: number;
  borderWidth: number;
  bg?: string;
  borderColor?: string;
  align: Align;
  marginBottom: number;
  boxHeight: number;
  lineHeight: number;
}

const TEXT_TYPES = new Set([
  'heading',
  'subheading',
  'paragraph',
  'richText',
  'bulletList',
  'numberedList',
  'instructions',
  'notes',
]);

function textDefaults(type: string): {
  size: number;
  bold?: boolean;
  italic?: boolean;
  color: string;
  align: Align;
  bg?: string;
  borderColor?: string;
  borderWidth?: number;
  padding?: number;
  margin?: number;
} {
  switch (type) {
    case 'heading':
      return { size: 13.5, bold: true, color: '#0b4f6c', align: 'left', margin: 5 };
    case 'subheading':
      return { size: 11, bold: true, color: '#14212b', align: 'left', margin: 4 };
    case 'instructions':
      return {
        size: 8.5,
        italic: true,
        color: '#3f4c57',
        align: 'left',
        bg: '#f3f7fa',
        borderColor: '#d9e2ea',
        borderWidth: 0.6,
        padding: 5,
        margin: 5,
      };
    case 'notes':
      return {
        size: 8.5,
        italic: true,
        color: '#6b4e16',
        align: 'left',
        bg: '#fff8e6',
        borderColor: '#e8cf94',
        borderWidth: 0.6,
        padding: 5,
        margin: 5,
      };
    default:
      return { size: 9.5, color: '#14212b', align: 'left', margin: 4 };
  }
}

function baseSegs(text: string, f: FontSpec, underline: boolean): Seg[] {
  const lines = safeText(text).split('\n');
  void lines;
  return [{ text: safeText(text), font: f.font, underline, width: 0 }];
}

function wrapRich(
  doc: PDFKit.PDFDocument,
  runs: Array<{ text: string; font: string; underline?: boolean }>,
  width: number,
  size: number,
): Seg[][] {
  doc.fontSize(size);
  const lines: Seg[][] = [[]];
  let lineWidth = 0;
  const safeW = Math.max(8, width);
  const pushSeg = (line: Seg[], text: string, font: string, underline: boolean, w: number) => {
    const last = line[line.length - 1];
    if (last && last.font === font && Boolean(last.underline) === underline) {
      last.text += text;
      last.width += w;
    } else {
      line.push({ text, font, underline, width: w });
    }
  };
  for (const run of runs) {
    const words = safeText(run.text).split(/(\s+)/).filter((t) => t.length > 0);
    for (const token of words) {
      doc.font(run.font).fontSize(size);
      const isSpace = /^\s+$/.test(token);
      if (isSpace) {
        if (lineWidth === 0) continue;
        const w = doc.widthOfString(' ');
        if (lineWidth + w > safeW) {
          lines.push([]);
          lineWidth = 0;
          continue;
        }
        pushSeg(lines[lines.length - 1], ' ', run.font, Boolean(run.underline), w);
        lineWidth += w;
        continue;
      }
      const w = doc.widthOfString(token);
      if (lineWidth + w > safeW && lineWidth > 0) {
        lines.push([]);
        lineWidth = 0;
      }
      if (w > safeW) {
        let chunk = '';
        let chunkW = 0;
        for (const ch of token) {
          const cw = doc.widthOfString(ch);
          if (chunk && chunkW + cw > safeW) {
            pushSeg(lines[lines.length - 1], chunk, run.font, Boolean(run.underline), chunkW);
            lines.push([]);
            chunk = '';
            chunkW = 0;
          }
          chunk += ch;
          chunkW += cw;
        }
        if (chunk) {
          pushSeg(lines[lines.length - 1], chunk, run.font, Boolean(run.underline), chunkW);
          lineWidth = chunkW;
        }
      } else {
        pushSeg(lines[lines.length - 1], token, run.font, Boolean(run.underline), w);
        lineWidth += w;
      }
    }
  }
  return lines;
}

function layoutTextElement(
  doc: PDFKit.PDFDocument,
  el: AnyEl,
  width: number,
  ctx?: Record<string, any>,
  sectionHint?: string,
): TextLayout {
  const type = String(el.type);
  const props = el.props ?? {};
  const parseSop = (value: unknown) => resolveBmrText(value, ctx ?? {}, sectionHint, props.sopSelection);
  const def = textDefaults(type);
  const size = num(props.fontSize, def.size);
  const family = props.fontFamily;
  const bold = props.bold === true || (props.bold === undefined && def.bold === true);
  const italic = props.italic === true || (props.italic === undefined && def.italic === true);
  const underline = props.underline === true;
  const colorHex = color(props.color, def.color);
  const align = alignOf(props.align, def.align);
  const bgRaw = props.bg ?? def.bg;
  const bg = bgRaw ? color(bgRaw, '#ffffff') : undefined;
  const borderWidth = num(props.borderWidth, def.borderWidth ?? 0);
  const borderColor = color(props.borderColor, def.borderColor ?? '#d5dee5');
  const padding = num(props.padding, def.padding ?? (bg || borderWidth > 0 ? 4 : 0));
  const marginBottom = num(props.margin, def.margin ?? 4);
  const inset = padding + borderWidth;
  const innerWidth = Math.max(20, width - inset * 2);
  const font = resolveFont(family, bold, italic);
  const lineHeight = Math.round(size * 1.36 + 1.2);
  const lines: TextLine[] = [];

  const makeLine = (text: string, f: string, marker?: string, indent = 0, alignOverride?: Align): TextLine => {
    const segs: Seg[] = text
      ? [{ text, font: f, underline, width: textWidth(doc, text, { font: f, size }) }]
      : [];
    return {
      segments: segs,
      marker,
      markerFont: marker ? resolveFont(family, bold, false) : undefined,
      indent,
      lineHeight,
      align: alignOverride ?? align,
    };
  };

  if (type === 'richText') {
    const blocks = parseRichText(String(parseSop(props.text ?? '')));
    const runsFor = (runs: Array<{ text: string; bold?: boolean; italic?: boolean; underline?: boolean }>) =>
      runs.map((r) => ({
        text: r.text,
        font: resolveFont(family, r.bold || bold, r.italic || italic),
        underline: r.underline || underline,
      }));
    if (blocks.length === 0) lines.push(makeLine('', font));
    let number = 0;
    for (const block of blocks) {
      const blockAlign = block.align ?? align;
      if (block.list) {
        number = block.list === 'number' ? number + 1 : 0;
        const marker = block.list === 'number' ? `${number}.` : '\u0095';
        const markerFont = resolveFont(family, false, false);
        const markerW = Math.min(innerWidth * 0.3, textWidth(doc, `${marker} `, { font: markerFont, size }) + 2);
        const wrapped = wrapRich(doc, runsFor(block.runs), innerWidth - markerW, size);
        wrapped.forEach((segs, idx) => {
          lines.push({
            segments: segs,
            marker: idx === 0 ? marker : undefined,
            markerFont,
            indent: markerW,
            lineHeight,
            align: blockAlign,
          });
        });
      } else {
        const wrapped = wrapRich(doc, runsFor(block.runs), innerWidth, size);
        wrapped.forEach((segs) =>
          lines.push({ segments: segs, indent: 0, lineHeight, align: blockAlign }),
        );
      }
    }
  } else if (type === 'bulletList' || type === 'numberedList') {
    const rawItems: string[] = Array.isArray(props.items) && props.items.length > 0
      ? props.items.map((v: unknown) => parseSop(String(v ?? '')))
      : String(parseSop(props.text ?? ''))
          .split('\n')
          .map((s) => s.replace(/^\s*([-*\u0095]|\d+[.)])\s*/, '').trim())
          .filter(Boolean);
    const items = rawItems.filter((s) => s.trim() !== '');
    if (items.length === 0) lines.push(makeLine('', font));
    const markerFont = resolveFont(family, bold, false);
    items.forEach((item, idx) => {
      const marker = type === 'numberedList' ? `${idx + 1}.` : '\u0095';
      const markerW = Math.min(innerWidth * 0.3, textWidth(doc, `${marker} `, { font: markerFont, size }) + 2);
      const wrapped = wrapPlain(doc, item, { font, size }, innerWidth - markerW);
      wrapped.forEach((line, li) =>
        lines.push({
          segments: line ? [{ text: line, font, underline, width: textWidth(doc, line, { font, size }) }] : [],
          marker: li === 0 ? marker : undefined,
          markerFont,
          indent: markerW,
          lineHeight,
          align,
        }),
      );
    });
  } else {
    const text = safeText(parseSop(props.text ?? ''));
    const wrapped = wrapPlain(doc, text, { font, size }, innerWidth);
    for (const line of wrapped) {
      lines.push(makeLine(line, font));
    }
  }

  const boxHeight = lines.length * lineHeight + inset * 2;
  return {
    lines,
    innerWidth,
    padding,
    borderWidth,
    bg,
    borderColor,
    align,
    marginBottom,
    boxHeight,
    lineHeight,
  };
}

function measureTextElement(
  doc: PDFKit.PDFDocument,
  el: AnyEl,
  width: number,
  ctx?: Record<string, any>,
  sectionHint?: string,
): number {
  const layout = layoutTextElement(doc, el, width, ctx, sectionHint);
  return layout.boxHeight + layout.marginBottom;
}

// ---------------------------------------------------------------------------
// Element style helpers (fields, images, signatures)
// ---------------------------------------------------------------------------

interface BoxStyle {
  bg?: string;
  borderColor: string;
  borderWidth: number;
  padding: number;
  marginBottom: number;
}

function boxStyleOf(props: AnyEl, defaults: Partial<BoxStyle> = {}): BoxStyle {
  const bgRaw = props.bg ?? defaults.bg;
  const bg = bgRaw && /^#[0-9a-fA-F]{3,8}$/.test(String(bgRaw)) ? String(bgRaw) : undefined;
  return {
    bg,
    borderColor: color(props.borderColor, defaults.borderColor ?? '#b8c4cd'),
    borderWidth: num(props.borderWidth, defaults.borderWidth ?? 0),
    padding: num(props.padding, defaults.padding ?? 4),
    marginBottom: num(props.margin, defaults.marginBottom ?? 5),
  };
}

function fieldLabelFont(props: AnyEl): string {
  return resolveFont(props.fontFamily, props.bold === true, false);
}

function fieldValueFont(props: AnyEl, boldOverride?: boolean, italicOverride?: boolean): string {
  return resolveFont(
    props.fontFamily,
    boldOverride ?? props.bold === true,
    italicOverride ?? props.italic === true,
  );
}

const FIELD_DEFAULT_SIZES: Record<string, number> = {
  text: 9.5,
  textarea: 9.5,
  number: 9.5,
  decimal: 9.5,
  date: 9.5,
  time: 9.5,
  datetime: 9.5,
  select: 9.5,
  radio: 9.5,
  checkbox: 9.5,
  yesno: 9.5,
  passfail: 9.5,
  calculated: 9.5,
  productInfo: 9.5,
  batchInfo: 9.5,
};

const SIGNATURE_TYPES = new Set([
  'signature',
  'authorizedSignature',
  'preparedBy',
  'checkedBy',
  'verifiedBy',
  'approvedBy',
  'designation',
  'approvalDate',
  'digitalSignature',
]);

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

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

interface ResolvedMedia {
  buffer: Buffer | null;
  error?: string;
}

export class BmrDocumentRenderer {
  doc: PDFKit.PDFDocument;
  document: DocumentLike;
  template: NonNullable<RenderBmrDocOptions['template']>;
  data: Record<string, any>;
  ctx: Record<string, any>;
  attachments: AttachmentFile[];
  attachMap: Map<string, AttachmentFile>;
  media: Map<string, Buffer>;

  pageW = PAGE_W;
  pageH = PAGE_H;
  marginLeft = 14 * MM;
  marginRight = 14 * MM;
  marginTop = 27 * MM;
  marginBottom = 22 * MM;
  contentLeft = 14 * MM;
  contentWidth = (210 - 28) * MM;
  contentTop = 27 * MM;
  contentBottom = (297 - 22) * MM;
  y = 0;
  totalPages = 0;
  /** Section title/key/instructions used to disambiguate generic SOP placeholders. */
  currentSectionHint = '';
  /** Sequential signature occurrence numbers for the section currently rendering. */
  currentSignatureSequence: SignatureSequence = { elements: {}, columns: {}, count: 0 };

  private imageCache = new Map<string, Buffer | null>();

  constructor(
    doc: PDFKit.PDFDocument,
    opts: RenderBmrDocOptions,
    media: Map<string, Buffer>,
    attachments: AttachmentFile[],
    ctx: Record<string, any>,
  ) {
    this.doc = doc;
    this.document = normalizeDocument(opts.document, opts.template?.name ?? 'BMR Template');
    this.template = opts.template ?? {};
    this.data = opts.data && typeof opts.data === 'object' ? opts.data : {};
    this.attachments = attachments;
    this.attachMap = new Map(attachments.map((a) => [a.id, a]));
    this.media = media;
    this.ctx = ctx;
    this.configurePage();
  }

  private configurePage(): void {
    const page = (this.document.page ?? {}) as Record<string, any>;
    const landscape = page.orientation === 'landscape';
    this.pageW = landscape ? PAGE_H : PAGE_W;
    this.pageH = landscape ? PAGE_W : PAGE_H;
    const margins = page.margins ?? {};
    this.marginLeft = num(margins.left, 14) * MM;
    this.marginRight = num(margins.right, 14) * MM;
    this.marginTop = num(margins.top, 27) * MM;
    this.marginBottom = num(margins.bottom, 22) * MM;
    this.contentLeft = this.marginLeft;
    this.contentWidth = this.pageW - this.marginLeft - this.marginRight;
    this.contentTop = this.marginTop;
    const footer = (this.document.footer ?? {}) as Record<string, any>;
    const signoffHeight = footer.signoffEnabled === true ? num(footer.signoffHeight, 20) * MM : 0;
    // Reserve the fixed page-bottom sign-off band so body content never overlaps it.
    this.contentBottom = this.pageH - this.marginBottom - (signoffHeight > 0 ? signoffHeight + 1.5 * MM : 0);
  }

  // ---- page management -----------------------------------------------------

  newPage(): void {
    this.doc.addPage({ size: [this.pageW, this.pageH], margin: 0 });
    this.totalPages += 1;
    this.y = this.contentTop;
  }

  /** Remaining vertical space on the current page (pt). */
  spaceLeft(): number {
    return this.contentBottom - this.y;
  }

  ensureSpace(height: number): void {
    if (this.y + height > this.contentBottom && this.y > this.contentTop + 1) {
      this.newPage();
    }
  }

  // ---- images --------------------------------------------------------------

  loadImage(ref: unknown): Buffer | null {
    let src = '';
    if (typeof ref === 'string') src = ref.trim();
    else if (ref && typeof ref === 'object') {
      const obj = ref as Record<string, any>;
      src = String(obj.src ?? obj.url ?? '').trim();
      if (!src && obj.id) src = `/api/v1/attachments/${obj.id}/download`;
    }
    if (!src) return null;
    if (this.imageCache.has(src)) return this.imageCache.get(src) ?? null;
    let buf: Buffer | null = null;
    try {
      if (/^data:image\//i.test(src)) {
        const comma = src.indexOf(',');
        if (comma > 0) buf = Buffer.from(src.slice(comma + 1), 'base64');
      } else if (src.startsWith(ASSET_URL_PREFIX)) {
        const name = path.basename(src.slice(ASSET_URL_PREFIX.length));
        const file = path.join(BMR_ASSET_ROOT, name);
        if (fs.existsSync(file)) buf = fs.readFileSync(file);
      } else {
        const att = src.match(/\/api\/v1\/attachments\/([a-f0-9]{24})\/download/i);
        if (att) {
          const meta = this.attachMap.get(att[1]);
          if (meta?.storedName) {
            const file = path.join(UPLOAD_ROOT, path.basename(meta.storedName));
            if (fs.existsSync(file)) buf = fs.readFileSync(file);
          }
        } else if (/^https?:\/\//i.test(src)) {
          buf = null; // remote images are not fetched during PDF rendering
        }
      }
    } catch {
      buf = null;
    }
    this.imageCache.set(src, buf);
    return buf;
  }

  drawImageFit(buf: Buffer | null, x: number, y: number, w: number, h: number, label = 'Image'): void {
    const { doc } = this;
    if (buf) {
      try {
        doc.image(buf, x, y, { fit: [w, h], align: 'center', valign: 'center' });
        return;
      } catch {
        /* fall through to placeholder */
      }
    }
    doc.save();
    doc.lineWidth(0.6).strokeColor('#b8c4cd').fillColor('#f7f9fb');
    doc.rect(x, y, w, h).fillAndStroke();
    doc
      .font(resolveFont(undefined, false, true))
      .fontSize(Math.min(8, Math.max(6, h * 0.18)))
      .fillColor('#7b8790')
      .text(safeText(label), x + 3, y + h / 2 - 4, { width: w - 6, align: 'center', lineBreak: false });
    doc.restore();
  }

  // ---- text drawing --------------------------------------------------------

  drawSegments(
    segments: Seg[],
    x: number,
    y: number,
    width: number,
    align: Align,
    colorHex: string,
    lineHeight: number,
    size: number,
  ): void {
    const { doc } = this;
    for (const seg of segments) {
      if (!seg.text) continue;
      let dx = x;
      if (align === 'center') dx = x + (width - seg.width) / 2;
      else if (align === 'right') dx = x + width - seg.width;
      doc.font(seg.font).fontSize(size).fillColor(colorHex);
      doc.text(seg.text, dx, y + (lineHeight - size) / 2 - 0.6, { lineBreak: false });
      if (seg.underline) {
        doc
          .save()
          .lineWidth(0.5)
          .strokeColor(colorHex)
          .moveTo(dx, y + (lineHeight + size) / 2 + 0.4)
          .lineTo(dx + seg.width, y + (lineHeight + size) / 2 + 0.4)
          .stroke()
          .restore();
      }
    }
  }

  /** Draw a text layout box at (x, y) for the given lines; returns box bottom. */
  drawTextLines(
    layout: TextLayout,
    lines: TextLine[],
    x: number,
    y: number,
    width: number,
    colorHex: string,
    size: number,
    drawBox: boolean,
  ): number {
    const { doc } = this;
    const boxH = lines.length * layout.lineHeight + (layout.padding + layout.borderWidth) * 2;
    if (drawBox) {
      if (layout.bg) {
        doc.save().rect(x, y, width, boxH).fill(layout.bg).restore();
      }
      if (layout.borderWidth > 0) {
        doc.save().lineWidth(layout.borderWidth).strokeColor(layout.borderColor ?? '#d5dee5').rect(x, y, width, boxH).stroke().restore();
      }
    }
    const inset = layout.padding + layout.borderWidth;
    let cursor = y + inset;
    const innerX = x + inset;
    for (const line of lines) {
      const contentX = innerX + line.indent;
      const contentW = Math.max(10, layout.innerWidth - line.indent);
      if (line.marker && line.markerFont) {
        doc.font(line.markerFont).fontSize(size).fillColor(colorHex);
        doc.text(line.marker, innerX, cursor + (line.lineHeight - size) / 2 - 0.6, { lineBreak: false });
      }
      this.drawSegments(line.segments, contentX, cursor, contentW, line.align, colorHex, line.lineHeight, size);
      cursor += line.lineHeight;
    }
    return y + boxH;
  }

  /**
   * Draw a text-like element at (x, y) with page-break support. Returns the
   * new y cursor (after bottom margin) and the page number it ended on.
   */
  drawTextFlow(el: AnyEl, x: number, width: number, allowBreak: boolean): { y: number; broke: boolean } {
    const layout = layoutTextElement(this.doc, el, width, this.ctx, this.currentSectionHint);
    const props = el.props ?? {};
    const def = textDefaults(String(el.type));
    const size = num(props.fontSize, def.size);
    const colorHex = color(props.color, def.color);
    const inset = layout.padding + layout.borderWidth;
    const boxHeight = layout.boxHeight;
    const fromTop = this.y <= this.contentTop + 1;

    if (!allowBreak || this.y + boxHeight + layout.marginBottom <= this.contentBottom) {
      const bottom = this.drawTextLines(layout, layout.lines, x, this.y, width, colorHex, size, true);
      this.y = bottom + layout.marginBottom;
      return { y: this.y, broke: false };
    }

    // Fits on a fresh page? Move the whole block.
    if (boxHeight + layout.marginBottom <= this.contentBottom - this.contentTop) {
      this.newPage();
      const bottom = this.drawTextLines(layout, layout.lines, x, this.y, width, colorHex, size, true);
      this.y = bottom + layout.marginBottom;
      return { y: this.y, broke: true };
    }

    // Taller than a page: paginate lines, drawing the callout box per chunk.
    let idx = 0;
    let broke = !fromTop;
    if (!fromTop && this.y + layout.lineHeight * 2 + inset * 2 > this.contentBottom) {
      this.newPage();
      broke = true;
    }
    while (idx < layout.lines.length) {
      const avail = this.contentBottom - this.y;
      const usable = avail - inset * 2;
      let take = Math.max(1, Math.floor(usable / layout.lineHeight));
      take = Math.min(take, layout.lines.length - idx);
      const chunk = layout.lines.slice(idx, idx + take);
      const bottom = this.drawTextLines(layout, chunk, x, this.y, width, colorHex, size, true);
      this.y = bottom;
      idx += take;
      if (idx < layout.lines.length) {
        this.newPage();
        broke = true;
      }
    }
    this.y += layout.marginBottom;
    return { y: this.y, broke };
  }

  // ---- fields --------------------------------------------------------------

  /** Plan + draw one data field. Returns height. When draw=false only measures. */
  fieldElement(el: AnyEl, x: number, width: number, draw: boolean): number {
    const { doc } = this;
    const props = el.props ?? {};
    const type = String(el.type);
    const size = num(props.fontSize, FIELD_DEFAULT_SIZES[type] ?? 9.5);
    const colorHex = color(props.color, '#14212b');
    const align = alignOf(props.align, 'left');
    const style = boxStyleOf(props, { borderWidth: 0, padding: 0 });
    const display = resolveFieldDisplay(el, this.ctx, this.data);
    const font = fieldValueFont(props);
    const labelFont = fieldLabelFont(props);
    const labelSize = Math.max(6.5, Math.min(9.5, num(props.labelSize, size - 1.5)));
    const label = String(resolveBmrText(props.label ?? '', this.ctx, this.currentSectionHint, props.sopSelection)).trim();
    const layoutMode = String(props.layout ?? 'inline');
    const fieldWidth = Math.max(40, width * Math.min(100, Math.max(10, num(props.width, 100))) / 100);
    const innerW = Math.max(20, fieldWidth - style.padding * 2);
    const lineH = Math.round(size * 1.35 + 1);
    const labelW = label ? Math.min(innerW * 0.45, textWidth(doc, `${label}: `, { font: labelFont, size: labelSize }) + 2) : 0;
    const stacked = layoutMode === 'stacked' || layoutMode === 'boxed';
    const boxed = layoutMode === 'boxed' || (type === 'textarea' && layoutMode !== 'inline');
    const displayText = display.text;

    let bodyHeight = lineH;
    let valueLines: string[] = [];
    let checkbox: { checked: boolean; label: string } | null = null;
    let choiceLines: string[] = [];

    if (type === 'checkbox') {
      checkbox = { checked: display.checked, label: label || String(props.text ?? '') };
      bodyHeight = lineH;
    } else if (type === 'yesno' || type === 'passfail') {
      const opts = type === 'passfail' ? ['Pass', 'Fail'] : ['Yes', 'No'];
      let selected = -1;
      if (display.hasValue) {
        const t = display.text.toLowerCase();
        selected = t.includes('pass') || t.includes('yes') || t === 'true' ? 0 : 1;
      }
      choiceLines = opts.map((o, i) => `${selected === i ? '[x]' : '[ ]'} ${o}`);
      bodyHeight = lineH;
    } else if (type === 'select' || type === 'radio') {
      const options: string[] = Array.isArray(props.options)
        ? props.options.map((o: unknown) => String(o)).filter(Boolean).slice(0, 16)
        : [];
      if (options.length > 0 && (layoutMode !== 'inline' || props.showOptions === true)) {
        const prefix = type === 'radio' ? (v: string) => `${display.text.toLowerCase() === v.toLowerCase() ? '(o)' : '( )'} ${v}` : (v: string) => `[${display.text.toLowerCase() === v.toLowerCase() ? 'x' : ' '}] ${v}`;
        const joined = options.map(prefix).join('    ');
        choiceLines = wrapPlain(doc, joined, { font, size }, innerW);
      }
    }
    if (type === 'textarea') {
      const rows = Math.max(1, Math.min(40, Math.round(num(props.rows, 3))));
      if (displayText) {
        valueLines = wrapPlain(doc, displayText, { font, size }, innerW);
      } else {
        valueLines = Array.from({ length: rows }, () => '');
      }
      bodyHeight = Math.max(1, valueLines.length) * lineH;
    } else if ((type === 'paragraph' || type === 'instructions') && false) {
      // reserved
    } else if (choiceLines.length > 0) {
      bodyHeight = choiceLines.length * lineH;
    } else {
      valueLines = wrapPlain(doc, displayText || ' ', { font, size }, innerW - (stacked ? 0 : labelW));
      bodyHeight = Math.max(1, valueLines.length) * lineH;
    }

    let labelHeight = 0;
    if (label && stacked) {
      labelHeight = wrapPlain(doc, label, { font: labelFont, size: labelSize }, innerW).length * Math.round(labelSize * 1.3 + 1);
    }
    const boxedPad = boxed ? Math.max(style.padding, 3) : style.padding;
    const totalH = labelHeight + bodyHeight + (boxed ? boxedPad * 2 + 2 : 0);
    const boxH = totalH + style.borderWidth * 2;
    const total = Math.max(boxH, lineH) + style.marginBottom;

    if (!draw) return total;

    const top = this.y;
    if (style.bg) doc.save().rect(x, top, fieldWidth, boxH).fill(style.bg).restore();
    if (style.borderWidth > 0) {
      doc.save().lineWidth(style.borderWidth).strokeColor(style.borderColor).rect(x, top, fieldWidth, boxH).stroke().restore();
    }
    doc.save();
    doc.rect(x, top - 1, fieldWidth + 1, Math.max(boxH + 2, 8) + 1 + 1).clip();
    let cursor = top + boxedPad + style.borderWidth;
    const bx = x + boxedPad + style.borderWidth;
    const bw = Math.max(20, innerW);

    if (label && stacked) {
      const lh = Math.round(labelSize * 1.3 + 1);
      const labelLines = wrapPlain(doc, label, { font: labelFont, size: labelSize }, bw);
      cursor = this.drawPlainLines(
        labelLines,
        bx,
        cursor,
        bw,
        align,
        lh,
        labelSize,
        labelFont,
        color(props.labelColor, '#5a6b76'),
      );
      labelHeight = labelLines.length * lh;
      void labelHeight;
    }

    const valueTop = cursor;
    if (checkbox) {
      const boxSize = Math.min(9, Math.max(7, size));
      const cy = valueTop + (lineH - boxSize) / 2;
      doc.save().lineWidth(0.8).strokeColor('#3c4a54').rect(bx, cy, boxSize, boxSize).stroke();
      if (checkbox.checked) {
        doc.lineWidth(1.2).strokeColor('#0b4f6c').moveTo(bx + 1.5, cy + boxSize * 0.55).lineTo(bx + boxSize * 0.42, cy + boxSize - 2).lineTo(bx + boxSize - 1.2, cy + 1.6).stroke();
      }
      doc.restore();
      doc.font(font).fontSize(size).fillColor(colorHex);
      doc.text(safeText(checkbox.label), bx + boxSize + 4, valueTop + (lineH - size) / 2 - 0.6, { lineBreak: false });
      cursor += lineH;
    } else if (type === 'yesno' || type === 'passfail') {
      // draw each choice with a real checkbox square
      let cx = bx;
      const opts = type === 'passfail' ? ['Pass', 'Fail'] : ['Yes', 'No'];
      const selected = display.hasValue
        ? /pass|yes|true/i.test(display.text)
          ? 0
          : 1
        : -1;
      doc.font(font).fontSize(size).fillColor(colorHex);
      opts.forEach((opt, i) => {
        const boxSize = Math.min(8.5, Math.max(6.5, size));
        const cy = valueTop + (lineH - boxSize) / 2;
        doc.save().lineWidth(0.8).strokeColor(selected === i ? '#0b4f6c' : '#3c4a54').rect(cx, cy, boxSize, boxSize).stroke();
        if (selected === i) {
          doc.rect(cx + 1.6, cy + 1.6, boxSize - 3.2, boxSize - 3.2).fill('#0b4f6c');
        }
        doc.restore();
        doc.font(font).fontSize(size).fillColor(colorHex).text(opt, cx + boxSize + 3, valueTop + (lineH - size) / 2 - 0.6, { lineBreak: false });
        cx += boxSize + 5 + textWidth(doc, opt, { font, size }) + 12;
      });
      cursor += lineH;
    } else if (choiceLines.length > 0) {
      cursor = this.drawPlainLines(choiceLines, bx, valueTop, bw, 'left', lineH, size, font, colorHex);
    } else if (type === 'select' || type === 'radio' || type === 'date' || type === 'time' || type === 'datetime' || type === 'number' || type === 'decimal' || type === 'calculated' || type === 'text' || type === 'textarea' || type === 'productInfo' || type === 'batchInfo') {
      // label inline
      let vx = bx;
      let vw = bw;
      if (label && !stacked) {
        doc.font(labelFont).fontSize(labelSize).fillColor(color(props.labelColor, '#5a6b76'));
        doc.text(safeText(label), bx, valueTop + (lineH - labelSize) / 2 - 0.4, { lineBreak: false });
        vx = bx + textWidth(doc, `${label} `, { font: labelFont, size: labelSize }) + 1;
        vw = Math.max(10, bw - (vx - bx));
      }
      const hasText = displayText !== '';
      const underline = props.underline === true || (!hasText && props.showFillLine !== false);
      if (hasText) {
        const lines = valueLines.length > 0 && valueLines.join('\n').trim() !== '' ? valueLines : [displayText];
        const textLines = vw < bw ? lines : wrapPlain(doc, displayText, { font, size }, vw);
        cursor = this.drawPlainLines(textLines, vx, valueTop, vw, align, lineH, size, font, colorHex, underline);
      } else if (type === 'textarea') {
        // blank ruled lines for manual writing
        valueLines.forEach((_, li) => {
          const ly = valueTop + (li + 1) * lineH - 1;
          doc.save().lineWidth(0.5).strokeColor('#b8c4cd').moveTo(vx, ly).lineTo(vx + vw, ly).stroke().restore();
        });
        cursor = valueTop + valueLines.length * lineH;
      } else {
        const ly = valueTop + lineH - 2;
        doc.save().lineWidth(0.5).strokeColor(props.required ? '#b42318' : '#8b98a3').moveTo(vx, ly).lineTo(vx + vw, ly).stroke().restore();
        if (props.required) {
          doc.font(labelFont).fontSize(8).fillColor('#b42318').text('*', vx - 6, valueTop + (lineH - 8) / 2, { lineBreak: false });
        }
        cursor = valueTop + lineH;
      }
    }
    doc.restore();
    this.y = top + total;
    return total;
  }

  /** Draw plain (caller-styled) lines; returns the y after the last line. */
  drawPlainLines(
    lines: string[],
    x: number,
    y: number,
    width: number,
    align: Align,
    lineHeight: number,
    size: number,
    font: string,
    colorHex: string,
    underline = false,
  ): number {
    const { doc } = this;
    doc.font(font).fontSize(size).fillColor(colorHex);
    let cursor = y;
    for (const line of lines) {
      if (line) {
        const w = doc.widthOfString(line);
        let dx = x;
        if (align === 'center') dx = x + (width - w) / 2;
        else if (align === 'right') dx = x + width - w;
        doc.text(line, dx, cursor + (lineHeight - size) / 2 - 0.6, { lineBreak: false });
        if (underline) {
          doc.save().lineWidth(0.5).strokeColor(colorHex).moveTo(dx, cursor + lineHeight - 2.2).lineTo(dx + w, cursor + lineHeight - 2.2).stroke().restore();
          doc.fillColor(colorHex);
        }
      }
      cursor += lineHeight;
    }
    return cursor;
  }

  // ---- signature / approval blocks -----------------------------------------

  signaturePlan(el: AnyEl, width: number): {
    label: string;
    lines: Array<{ text: string; font: string; size: number; color: string }>;
    showBlankLines: boolean;
    height: number;
    margin: number;
    fontSize: number;
  } {
    const { doc } = this;
    const props = el.props ?? {};
    const type = String(el.type);
    const sig = resolveSignature(el, this.ctx, this.data);
    const baseLabel = String(resolveBmrText(props.label ?? '', this.ctx, this.currentSectionHint, props.sopSelection)).trim() || sig.label || SIGNATURE_LABELS[type] || 'Signature';
    const seqNo = this.currentSignatureSequence.elements[String(el.id ?? '')] ?? 0;
    const label = numberedSignatureLabel(seqNo, baseLabel);
    const size = num(props.fontSize, 8.5);
    const digital = type === 'digitalSignature';
    const colorHex = color(props.color, '#14212b');
    const lines: Array<{ text: string; font: string; size: number; color: string }> = [];
    const innerW = width - 12;
    if (type === 'designation' || type === 'approvalDate') {
      const value = type === 'designation' ? sig.designation || sig.name : sig.signedAt;
      lines.push({ text: value || '', font: resolveFont(props.fontFamily, props.bold === true, false), size, color: colorHex });
    } else if (sig.hasValue) {
      const name = sig.name || 'Signed';
      lines.push({ text: name, font: resolveFont(props.fontFamily, true, false), size: size + 1, color: colorHex });
      const sub = [sig.designation, sig.employeeId ? `(${sig.employeeId})` : ''].filter(Boolean).join(' ');
      if (sub) lines.push({ text: sub, font: resolveFont(props.fontFamily, false, false), size: size - 0.5, color: '#3f4c57' });
      const when = [sig.signedAt, digital && sig.method ? `e-Signature (${sig.method})` : ''].filter(Boolean).join('  |  ');
      if (when) lines.push({ text: when, font: resolveFont(props.fontFamily, false, false), size: size - 0.8, color: '#3f4c57' });
      if (digital && sig.statement) {
        for (const l of wrapPlain(doc, `"${sig.statement}"`, { font: resolveFont(props.fontFamily, false, true), size: size - 1 }, innerW)) {
          lines.push({ text: l, font: resolveFont(props.fontFamily, false, true), size: size - 1, color: '#5a6b76' });
        }
      }
    } else if (digital) {
      lines.push({ text: 'Not signed', font: resolveFont(props.fontFamily, false, true), size, color: '#7b8790' });
    }
    const compact = type === 'designation' || type === 'approvalDate';
    const headerH = compact ? 0 : 12;
    let bodyH = lines.reduce((sum, l) => sum + Math.round(l.size * 1.4 + 1), 0);
    if (compact) bodyH = Math.max(bodyH, Math.round(size * 1.4 + 1));
    const blankH = !compact && !sig.hasValue && type !== 'designation' && type !== 'approvalDate' ? num(props.signatureHeight, 22) : 0;
    const statementH = !compact && sig.hasValue && props.showStatement === true && !digital && sig.statement
      ? wrapPlain(doc, sig.statement, { font: resolveFont(props.fontFamily, false, true), size: size - 1 }, innerW).length * Math.round((size - 1) * 1.4 + 1)
      : 0;
    const padding = compact ? 2 : 5;
    const height = headerH + padding * 2 + bodyH + blankH + statementH;
    return { label, lines, showBlankLines: blankH > 0, height, margin: num(props.margin, 5), fontSize: size };
  }

  measureSignature(el: AnyEl, width: number): number {
    const p = this.signaturePlan(el, width);
    return p.height + p.margin;
  }

  drawSignature(el: AnyEl, x: number, width: number): void {
    const { doc } = this;
    const props = el.props ?? {};
    const type = String(el.type);
    const p = this.signaturePlan(el, width);
    const compact = type === 'designation' || type === 'approvalDate';
    const fw = Math.max(60, width * Math.min(100, Math.max(15, num(props.width, 100))) / 100);
    const top = this.y;
    const borderColor = color(props.borderColor, '#9fb0bd');
    const borderWidth = num(props.borderWidth, compact ? 0 : 0.7);
    const bg = props.bg && /^#[0-9a-fA-F]{3,8}$/.test(String(props.bg)) ? String(props.bg) : undefined;
    const sig = resolveSignature(el, this.ctx, this.data);

    if (bg) doc.save().rect(x, top, fw, p.height).fill(bg).restore();
    if (borderWidth > 0) {
      doc.save().lineWidth(borderWidth).strokeColor(borderColor).rect(x, top, fw, p.height).stroke().restore();
    }
    let cursor = top + 2;
    if (!compact) {
      doc.save().rect(x + 0.35, top + 0.35, fw - 0.7, 11.3).fill(color(props.headerBg, '#eef2f5')).restore();
      if (borderWidth > 0) {
        doc.save().lineWidth(Math.min(borderWidth, 0.7)).strokeColor(borderColor).moveTo(x, top + 12).lineTo(x + fw, top + 12).stroke().restore();
      }
      doc.font(resolveFont(props.fontFamily, true, false)).fontSize(8).fillColor(color(props.headerColor, '#0b4f6c'));
      doc.text(safeText(p.label.toUpperCase()), x + 5, top + 3.2, { width: fw - 10, lineBreak: false, characterSpacing: 0.3 });
      cursor = top + 12 + 5;
    }
    for (const line of p.lines) {
      doc.font(line.font).fontSize(line.size).fillColor(line.color);
      doc.text(safeText(line.text), compact ? x + 2 : x + 6, cursor, { width: compact ? fw - 4 : fw - 12, lineBreak: false });
      cursor += Math.round(line.size * 1.4 + 1);
    }
    if (compact && !p.lines.some((l) => l.text)) {
      // blank value line for manual designation/date
      const ly = top + p.height - 3;
      doc.save().lineWidth(0.5).strokeColor('#8b98a3').moveTo(x + 2, ly).lineTo(x + fw - 2, ly).stroke().restore();
    }
    const headerH = compact ? 0 : 12;
    if (p.showBlankLines) {
      // blank signature area with signature and date rules
      const lineY = top + headerH + 5 + Math.max(0, p.lines.length * 9) + 12;
      doc.save().lineWidth(0.5).strokeColor('#8b98a3');
      doc.moveTo(x + 8, lineY).lineTo(x + fw * 0.62, lineY).stroke();
      doc.moveTo(x + fw * 0.68, lineY).lineTo(x + fw - 8, lineY).stroke();
      doc.restore();
      doc.font(resolveFont(props.fontFamily, false, false)).fontSize(6.8).fillColor('#5a6b76');
      doc.text('Signature', x + 8, lineY + 1.5, { lineBreak: false });
      doc.text('Date', x + fw * 0.68, lineY + 1.5, { lineBreak: false });
    }
    if (!compact && !p.showBlankLines && props.showStatement === true && sig.statement && type !== 'digitalSignature') {
      const sy = top + headerH + 5 + p.lines.length * 9;
      doc.font(resolveFont(props.fontFamily, false, true)).fontSize(7.2).fillColor('#5a6b76');
      doc.text(safeText(sig.statement), x + 6, sy + 2, { width: fw - 12 });
    }
    void cursor;
    this.y = top + p.height + p.margin;
  }

  // ---- images --------------------------------------------------------------

  private resolveImageItems(el: AnyEl): Array<{ src: string; caption: string; description?: string; timestamp?: string }> {
    const props = el.props ?? {};
    const type = String(el.type);
    const binding = typeof props.binding === 'string' ? props.binding.trim() : '';
    const items: Array<{ src: string; caption: string; description?: string; timestamp?: string }> = [];
    // Batch users can upload/replace an image for this element while performing
    // the section stage; the uploaded asset takes precedence over the template src.
    const uploadedRaw = el?.id ? this.data?.[el.id] : undefined;
    const uploadedSrc =
      typeof uploadedRaw === 'string'
        ? uploadedRaw.trim()
        : uploadedRaw && typeof uploadedRaw === 'object'
          ? String((uploadedRaw as Record<string, any>).url ?? (uploadedRaw as Record<string, any>).src ?? '').trim()
          : '';
    if (type === 'imageGallery' && Array.isArray(props.images) && props.images.length > 0) {
      for (const img of props.images) {
        if (img && (img.src || img.caption)) items.push({ src: String(img.src ?? ''), caption: String(img.caption ?? ''), description: img.description ? String(img.description) : undefined });
      }
      return items;
    }
    if (uploadedSrc) {
      items.push({
        src: uploadedSrc,
        caption: String(props.caption ?? ''),
        description: props.description ? String(props.description) : undefined,
        timestamp: props.timestamp ? String(props.timestamp) : undefined,
      });
      return items;
    }
    const directSrc = typeof props.src === 'string' ? props.src.trim() : '';
    if (directSrc) {
      items.push({
        src: directSrc,
        caption: String(props.caption ?? ''),
        description: props.description ? String(props.description) : undefined,
        timestamp: props.timestamp ? String(props.timestamp) : undefined,
      });
      return items;
    }
    // Dynamic images from bound attachments or a bound URL.
    let list: Array<Record<string, any>> = [];
    if (binding) {
      const bound = getPath(this.ctx, binding);
      if (Array.isArray(bound)) {
        list = bound.filter((a) => a && typeof a === 'object' && String(a.mimeType ?? '').startsWith('image/'));
      } else if (typeof bound === 'string' && bound) {
        items.push({ src: bound, caption: String(props.caption ?? ''), description: props.description ? String(props.description) : undefined });
        return items;
      }
    }
    if (list.length === 0 && type !== 'imageGallery' && props.useBatchAttachments !== false) {
      list = resolveAttachments(el, this.ctx, (m) => m.startsWith('image/'));
    }
    if (props.stageFilter) list = list.filter((a) => String(a.stageSlug ?? '') === String(props.stageFilter));
    const limit = Math.round(num(props.limit, 0));
    if (limit > 0) list = list.slice(0, limit);
    for (const att of list) {
      const id = String(att.id ?? '');
      const src = String(att.url ?? '') || (id ? `/api/v1/attachments/${id}/download` : '');
      if (!src) continue;
      const caption = props.showAttachmentNames === false ? '' : String(att.originalName ?? att.name ?? '');
      items.push({
        src,
        caption: caption || String(props.caption ?? ''),
        description: props.showAttachmentNames === false && props.caption ? String(props.caption) : undefined,
        timestamp: att.createdAt ? String(att.createdAt) : '',
      });
    }
    return items;
  }

  private imageCaptionLines(item: { caption: string; description?: string; timestamp?: string }, width: number): { lines: string[]; height: number } {
    const { doc } = this;
    const lines: string[] = [];
    const font = resolveFont(undefined, false, true);
    if (item.caption) lines.push(...wrapPlain(doc, item.caption, { font, size: 7.5 }, width));
    if (item.description) lines.push(...wrapPlain(doc, item.description, { font: resolveFont(undefined, false, false), size: 7 }, width));
    if (item.timestamp && !item.caption) lines.push(item.timestamp);
    const lineH = 9.5;
    return { lines, height: lines.length > 0 ? lines.length * lineH + 2 : 0 };
  }

  private imagePlan(el: AnyEl, width: number): {
    cells: Array<{ x: number; y: number; w: number; h: number; buf: Buffer | null; label: string; captionLines: string[]; captionH: number }>;
    height: number;
    margin: number;
  } {
    const { doc } = this;
    const props = el.props ?? {};
    const type = String(el.type);
    const items = this.resolveImageItems(el);
    const align = alignOf(props.align, type === 'image' || type === 'imageCaption' || type === 'productLabel' ? 'left' : 'left');
    const gap = 8;
    const colsRaw = type === 'imageGallery' || items.length > 1 ? Math.max(1, Math.min(4, Math.round(num(props.columns, items.length > 1 ? 2 : 1)))) : 1;
    const cols = colsRaw;
    const margin = num(props.margin, 6);
    const maxH = props.imageHeight ? num(props.imageHeight, 40) * MM : undefined;
    const cellW = Math.max(30, (width - gap * (cols - 1)) / cols);
    const singleWidth = type === 'image' || type === 'imageCaption' || type === 'productLabel'
      ? Math.min(width, num(props.width, 60) * MM)
      : cellW;
    const cells: Array<{ x: number; y: number; w: number; h: number; buf: Buffer | null; label: string; captionLines: string[]; captionH: number }> = [];

    if (items.length === 0) {
      const h = Math.min(maxH ?? 30 * MM, singleWidth * 0.6);
      const cap = this.imageCaptionLines({ caption: String(props.caption ?? ''), description: props.description ? String(props.description) : undefined }, singleWidth);
      cells.push({ x: 0, y: 0, w: singleWidth, h, buf: null, label: props.placeholder || props.label || 'Image', captionLines: cap.lines, captionH: cap.height });
      return { cells, height: h + cap.height, margin };
    }

    let rowY = 0;
    if (type === 'image' || type === 'imageCaption' || type === 'productLabel') {
      const item = items[0];
      const buf = this.loadImage(item.src);
      const cap = this.imageCaptionLines(item, singleWidth);
      let imgH = maxH ?? Math.min(singleWidth * 1.2, 150 * MM);
      if (buf) {
        try {
          const img = (this.doc as any).openImage(buf);
          const natural = singleWidth * (img.height / img.width);
          imgH = maxH ?? natural;
        } catch {
          /* placeholder */
        }
      }
      const offset = align === 'center' ? (width - singleWidth) / 2 : align === 'right' ? width - singleWidth : 0;
      cells.push({ x: offset, y: 0, w: singleWidth, h: imgH, buf, label: props.placeholder || props.alt || 'Image', captionLines: cap.lines, captionH: cap.height });
      return { cells, height: imgH + cap.height, margin };
    }

    // Gallery grid
    for (let r = 0; r * cols < items.length; r += 1) {
      const rowItems = items.slice(r * cols, r * cols + cols);
      const rowCells: typeof cells = [];
      let rowContentH = 0;
      rowItems.forEach((item, ci) => {
        const buf = this.loadImage(item.src);
        let imgH = maxH ?? Math.min(singleWidth * 0.8, 45 * MM);
        if (buf) {
          try {
            const img = (this.doc as any).openImage(buf);
            const natural = singleWidth * (img.height / img.width);
            imgH = maxH ? maxH : Math.min(natural, 55 * MM);
          } catch {
            /* placeholder */
          }
        }
        const cap = this.imageCaptionLines(item, singleWidth);
        rowCells.push({ x: ci * (singleWidth + gap), y: rowY, w: singleWidth, h: imgH, buf, label: props.placeholder || 'Image', captionLines: cap.lines, captionH: cap.height });
        rowContentH = Math.max(rowContentH, imgH + cap.height);
      });
      const offset = align === 'center' ? (width - (rowItems.length * singleWidth + (rowItems.length - 1) * gap)) / 2 : 0;
      for (const c of rowCells) cells.push({ ...c, x: c.x + offset });
      rowY += rowContentH + gap;
    }
    return { cells, height: Math.max(0, rowY - gap), margin };
  }

  measureImageElement(el: AnyEl, width: number): number {
    const p = this.imagePlan(el, width);
    return p.height + p.margin;
  }

  drawImageElement(el: AnyEl, x: number, width: number): void {
    const { doc } = this;
    const p = this.imagePlan(el, width);
    const top = this.y;
    for (const c of p.cells) {
      this.drawImageFit(c.buf, x + c.x, top + c.y, c.w, c.h, c.label);
      let ly = top + c.y + c.h + 2.5;
      if (c.captionLines.length > 0) {
        doc.font(resolveFont(undefined, false, true)).fontSize(7.5).fillColor('#4a5a66');
        for (const line of c.captionLines) {
          doc.text(safeText(line), x + c.x, ly, { width: c.w, align: 'center', lineBreak: false });
          ly += 9.5;
        }
      }
    }
    this.y = top + p.height + p.margin;
  }

  /** QR codes and barcodes render as sized images (buffers pre-generated). */
  drawCodeElement(el: AnyEl, x: number, width: number, draw: boolean): number {
    const { doc } = this;
    const props = el.props ?? {};
    const isQr = el.type === 'qrCode';
    const buf = this.media.get(`${isQr ? 'qr' : 'bc'}:${el.id}`) ?? null;
    const size = num(props.size, isQr ? 24 : 0) * MM;
    const bw = isQr ? size : Math.min(width, num(props.width, 50) * MM);
    let bh = size;
    if (!isQr) {
      if (buf) {
        try {
          const img = (this.doc as any).openImage(buf);
          bh = bw * (img.height / img.width);
        } catch {
          bh = 14 * MM;
        }
      } else bh = 14 * MM;
    }
    const align = alignOf(props.align, 'left');
    const offset = align === 'center' ? (width - bw) / 2 : align === 'right' ? width - bw : 0;
    const caption = String(props.caption ?? '').trim();
    const capLines = caption ? wrapPlain(doc, caption, { font: resolveFont(undefined, false, false), size: 7 }, bw) : [];
    const capH = capLines.length > 0 ? capLines.length * 9 + 2 : 0;
    const margin = num(props.margin, 6);
    if (draw) {
      const top = this.y;
      if (buf) {
        try {
          doc.image(buf, x + offset, top, { width: bw, height: bh });
        } catch {
          this.drawImageFit(null, x + offset, top, bw, bh, isQr ? 'QR Code' : 'Barcode');
        }
      } else {
        this.drawImageFit(null, x + offset, top, bw, bh, isQr ? 'QR Code' : 'Barcode');
      }
      let ly = top + bh + 2.5;
      if (capLines.length > 0) {
        doc.font(resolveFont(undefined, false, false)).fontSize(7).fillColor('#4a5a66');
        for (const line of capLines) {
          doc.text(safeText(line), x + offset, ly, { width: bw, align: 'center', lineBreak: false });
          ly += 9;
        }
      }
      this.y = top + bh + capH + margin;
    }
    return bh + capH + margin;
  }

  // ---- attachment lists ----------------------------------------------------

  attachmentListPlan(el: AnyEl, width: number): {
    title: string;
    rows: Array<{ name: string; meta: string }>;
    rowH: number;
    headerH: number;
    pad: number;
    height: number;
    margin: number;
    bg?: string;
    borderColor: string;
    borderWidth: number;
  } {
    const { doc } = this;
    const props = el.props ?? {};
    const type = String(el.type);
    const pdfOnly = type === 'pdfAttachment';
    const filterMode = String(props.filter ?? 'all');
    let list = resolveAttachments(el, this.ctx, (mime) => {
      if (pdfOnly || filterMode === 'pdf') return mime === 'application/pdf';
      if (filterMode === 'images') return mime.startsWith('image/');
      return true;
    });
    if (pdfOnly) list = list.filter((a) => String(a.mimeType ?? '') === 'application/pdf');
    if (filterMode === 'pdf' && !pdfOnly) list = list.filter((a) => String(a.mimeType ?? '') === 'application/pdf');
    if (filterMode === 'images' && !pdfOnly) list = list.filter((a) => String(a.mimeType ?? '').startsWith('image/'));
    const title = String(props.title ?? '').trim() || (pdfOnly ? 'Attached PDF Documents' : 'Attachments');
    const rowH = 12;
    const headerH = 13;
    const pad = 5;
    const rows = list.length > 0
      ? list.map((a) => ({
          name: String(a.originalName ?? a.name ?? 'Attachment'),
          meta: [String(a.mimeType ?? ''), String(a.stageSlug ?? ''), String(a.createdAt ?? '')].filter(Boolean).join('  |  '),
        }))
      : [{ name: String(props.emptyText ?? 'No attachments recorded.'), meta: '' }];
    const rowLines = rows.map((r) => wrapPlain(doc, r.name, { font: resolveFont(undefined, false, false), size: 8 }, width - pad * 2 - 2).length);
    const totalRowsH = rows.reduce((sum, _r, i) => sum + Math.max(rowH, rowLines[i] * 10 + 4), 0);
    const height = headerH + pad * 2 + totalRowsH;
    return {
      title,
      rows,
      rowH,
      headerH,
      pad,
      height,
      margin: num(props.margin, 6),
      bg: props.bg && /^#[0-9a-fA-F]{3,8}$/.test(String(props.bg)) ? String(props.bg) : undefined,
      borderColor: color(props.borderColor, '#b8c4cd'),
      borderWidth: num(props.borderWidth, 0.6),
    };
  }

  measureAttachmentList(el: AnyEl, width: number): number {
    const p = this.attachmentListPlan(el, width);
    return p.height + p.margin;
  }

  drawAttachmentList(el: AnyEl, x: number, width: number): void {
    const { doc } = this;
    const p = this.attachmentListPlan(el, width);
    const top = this.y;
    if (p.bg) doc.save().rect(x, top, width, p.height).fill(p.bg).restore();
    doc.save().lineWidth(p.borderWidth).strokeColor(p.borderColor).rect(x, top, width, p.height).stroke().restore();
    doc.save().rect(x + 0.3, top + 0.3, width - 0.6, p.headerH).fill('#eef2f5').restore();
    doc.font(resolveFont(undefined, true, false)).fontSize(8.2).fillColor('#0b4f6c');
    doc.text(safeText(resolveBmrText(p.title, this.ctx, this.currentSectionHint)), x + p.pad, top + 3.4, { width: width - p.pad * 2, lineBreak: false });
    let cy = top + p.headerH + p.pad;
    p.rows.forEach((row, i) => {
      const nameLines = wrapPlain(doc, row.name, { font: resolveFont(undefined, false, false), size: 8 }, width - p.pad * 2 - 2);
      const h = Math.max(p.rowH, nameLines.length * 10 + 4);
      doc.font(resolveFont(undefined, false, false)).fontSize(8).fillColor('#14212b');
      doc.text(safeText(`${i + 1}. ${row.name}`), x + p.pad, cy, { width: width - p.pad * 2, lineBreak: false });
      if (row.meta) {
        doc.font(resolveFont(undefined, false, true)).fontSize(6.5).fillColor('#5a6b76');
        doc.text(safeText(row.meta), x + p.pad + 9, cy + 9, { width: width - p.pad * 2 - 9, lineBreak: false });
      }
      if (i < p.rows.length - 1) {
        doc.save().lineWidth(0.3).strokeColor('#dde4ea').moveTo(x + p.pad, cy + h - 1).lineTo(x + width - p.pad, cy + h - 1).stroke().restore();
      }
      cy += h;
    });
    this.y = top + p.height + p.margin;
  }

  // ---- tables --------------------------------------------------------------

  buildTablePlan(el: AnyEl, tableWidth: number): {
    props: Record<string, any>;
    columns: ResolvedTableColumn[];
    rows: ResolvedTableRow[];
    widths: number[];
    tableWidth: number;
    headerLines: string[][];
    headerHeight: number;
    headerMerges: Array<{ col: number; colSpan: number }>;
    rowMerges: Array<{ row: number; col: number; colSpan: number }>;
    rowHeights: number[];
    titleLines: string[];
    titleHeight: number;
    fontSize: number;
    headerSize: number;
    pad: number;
    borderWidth: number;
    borderColor: string;
    minRowH: number;
    lineH: number;
    headerLineH: number;
  } {
    const { doc } = this;
    const props = normalizeTableProps(el.props ?? {});
    const resolved = resolveTable(el, this.ctx, this.data);
    const columns = resolved.columns;
    const rows = resolved.rows;
    const fontSize = num(props.fontSize, 8.5);
    const headerSize = num(props.headerStyle?.fontSize, 8.5);
    const pad = num(props.cellPadding, 4);
    const borderWidth = num(props.borderWidth, 0.6);
    const borderColor = color(props.borderColor, '#7b8790');
    const minRowH = num(props.minRowHeight, 20);
    const lineH = Math.round(fontSize * 1.28 + 1);
    const headerLineH = Math.round(headerSize * 1.28 + 1);
    const tableW = Math.max(60, Math.min(this.contentWidth, tableWidth));
    const widths = columns.map((c) => (c.width / 100) * tableW);
    const headerFont = resolveFont(undefined, props.headerStyle?.bold !== false, false);

    const headerLines: string[][] = [];
    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i];
      const mergeStart = resolved.headerMerges.find((m) => m.col === i);
      const coveredBy = resolved.headerMerges.find((m) => i > m.col && i < m.col + m.colSpan);
      if (coveredBy) {
        headerLines.push([]);
        continue;
      }
      let spanW = widths[i];
      let span = 1;
      if (mergeStart) {
        span = Math.min(mergeStart.colSpan, columns.length - i);
        spanW = widths.slice(i, i + span).reduce((s, w) => s + w, 0);
      }
      const tableId = String(el.id ?? '');
      const seqMap = this.currentSignatureSequence.columns[tableId];
      const seqNo = seqMap
        ? seqMap[String(col.id ?? '')] ?? seqMap[String(col.key ?? '')] ?? 0
        : 0;
      const baseLabel = safeText(col.label ?? '');
      const text = seqNo ? safeText(`${seqNo}) ${baseLabel}`) : baseLabel;
      headerLines.push(text ? wrapPlain(doc, text, { font: headerFont, size: headerSize }, Math.max(10, spanW - pad * 2)) : ['']);
    }
    const headerHeight = Math.max(
      ...headerLines.map((lines) => (lines.length > 0 ? lines.length * headerLineH + pad * 2 : 0)),
      16,
    );

    const mergeAt = (row: number, col: number) =>
      resolved.merges.find((m) => m.row === row && m.col === col) ??
      null;
    const coveredAt = (row: number, col: number) =>
      resolved.merges.some((m) => m.row === row && col > m.col && col < m.col + m.colSpan);

    const cellFontFor = (col: ResolvedTableColumn) =>
      resolveFont(undefined, false, col.type === 'signature');

    const rowHeights = rows.map((row, r) => {
      let h = minRowH;
      for (let c = 0; c < columns.length; c += 1) {
        if (coveredAt(r, c)) continue;
        const col = columns[c];
        const merge = mergeAt(r, c);
        const span = merge ? Math.min(merge.colSpan, columns.length - c) : 1;
        const cellW = widths.slice(c, c + span).reduce((s, w) => s + w, 0);
        const cell = row.cells[c];
        let cellH = minRowH;
        if (col.type === 'image') {
          cellH = Math.max(minRowH, 28);
        } else if (col.type === 'checkbox') {
          cellH = minRowH;
        } else {
          const text = safeText(cell?.text ?? '');
          if (text) {
            const lines = wrapPlain(doc, text, { font: cellFontFor(col), size: fontSize - (col.type === 'signature' ? 0.6 : 0) }, Math.max(10, cellW - pad * 2));
            cellH = Math.max(minRowH, lines.length * lineH + pad * 2);
          }
        }
        if (cellH > h) h = cellH;
      }
      return Math.round(h * 10) / 10;
    });

    const titleText = safeText(resolveBmrText(props.title ?? '', this.ctx, this.currentSectionHint, props.sopSelection)).trim();
    const titleFont = resolveFont(undefined, true, false);
    const titleLines = titleText ? wrapPlain(doc, titleText, { font: titleFont, size: 8.8 }, tableW) : [];
    const titleHeight = titleLines.length > 0 ? titleLines.length * 11.5 + 2.5 : 0;

    return {
      props,
      columns,
      rows,
      widths,
      tableWidth: tableW,
      headerLines,
      headerHeight,
      headerMerges: resolved.headerMerges,
      rowMerges: resolved.merges,
      rowHeights,
      titleLines,
      titleHeight,
      fontSize,
      headerSize,
      pad,
      borderWidth,
      borderColor,
      minRowH,
      lineH,
      headerLineH,
    };
  }

  drawTableTitle(plan: ReturnType<BmrDocumentRenderer['buildTablePlan']>, x: number): void {
    if (plan.titleLines.length === 0) return;
    const { doc } = this;
    doc.font(resolveFont(undefined, true, false)).fontSize(8.8).fillColor('#14212b');
    let ty = this.y;
    for (const line of plan.titleLines) {
      doc.text(line, x, ty, { lineBreak: false });
      ty += 11.5;
    }
    this.y += plan.titleHeight;
  }

  /** Draw the (possibly merged) header row at current y. Returns next y. */
  drawTableHeader(plan: ReturnType<BmrDocumentRenderer['buildTablePlan']>, x: number): number {
    const { doc } = this;
    const top = this.y;
    const headerBg = color(plan.props.headerStyle?.bg, '#e8eef3');
    const headerColor = color(plan.props.headerStyle?.color, '#14212b');
    const headerFont = resolveFont(undefined, plan.props.headerStyle?.bold !== false, false);
    let cx = x;
    for (let i = 0; i < plan.columns.length; i += 1) {
      const merge = plan.headerMerges.find((m) => m.col === i);
      const covered = plan.headerMerges.find((m) => i > m.col && i < m.col + m.colSpan);
      if (covered) {
        cx += plan.widths[i];
        continue;
      }
      const span = merge ? Math.min(merge.colSpan, plan.columns.length - i) : 1;
      const w = plan.widths.slice(i, i + span).reduce((s, v) => s + v, 0);
      doc.save().rect(cx, top, w, plan.headerHeight).fill(headerBg).restore();
      if (plan.borderWidth > 0) {
        doc.save().lineWidth(plan.borderWidth).strokeColor(plan.borderColor).rect(cx, top, w, plan.headerHeight).stroke().restore();
      }
      const lines = plan.headerLines[i] ?? [];
      const blockH = lines.length * plan.headerLineH;
      let ty = top + Math.max(plan.pad, (plan.headerHeight - blockH) / 2);
      const align = alignOf(plan.columns[i]?.align, 'left');
      doc.font(headerFont).fontSize(plan.headerSize).fillColor(headerColor);
      for (const line of lines) {
        const lw = line ? doc.widthOfString(line) : 0;
        let lx = cx + plan.pad;
        const innerW = Math.max(6, w - plan.pad * 2);
        if (align === 'center') lx = cx + plan.pad + (innerW - lw) / 2;
        else if (align === 'right') lx = cx + plan.pad + innerW - lw;
        doc.text(line, lx, ty, { lineBreak: false });
        ty += plan.headerLineH;
      }
      cx += w;
    }
    return top + plan.headerHeight;
  }

  /** Draw one data row at current y. Returns next y. */
  drawTableRow(plan: ReturnType<BmrDocumentRenderer['buildTablePlan']>, rowIndex: number, x: number): number {
    const { doc } = this;
    const row = plan.rows[rowIndex];
    const top = this.y;
    const h = plan.rowHeights[rowIndex] ?? plan.minRowH;
    const baseColor = color(plan.props.color, '#14212b');
    const cellFont = resolveFont(undefined, false, false);
    const sigFont = resolveFont(undefined, false, true);

    // row background
    const rowBg = row?.bg;
    if (rowBg) doc.save().rect(x, top, plan.tableWidth, h).fill(rowBg).restore();

    let cx = x;
    for (let c = 0; c < plan.columns.length; c += 1) {
      const col = plan.columns[c];
      const merge = plan.rowMerges.find((m) => m.row === rowIndex && m.col === c);
      const covered = plan.rowMerges.some((m) => m.row === rowIndex && c > m.col && c < m.col + m.colSpan);
      if (covered) {
        cx += plan.widths[c];
        continue;
      }
      const span = merge ? Math.min(merge.colSpan, plan.columns.length - c) : 1;
      const w = plan.widths.slice(c, c + span).reduce((s, v) => s + v, 0);
      const cell = row?.cells?.[c];
      const cellBg = cell?.bg ?? rowBg;
      if (cellBg && cellBg !== rowBg) doc.save().rect(cx, top, w, h).fill(cellBg).restore();
      if (plan.borderWidth > 0) {
        doc.save().lineWidth(plan.borderWidth).strokeColor(plan.borderColor).rect(cx, top, w, h).stroke().restore();
      }
      const textColor = cell?.color ?? baseColor;
      const pad = plan.pad;
      const innerW = Math.max(6, w - pad * 2);
      if (!col.isRowNumber && col.type === 'image') {
        const src = String(cell?.text ?? '').trim();
        const buf = src ? this.loadImage(src) : null;
        this.drawImageFit(buf, cx + pad, top + pad, innerW, Math.max(6, h - pad * 2), src ? 'Image' : '');
      } else if (!col.isRowNumber && col.type === 'checkbox') {
        const boxSize = Math.min(8, Math.max(6.5, h - 8));
        const bx = col.align === 'center' ? cx + (w - boxSize) / 2 : cx + pad;
        const by = top + (h - boxSize) / 2;
        doc.save().lineWidth(0.7).strokeColor('#3c4a54').rect(bx, by, boxSize, boxSize).stroke();
        if (cell?.checked) {
          doc.lineWidth(1.1).strokeColor('#0b4f6c').moveTo(bx + 1.2, by + boxSize * 0.55).lineTo(bx + boxSize * 0.42, by + boxSize - 1.8).lineTo(bx + boxSize - 1.1, by + 1.4).stroke();
        }
        doc.restore();
        if (cell?.text && cell.text !== 'Yes' && cell.text !== 'No') {
          doc.font(cellFont).fontSize(plan.fontSize).fillColor(textColor);
          doc.text(safeText(cell.text), bx + boxSize + 3, top + (h - plan.fontSize) / 2 - 0.5, { lineBreak: false });
        }
      } else {
        const size = col.type === 'signature' ? Math.max(6.5, plan.fontSize - 0.6) : plan.fontSize;
        const font = col.type === 'signature' ? sigFont : cellFont;
        const text = safeText(cell?.text ?? '');
        if (text) {
          const lines = wrapPlain(doc, text, { font, size }, innerW);
          const blockH = lines.length * plan.lineH;
          let ty = top + Math.max(pad, (h - blockH) / 2);
          doc.font(font).fontSize(size).fillColor(textColor);
          for (const line of lines) {
            const lw = line ? doc.widthOfString(line) : 0;
            let lx = cx + pad;
            if (col.align === 'center') lx = cx + pad + (innerW - lw) / 2;
            else if (col.align === 'right') lx = cx + pad + innerW - lw;
            doc.text(line, lx, ty, { lineBreak: false });
            ty += plan.lineH;
          }
        } else if (col.type === 'passfail' || col.type === 'yesno' || col.type === 'select' || col.type === 'dropdown') {
          // blank selector: print option hints lightly
          const hint = (Array.isArray(plan.props.columns) ? plan.props.columns : []).find((pc: AnyEl) => pc.id === col.id)?.options;
          if (Array.isArray(hint) && hint.length > 0) {
            const hintText = hint.slice(0, 6).join(' / ');
            const lines = wrapPlain(doc, hintText, { font: cellFont, size: Math.max(6, size - 1.5) }, innerW);
            let ty = top + pad;
            doc.font(cellFont).fontSize(Math.max(6, size - 1.5)).fillColor('#8b98a3');
            for (const line of lines) {
              doc.text(safeText(line), cx + pad, ty, { width: innerW, align: col.align === 'center' ? 'center' : col.align === 'right' ? 'right' : 'left', lineBreak: false });
              ty += plan.lineH;
            }
          }
        }
      }
      cx += w;
    }
    return top + h;
  }

  /** Lay out a top-level table across as many pages as needed. */
  renderTableFlow(el: AnyEl, x: number, width: number): void {
    const props = normalizeTableProps(el.props ?? {});
    const tableW = Math.max(60, Math.min(this.contentWidth, width * (num(props.width, 100) / 100)));
    const plan = this.buildTablePlan(el, tableW);
    if (plan.columns.length === 0) {
      this.y += 2;
      return;
    }
    const firstRowH = plan.rowHeights[0] ?? 0;
    if (this.y + plan.titleHeight + plan.headerHeight + firstRowH > this.contentBottom && this.y > this.contentTop + 1) {
      this.newPage();
    }
    this.drawTableTitle(plan, x);
    if (this.y + plan.headerHeight + firstRowH > this.contentBottom && this.y > this.contentTop + 1) {
      this.newPage();
    }
    this.y = this.drawTableHeader(plan, x);
    for (let r = 0; r < plan.rows.length; r += 1) {
      const rh = plan.rowHeights[r] ?? plan.minRowH;
      if (this.y + rh > this.contentBottom && this.y > this.contentTop + 1) {
        this.newPage();
        if (plan.props.repeatHeader !== false) {
          this.y = this.drawTableHeader(plan, x);
        }
      }
      this.y = this.drawTableRow(plan, r, x);
    }
    this.y += 6;
  }

  // ---- element dispatch ----------------------------------------------------

  flattenElements(elements: AnyEl[]): AnyEl[] {
    const out: AnyEl[] = [];
    for (const el of elements ?? []) {
      if (el.type === 'columns') {
        for (const col of el.columns ?? []) out.push(...this.flattenElements(col.elements ?? []));
      } else if (el.type === 'container') {
        out.push(...this.flattenElements(el.elements ?? []));
      } else {
        out.push(el);
      }
    }
    return out;
  }

  /** Height of non-flow elements (fields, text, images, signatures, lists). */
  measureNonTable(el: AnyEl, width: number): number {
    const type = String(el.type);
    const props = el.props ?? {};
    if (TEXT_TYPES.has(type)) return measureTextElement(this.doc, el, width, this.ctx, this.currentSectionHint);
    if (type === 'divider') return 6 + num(props.margin, 6);
    if (type === 'spacer') return Math.max(0, num(props.height, 16)) + num(props.margin, 0);
    if (type === 'qrCode' || type === 'barcode') return this.drawCodeElement(el, 0, width, false);
    if (type === 'attachment' || type === 'pdfAttachment') return this.measureAttachmentList(el, width);
    if (type === 'image' || type === 'imageGallery' || type === 'imageCaption' || type === 'productLabel') {
      return this.measureImageElement(el, width);
    }
    if (SIGNATURE_TYPES.has(type)) return this.measureSignature(el, width);
    if (FIELD_LIKE_TYPES.has(type)) return this.fieldElement(el, 0, width, false);
    return 0;
  }

  /** Draw a non-table element at the current y cursor. */
  drawNonTable(el: AnyEl, x: number, width: number): void {
    const { doc } = this;
    const type = String(el.type);
    const props = el.props ?? {};
    if (TEXT_TYPES.has(type)) {
      this.drawTextFlow(el, x, width, false);
      return;
    }
    if (type === 'divider') {
      const margin = num(props.margin, 6);
      const lineWidth = Math.max(0.4, num(props.borderWidth, 0.8));
      this.y += 3;
      doc.save().lineWidth(lineWidth).strokeColor(color(props.borderColor ?? props.color, '#9fb0bd'));
      doc.moveTo(x, this.y).lineTo(x + width, this.y).stroke();
      doc.restore();
      this.y += 3 + margin;
      return;
    }
    if (type === 'spacer') {
      this.y += Math.max(0, num(props.height, 16)) + num(props.margin, 0);
      return;
    }
    if (type === 'qrCode' || type === 'barcode') {
      this.drawCodeElement(el, x, width, true);
      return;
    }
    if (type === 'attachment' || type === 'pdfAttachment') {
      this.drawAttachmentList(el, x, width);
      return;
    }
    if (type === 'image' || type === 'imageGallery' || type === 'imageCaption' || type === 'productLabel') {
      this.drawImageElement(el, x, width);
      return;
    }
    if (SIGNATURE_TYPES.has(type)) {
      this.drawSignature(el, x, width);
      return;
    }
    if (FIELD_LIKE_TYPES.has(type)) {
      this.fieldElement(el, x, width, true);
      return;
    }
    void props;
  }

  /** Render a container (nested element list, optional box). */
  renderContainer(el: AnyEl, x: number, width: number): void {
    const { doc } = this;
    const props = el.props ?? {};
    const padding = num(props.padding, 4);
    const borderWidth = num(props.borderWidth, 0);
    const bg = props.bg && /^#[0-9a-fA-F]{3,8}$/.test(String(props.bg)) ? String(props.bg) : undefined;
    const borderColor = color(props.borderColor, '#c3ced7');
    const margin = num(props.margin, 5);
    const startY = this.y;
    const startPage = this.totalPages;
    const innerX = x + padding + borderWidth;
    const innerW = Math.max(30, width - (padding + borderWidth) * 2);
    this.y += padding + borderWidth;
    this.renderElements((el.elements ?? []) as AnyEl[], innerX, innerW);
    const endBody = this.y + padding + borderWidth;
    if (startPage === this.totalPages) {
      const h = endBody - startY;
      // background under content: redraw is not possible; fill only when bg set by drawing behind via saved ops is complex.
      // Draw a frame around the finished block for borders (background is drawn first when no bg present).
      if (borderWidth > 0) {
        doc.save().lineWidth(borderWidth).strokeColor(borderColor).rect(x, startY, width, h).stroke().restore();
      }
      if (bg) {
        doc.save().rect(x + borderWidth, startY + borderWidth, width - borderWidth * 2, Math.max(1, h - borderWidth * 2)).fillOpacity(0.25).fill(bg).restore();
      }
    }
    this.y = endBody + margin;
  }

  /** Render a multi-column layout band, paginating each column independently. */
  renderColumns(el: AnyEl, x: number, width: number): void {
    const props = el.props ?? {};
    const cols: AnyEl[] = Array.isArray(el.columns) ? el.columns : [];
    if (cols.length === 0) return;
    const gap = Math.max(0, num(props.gap, 8));
    const margin = Math.max(0, num(props.margin, 5));
    const rawWidths = Array.isArray(props.widths) ? props.widths : cols.map(() => 100 / cols.length);
    const norm = cols.map((_c, i) => Math.max(1, num(rawWidths[i], 100 / cols.length)));
    const sum = norm.reduce((s, w) => s + w, 0) || 1;
    const usable = width - gap * (cols.length - 1);
    const colWidths = norm.map((w) => (w / sum) * usable);
    const colXs: number[] = [];
    let cx = x;
    for (let i = 0; i < cols.length; i += 1) {
      colXs.push(cx);
      cx += colWidths[i] + gap;
    }
    const states = cols.map((col) => {
      const elements = this.flattenElements((col.elements ?? []) as AnyEl[]);
      return {
        elements,
        idx: 0,
        done: elements.length === 0,
        table: null as null | {
          el: AnyEl;
          plan: ReturnType<BmrDocumentRenderer['buildTablePlan']>;
          nextRow: number;
          headerDrawn: boolean;
        },
      };
    });
    if (states.every((s) => s.done)) {
      this.y += margin;
      return;
    }

    let guard = 0;
    while (states.some((s) => !s.done) && guard < 500) {
      guard += 1;
      const bandTop = this.y;
      if (bandTop > this.contentBottom - 10) {
        this.newPage();
      }
      const top = this.y;
      let maxY = top;
      let anyPaused = false;

      for (let ci = 0; ci < states.length; ci += 1) {
        const st = states[ci];
        if (st.done) continue;
        const colX = colXs[ci];
        const colW = colWidths[ci];
        this.y = top;
        let pause = false;
        while (!pause && st.idx < st.elements.length) {
          const child = st.elements[st.idx];
          // visibility
          if (child.props?.visibleWhen?.field && !evalCondition(child.props.visibleWhen, this.ctx)) {
            st.idx += 1;
            continue;
          }
          const type = String(child.type);
          if (type === 'pageBreak') {
            st.idx += 1;
            pause = true;
            anyPaused = true;
            break;
          }
          if (type === 'table') {
            if (!st.table || st.table.el !== child) {
              const tw = Math.max(60, Math.min(colW, colW * (num(child.props?.width, 100) / 100)));
              st.table = { el: child, plan: this.buildTablePlan(child, tw), nextRow: 0, headerDrawn: false };
            }
            const t = st.table;
            if (!t.headerDrawn) {
              const firstRowH = t.plan.rowHeights[0] ?? 0;
              const need = t.plan.titleHeight + t.plan.headerHeight + firstRowH;
              if (this.y + need > this.contentBottom && this.y > this.contentTop + 1) {
                pause = true;
                anyPaused = true;
                break;
              }
              this.drawTableTitle(t.plan, colX);
              this.y = this.drawTableHeader(t.plan, colX);
              t.headerDrawn = true;
            }
            while (t.nextRow < t.plan.rows.length) {
              const rh = t.plan.rowHeights[t.nextRow] ?? t.plan.minRowH;
              if (this.y + rh > this.contentBottom && this.y > this.contentTop + 1) break;
              this.y = this.drawTableRow(t.plan, t.nextRow, colX);
              t.nextRow += 1;
            }
            if (t.nextRow < t.plan.rows.length) {
              pause = true;
              anyPaused = true;
              t.headerDrawn = false; // repeat header on the next page
              break;
            }
            this.y += 6;
            st.table = null;
            st.idx += 1;
            continue;
          }
          if (type === 'columns' || type === 'container') {
            // Nested layouts inside a column are flattened at state creation time.
            st.idx += 1;
            continue;
          }
          const h = this.measureNonTable(child, colW);
          if (this.y + h > this.contentBottom && this.y > this.contentTop + 1) {
            pause = true;
            anyPaused = true;
            break;
          }
          this.drawNonTable(child, colX, colW);
          st.idx += 1;
        }
        if (st.idx >= st.elements.length) st.done = true;
        if (this.y > maxY) maxY = this.y;
        void colW;
      }

      if (states.every((s) => s.done)) {
        this.y = maxY + margin;
        break;
      }
      if (anyPaused) {
        this.newPage();
        continue;
      }
      // Nothing paused yet some column is unfinished (safety): move on a page.
      this.newPage();
    }
  }

  renderElements(elements: AnyEl[], x: number, width: number): void {
    for (const el of elements ?? []) {
      const props = el.props ?? {};
      if (props.visibleWhen?.field && !evalCondition(props.visibleWhen, this.ctx)) continue;
      const type = String(el.type);
      if (type === 'pageBreak') {
        if (this.y > this.contentTop + 1) this.newPage();
        continue;
      }
      if (type === 'table') {
        this.renderTableFlow(el, x, width);
        continue;
      }
      if (type === 'columns') {
        this.renderColumns(el, x, width);
        continue;
      }
      if (type === 'container') {
        this.renderContainer(el, x, width);
        continue;
      }
      if (TEXT_TYPES.has(type)) {
        this.drawTextFlow(el, x, width, true);
        continue;
      }
      const h = this.measureNonTable(el, width);
      const usable = this.contentBottom - this.contentTop;
      if (this.y + h > this.contentBottom && this.y > this.contentTop + 1) {
        this.newPage();
      }
      if (h > usable) {
        // Extremely tall atomic blocks (rare) are capped by allowing overflow protection.
        // Text is already paginated above; for other types keep drawing and let it flow.
      }
      this.drawNonTable(el, x, width);
    }
  }

  // ---- section header ------------------------------------------------------

  renderSection(section: AnyEl): void {
    const { doc } = this;
    if (section.hidden === true) return;
    if (section.condition?.field && !evalCondition(section.condition, this.ctx)) return;
    const header = (this.document.header ?? {}) as Record<string, any>;
    const accent = color(header.accentColor, '#0b4f6c');
    const title = safeText(section.title ?? '');
    const sectionHint = [title, section.key, section.instructions].filter(Boolean).join(' ');
    const pad = 4.5;
    const titleLines = title ? wrapPlain(doc, title, { font: resolveFont(undefined, true, false), size: 10.5 }, this.contentWidth - 14) : [];
    const titleH = Math.max(18, titleLines.length * 14 + pad * 2);
    const instructions = safeText(resolveBmrText(section.instructions ?? '', this.ctx, sectionHint, section.sopSelection)).trim();
    const instrLines = instructions
      ? wrapPlain(doc, instructions, { font: resolveFont(undefined, false, true), size: 8 }, this.contentWidth - 10)
      : [];
    const instrH = instrLines.length > 0 ? instrLines.length * 10.5 + 4 : 0;
    const elements = (section.elements ?? []) as AnyEl[];

    const drawHeaderBlock = () => {
      const top = this.y;
      const x = this.contentLeft;
      const w = this.contentWidth;
      doc.save().rect(x, top, w, titleH).fill('#e8eef3').restore();
      doc.save().rect(x, top, 3, titleH).fill(accent).restore();
      let ty = top + pad + (titleLines.length === 1 ? 1 : 0);
      doc.font(resolveFont(undefined, true, false)).fontSize(10.5).fillColor(accent);
      for (const line of titleLines) {
        doc.text(line, x + 8, ty, { lineBreak: false });
        ty += 14;
      }
      this.y = top + titleH;
      if (instrLines.length > 0) {
        doc.font(resolveFont(undefined, false, true)).fontSize(8).fillColor('#4a5a66');
        let iy = this.y + 2;
        for (const line of instrLines) {
          doc.text(line, x + 4, iy, { lineBreak: false });
          iy += 10.5;
        }
        this.y = iy + 2;
      }
      this.y += 3;
    };

    if (section.pageBreakBefore === true && this.y > this.contentTop + 1) {
      this.newPage();
    }
    // Keep the heading with some content below it.
    const keep = Math.min(40, Math.max(18, this.contentBottom - this.contentTop - 10));
    if (this.y + titleH + instrH + keep > this.contentBottom && this.y > this.contentTop + 1) {
      this.newPage();
    }
    drawHeaderBlock();
    this.currentSectionHint = sectionHint;
    this.currentSignatureSequence = buildSignatureSequence(
      elements,
      normalizeSignRoles(section as Record<string, unknown>),
    );
    this.renderElements(elements, this.contentLeft, this.contentWidth);
    this.currentSectionHint = '';
    this.currentSignatureSequence = { elements: {}, columns: {}, count: 0 };
    this.y += 6;
  }

  renderDocument(): void {
    const sections = (this.document.sections ?? []) as AnyEl[];
    for (const section of sections) this.renderSection(section);
  }

  // ---- header / footer -----------------------------------------------------

  finalizeHeaderFooter(): void {
    const range = this.doc.bufferedPageRange();
    const total = range.count;
    for (let i = 0; i < total; i += 1) {
      this.doc.switchToPage(range.start + i);
      this.drawHeader(i + 1, total);
      this.drawSignoffBand();
      this.drawFooter(i + 1, total);
    }
    this.doc.flushPages();
  }

  /**
   * Optional controlled page-bottom sign-off band (e.g. PRODUCTION ENGG |
   * QUALITY ANALYSIS) repeated on every page, matching the legacy printed BMR.
   */
  private drawSignoffBand(): void {
    const footer = (this.document.footer ?? {}) as Record<string, any>;
    if (footer.signoffEnabled !== true) return;
    const labels = (Array.isArray(footer.signoffLabels) ? footer.signoffLabels : [])
      .map((l: unknown) => safeText(l ?? '').trim())
      .filter(Boolean)
      .slice(0, 4);
    if (labels.length === 0) return;
    const height = num(footer.signoffHeight, 20) * MM;
    const left = this.marginLeft;
    const width = this.contentWidth;
    const bottom = this.pageH - this.marginBottom;
    const top = bottom - height;
    const { doc } = this;
    doc.save();
    doc.lineWidth(0.8).strokeColor('#14212b').rect(left, top, width, height).stroke();
    const split = top + height * 0.57;
    doc.lineWidth(0.6).moveTo(left, split).lineTo(left + width, split).stroke();
    const colW = width / labels.length;
    for (let i = 1; i < labels.length; i += 1) {
      const x = left + colW * i;
      doc.moveTo(x, top).lineTo(x, bottom).stroke();
    }
    doc.font(resolveFont(undefined, true, false)).fontSize(8.2).fillColor('#14212b');
    labels.forEach((label: string, i: number) => {
      const x = left + colW * i;
      const y = split + Math.min(11, (bottom - split - 8) / 2);
      doc.text(label.toUpperCase(), x + 5.5, y, {
        width: colW - 11,
        align: 'left',
        lineBreak: false,
      });
    });
    doc.restore();
  }

  private drawHeader(pageNo: number, totalPages: number): void {
    const { doc } = this;
    const header = (this.document.header ?? {}) as Record<string, any>;
    if (header.show === false) return;
    const accent = color(header.accentColor, '#0b4f6c');
    const top = 4.2 * MM;
    const bottom = this.marginTop - 2.4 * MM;
    if (bottom - top < 14) return;
    const left = this.marginLeft;
    const width = this.contentWidth;

    const logoW = num(header.logoWidth, 16) * MM;
    const logoH = num(header.logoHeight, 16) * MM;
    const logoBuf = header.logoUrl ? this.loadImage(header.logoUrl) : null;
    if (logoBuf) {
      const logoTop = top + Math.max(0, Math.min(6, (bottom - top - logoH) / 2));
      const logoX = header.logoAlign === 'center' ? left + (width - logoW) / 2 : header.logoAlign === 'right' ? left + width - logoW : left;
      try {
        doc.image(logoBuf, logoX, logoTop, { fit: [logoW, logoH], align: 'center', valign: 'center' });
      } catch {
        /* ignore broken logo */
      }
    }

    const company = safeText(header.companyName ?? '');
    const address = safeText(header.companyAddress ?? '');
    const title = safeText(header.title ?? '');
    const metaParts: string[] = [];
    if (header.showMeta !== false) {
      const meta: Array<[string, string]> = [
        [String(header.docLabel ?? 'Doc. No.'), String(this.template.docId ?? '')],
        [String(header.issueLabel ?? 'Issue No.'), String(this.template.issueNo ?? '')],
        [String(header.revisionLabel ?? 'Revision No.'), this.template.revisionNo !== undefined && this.template.revisionNo !== '' ? String(this.template.revisionNo) : ''],
        [String(header.effectiveLabel ?? 'Effective Date'), this.formatMetaDate(this.template.effectiveDate)],
      ];
      for (const [label, value] of meta) {
        if (value) metaParts.push(`${label}: ${value}`);
      }
    }
    const meta = metaParts.join('    |    ');

    let y = top + 0.5;
    if (company) {
      doc.font(resolveFont(undefined, true, false)).fontSize(11.5).fillColor(accent);
      doc.text(company, left, y, { width, align: 'center', lineBreak: false });
      y += 14;
    }
    if (address) {
      doc.font(resolveFont(undefined, false, false)).fontSize(7).fillColor('#4a5a66');
      doc.text(address, left, y, { width, align: 'center', lineBreak: false });
      y += 9.5;
    }
    if (title) {
      doc.font(resolveFont(undefined, true, false)).fontSize(10.5).fillColor('#14212b');
      doc.text(title, left, y + 1, { width, align: 'center', lineBreak: false });
      y += 14.5;
    }
    if (meta) {
      doc.font(resolveFont(undefined, false, false)).fontSize(7.4).fillColor('#14212b');
      doc.text(meta, left, Math.min(y + 1, bottom - 11), { width, align: 'center', lineBreak: false });
    }
    doc.save().lineWidth(1.1).strokeColor(accent).moveTo(left, bottom).lineTo(left + width, bottom).stroke().restore();
    void pageNo;
    void totalPages;
  }

  private formatMetaDate(value: unknown): string {
    if (!value) return '';
    const s = String(value);
    const d = new Date(s);
    if (!Number.isNaN(d.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
      const date = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      return formatValue(date, 'date');
    }
    return s;
  }

  private drawFooter(pageNo: number, totalPages: number): void {
    const { doc } = this;
    const footer = (this.document.footer ?? {}) as Record<string, any>;
    if (footer.show === false) return;
    const left = this.marginLeft;
    const width = this.contentWidth;
    const top = this.pageH - this.marginBottom + 2.5 * MM;
    const lineColor = '#9fb0bd';
    doc.save().lineWidth(0.6).strokeColor(lineColor).moveTo(left, top).lineTo(left + width, top).stroke().restore();
    const textY = Math.min(this.pageH - 8, top + 4);
    const size = 7.2;
    const gray = '#4a5a66';
    const leftText = safeText(footer.leftText ?? '');
    const centerText = safeText(footer.centerText ?? '');
    const rightText = safeText(footer.rightText ?? '');
    const pageText = footer.showPageNumbers !== false
      ? safeText(fmtTemplate(String(footer.pageNumberFormat || 'Page {page} of {pages}'), { page: pageNo, pages: totalPages }))
      : '';
    if (leftText) {
      doc.font(resolveFont(undefined, false, false)).fontSize(size).fillColor(gray);
      doc.text(leftText, left, textY, { width: width * 0.42, align: 'left', lineBreak: false });
    }
    if (centerText) {
      doc.font(resolveFont(undefined, false, false)).fontSize(size).fillColor(gray);
      doc.text(centerText, left + width * 0.29, textY, { width: width * 0.42, align: 'center', lineBreak: false });
    }
    const rightCombined = [rightText, pageText].filter(Boolean).join('    ');
    if (rightCombined) {
      doc.font(resolveFont(undefined, false, false)).fontSize(size).fillColor(gray);
      doc.text(rightCombined, left + width * 0.5, textY, { width: width * 0.5, align: 'right', lineBreak: false });
    }
  }
}

const FIELD_LIKE_TYPES = new Set([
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
]);

// ---------------------------------------------------------------------------
// Media pre-generation (QR / barcodes)
// ---------------------------------------------------------------------------

function collectElements(elements: AnyEl[], out: AnyEl[] = []): AnyEl[] {
  for (const el of elements ?? []) {
    out.push(el);
    if (el.type === 'columns') {
      for (const col of el.columns ?? []) collectElements(col.elements ?? [], out);
    } else if (el.type === 'container') {
      collectElements(el.elements ?? [], out);
    }
  }
  return out;
}

async function generateMedia(document: DocumentLike, ctx: Record<string, any>, templateName: string): Promise<Map<string, Buffer>> {
  const media = new Map<string, Buffer>();
  const all = collectElements((document.sections ?? []) as AnyEl[]);
  for (const el of all) {
    if (el.type !== 'qrCode' && el.type !== 'barcode') continue;
    const props = el.props ?? {};
    let text = String(props.value ?? '').trim();
    const binding = typeof props.binding === 'string' ? props.binding.trim() : '';
    if (!text && binding) {
      const bound = getPath(ctx, binding);
      text = isBlank(bound) ? '' : formatValue(bound);
    }
    if (!text) text = String(props.fallbackValue ?? '').trim();
    const isQr = el.type === 'qrCode';
    if (!text) {
      media.set(`${isQr ? 'qr' : 'bc'}:${el.id}`, Buffer.alloc(0));
      continue;
    }
    try {
      if (isQr) {
        const buf = await QRCode.toBuffer(text, { type: 'png', errorCorrectionLevel: 'M', margin: 1, width: 640 });
        media.set(`qr:${el.id}`, buf);
      } else {
        const buf = await bwipjs.toBuffer({
          bcid: 'code128',
          text: text.slice(0, 80),
          scale: 3,
          height: 12,
          includetext: true,
          textxalign: 'center',
          backgroundcolor: 'FFFFFF',
        });
        media.set(`bc:${el.id}`, buf);
      }
    } catch {
      media.set(`${isQr ? 'qr' : 'bc'}:${el.id}`, Buffer.alloc(0));
    }
  }
  void templateName;
  return media;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface RenderResult {
  buffer: Buffer;
  pages: number;
}

export async function renderBmrDocumentPdf(opts: RenderBmrDocOptions): Promise<RenderResult> {
  const document = normalizeDocument(opts.document, opts.template?.name ?? 'BMR Template');
  const page = (document.page ?? {}) as Record<string, any>;
  const landscape = page.orientation === 'landscape';
  const pageSize: [number, number] = landscape ? [PAGE_H, PAGE_W] : [PAGE_W, PAGE_H];

  const attachments: AttachmentFile[] = (opts.attachments ?? [])
    .filter((a) => a && (a.storedName || a.id || a._id))
    .map((a) => ({
      id: String(a.id ?? a._id ?? ''),
      originalName: String(a.originalName ?? a.name ?? 'Attachment'),
      mimeType: String(a.mimeType ?? ''),
      stageSlug: String(a.stageSlug ?? ''),
      storedName: String(a.storedName ?? ''),
      createdAt: formatValue(a.createdAt, 'date'),
    }));

  let ctx: Record<string, any>;
  if (opts.sample) {
    ctx = buildSampleContext();
    const t = opts.template ?? {};
    ctx.template = {
      name: String(t.name ?? ctx.template.name),
      docId: String(t.docId ?? ctx.template.docId),
      issueNo: String(t.issueNo ?? ctx.template.issueNo),
      revisionNo: t.revisionNo ?? ctx.template.revisionNo,
      effectiveDate: t.effectiveDate ? formatValue(t.effectiveDate, 'date') : ctx.template.effectiveDate,
    };
    // Preview attachments are placeholders; no real files exist.
    ctx.attachments.list = ctx.attachments.list.map((a: AnyEl) => ({ ...a }));
  } else {
    const snap = (opts.batch?.bmrTemplateSnapshot ?? {}) as Record<string, any>;
    const t = opts.template ?? {};
    ctx = buildDataContext({
      batch: opts.batch ?? null,
      product: opts.product ?? null,
      snapshot: {
        templateName: snap.templateName ?? t.name ?? '',
        docId: snap.docId ?? t.docId ?? '',
        issueNo: snap.issueNo ?? t.issueNo ?? '',
        revisionNo: snap.revisionNo ?? t.revisionNo ?? '',
        effectiveDate: snap.effectiveDate ?? t.effectiveDate ?? '',
      },
      attachments: attachments.map((a) => ({
        id: a.id,
        originalName: a.originalName,
        mimeType: a.mimeType,
        stageSlug: a.stageSlug,
        createdAt: a.createdAt,
        url: `/api/v1/attachments/${a.id}/download`,
      })),
    });
  }

  const media = await generateMedia(document, ctx, opts.template?.name ?? 'BMR Template');

  const doc = new PDFDocument({
    autoFirstPage: false,
    bufferPages: true,
    size: pageSize,
    margins: { top: 0, left: 0, bottom: 0, right: 0 },
    info: {
      Title: `${opts.template?.name ?? 'BMR'} - Batch Manufacturing Record`,
      Author: String((document.header as AnyEl)?.companyName ?? 'SureTrack'),
      Subject: 'Batch Manufacturing Record',
      Creator: 'SureTrack Dynamic BMR Builder',
    },
  });

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const renderer = new BmrDocumentRenderer(doc, { ...opts, document }, media, attachments, ctx);
  renderer.newPage();
  renderer.renderDocument();
  const pages = renderer.totalPages;
  renderer.finalizeHeaderFooter();
  doc.end();
  const buffer = await done;
  return { buffer, pages };
}
