import {
  ArrowDown,
  ArrowUp,
  Barcode as BarcodeIcon,
  Copy,
  Image as ImageIcon,
  QrCode as QrIcon,
  Trash2,
} from 'lucide-react';
import type { DragEvent } from 'react';
import { createElement } from './definitions';
import {
  countSopOccurrences,
  fieldSopSelections,
  formatValue,
  getPath,
  isBlank,
  resolveBmrText,
  resolveField,
  resolveSignature,
  resolveTable,
  stripHtmlToText,
  type SopSelectionInput,
} from './resolve';
import { InlineSopSelections } from './SopSourceSelect';
import type { BmrDocument, BmrElement } from './types';
import {
  buildSignatureSequence,
  numberedSignatureLabel,
  rolesForSection,
  type SignatureSequence,
} from '../batches/bmrSectionUtils';

export interface DropTarget {
  sectionId: string;
  containerId?: string;
  anchorId?: string;
  position?: 'before' | 'after';
}

export interface CanvasActions {
  onSelectElement: (id: string) => void;
  onSelectSection: (id: string) => void;
  onDropPayload: (payload: { kind: 'new'; type: string; preset?: Record<string, any> } | { kind: 'move'; id: string }, target: DropTarget) => void;
  onMoveOrder: (id: string, dir: -1 | 1) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onSetSectionSopSelections?: (sectionId: string, selections: string[]) => void;
  onSetElementSopSelections?: (elementId: string, field: string, selections: string[]) => void;
}

function selectionList(value: SopSelectionInput, count: number): string[] {
  if (Array.isArray(value)) return Array.from({ length: count }, (_, i) => String(value[i] ?? ''));
  const single = String(value ?? '');
  return Array.from({ length: count }, () => single);
}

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

const FIELD_TYPES = new Set([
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

function readDrag(e: DragEvent): { kind: 'new'; type: string; preset?: Record<string, any> } | { kind: 'move'; id: string } | null {
  const types = Array.from(e.dataTransfer.types ?? []);
  if (types.includes('application/x-bmr-element')) {
    try {
      const parsed = JSON.parse(e.dataTransfer.getData('application/x-bmr-element') || '{}');
      if (parsed?.type) return { kind: 'new', type: String(parsed.type), preset: parsed.preset };
    } catch {
      return null;
    }
  }
  if (types.includes('application/x-bmr-move')) {
    const id = e.dataTransfer.getData('application/x-bmr-move');
    if (id) return { kind: 'move', id };
  }
  return null;
}

function hasDrag(e: DragEvent): boolean {
  const types = Array.from(e.dataTransfer.types ?? []);
  return types.includes('application/x-bmr-element') || types.includes('application/x-bmr-move');
}

interface CanvasProps {
  doc: BmrDocument;
  ctx: Record<string, any>;
  zoom: number;
  selectedId: string | null;
  selectedSectionId: string | null;
  readOnly?: boolean;
  actions: CanvasActions;
}

/** Renders the schema-driven BMR document on the A4 canvas using sample data. */
export function DocumentCanvas({ doc, ctx, zoom, selectedId, selectedSectionId, readOnly, actions }: CanvasProps) {
  const landscape = doc.page?.orientation === 'landscape';
  const sheetW = landscape ? 1123 : 794; // A4 at 96dpi
  const margins = doc.page?.margins ?? { top: 27, right: 14, bottom: 22, left: 14 };
  const mmPx = 794 / 210;
  const header = doc.header ?? {};
  const footer = doc.footer ?? {};
  const accent = header.accentColor || '#0b4f6c';
  const metaParts: string[] = [];
  if (header.showMeta !== false) {
    const meta: Array<[string, string]> = [
      [header.docLabel || 'Doc. No.', String(ctx.template?.docId ?? '')],
      [header.issueLabel || 'Issue No.', String(ctx.template?.issueNo ?? '')],
      [header.revisionLabel || 'Revision No.', String(ctx.template?.revisionNo ?? '')],
      [header.effectiveLabel || 'Effective Date', String(ctx.template?.effectiveDate ?? '')],
    ];
    for (const [l, v] of meta) if (v) metaParts.push(`${l}: ${v}`);
  }

  return (
    <div
      className="bmr-sheet relative mx-auto shrink-0 bg-white text-[#14212b] shadow-[0_10px_40px_rgba(15,23,42,0.18)] ring-1 ring-slate-900/10"
      style={{
        width: sheetW,
        minHeight: landscape ? 794 : 1123,
        transform: `scale(${zoom})`,
        transformOrigin: 'top center',
        marginBottom: sheetW * (zoom - 1),
      }}
    >
      {/* Header */}
      {header.show !== false && (
        <div
          style={{ paddingLeft: margins.left * mmPx, paddingRight: margins.right * mmPx, paddingTop: 4 * mmPx }}
          className="select-none"
        >
          {header.logoUrl ? (
            <div
              style={{
                textAlign: header.logoAlign === 'center' ? 'center' : header.logoAlign === 'right' ? 'right' : 'left',
              }}
            >
              <img
                src={header.logoUrl}
                alt="logo"
                style={{ width: (header.logoWidth || 16) * mmPx, height: (header.logoHeight || 16) * mmPx, objectFit: 'contain', display: 'inline-block' }}
              />
            </div>
          ) : null}
          {header.companyName && (
            <div style={{ color: accent }} className="text-center text-[15px] font-bold tracking-tight">
              {header.companyName}
            </div>
          )}
          {header.companyAddress && (
            <div className="text-center text-[9.5px] text-slate-500">{header.companyAddress}</div>
          )}
          {header.title && <div className="mt-0.5 text-center text-[14px] font-bold text-slate-800">{header.title}</div>}
          {metaParts.length > 0 && (
            <div className="mt-1 text-center text-[10px] text-slate-700">{metaParts.join('    |    ')}</div>
          )}
          <div className="mt-2 h-[2px] w-full" style={{ backgroundColor: accent }} />
        </div>
      )}

      {/* Sections */}
      <div
        style={{
          paddingLeft: margins.left * mmPx,
          paddingRight: margins.right * mmPx,
          paddingTop: 4 * mmPx,
          paddingBottom: margins.bottom * mmPx,
        }}
      >
        {doc.sections.map((section, si) => {
          const sectionSelected = selectedSectionId === section.id && !selectedId;
          const sectionHint = [section.title, section.key, section.instructions].filter(Boolean).join(' ');
          const signatureSeq = buildSignatureSequence(
            section.elements as unknown as Array<{ id: string; type: string; props?: Record<string, any> }>,
            rolesForSection(section as any),
          );
          return (
            <div key={section.id} className={section.hidden ? 'opacity-40' : ''}>
              {section.pageBreakBefore && (
                <div className="my-3 flex items-center gap-2 text-[10px] font-medium uppercase tracking-wide text-slate-400">
                  <span className="h-px flex-1 border-t border-dashed border-slate-400" />
                  Page break
                  <span className="h-px flex-1 border-t border-dashed border-slate-400" />
                </div>
              )}
              <div
                className={`relative rounded-[2px] transition ${
                  sectionSelected ? 'ring-2 ring-accent-500 ring-offset-2' : 'hover:ring-1 hover:ring-sky-300'
                }`}
                style={{
                  background: section.background || undefined,
                  padding: section.padding ? section.padding : undefined,
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  actions.onSelectSection(section.id);
                }}
              >
                {/* Section heading */}
                <div className="relative mb-2 flex items-center overflow-hidden rounded-[3px] bg-[#e8eef3]">
                  <div className="w-[4px] self-stretch" style={{ backgroundColor: accent }} />
                  <div className="flex-1 px-2.5 py-1.5 text-[13.5px] font-bold" style={{ color: accent }}>
                    {section.title || `Section ${si + 1}`}
                    {section.hidden && <span className="ml-2 text-[10px] font-normal text-slate-500">(hidden)</span>}
                  </div>
                </div>
                {section.instructions && (
                  <div className="mb-2 px-1">
                    <div className="whitespace-pre-wrap text-[10.5px] italic text-slate-500">
                      {resolveBmrText(
                        section.instructions,
                        ctx,
                        sectionHint,
                        Array.isArray(section.sopSelections) ? section.sopSelections : section.sopSelection,
                      )}
                    </div>
                    {countSopOccurrences(section.instructions) > 0 && (
                      <InlineSopSelections
                        count={countSopOccurrences(section.instructions)}
                        selections={
                          Array.isArray(section.sopSelections)
                            ? section.sopSelections
                            : selectionList(section.sopSelection, countSopOccurrences(section.instructions))
                        }
                        readOnly={readOnly}
                        onChange={(next) => actions.onSetSectionSopSelections?.(section.id, next)}
                      />
                    )}
                  </div>
                )}
                <ElementList
                  elements={section.elements}
                  parentSectionId={section.id}
                  ctx={ctx}
                  sectionHint={sectionHint}
                  signatureSeq={signatureSeq}
                  selectedId={selectedId}
                  readOnly={readOnly}
                  actions={actions}
                />
                {section.elements.length === 0 && (
                  <div className="rounded border border-dashed border-slate-300 px-3 py-4 text-center text-[11px] text-slate-400">
                    Empty section — drag elements here or click “Add element”.
                  </div>
                )}
                <SectionDropZone sectionId={section.id} actions={actions} readOnly={readOnly} />
              </div>
            </div>
          );
        })}
        {doc.sections.length === 0 && (
          <div className="py-10 text-center text-sm text-slate-400">No sections yet. Add a section to start designing.</div>
        )}
      </div>

      {/* Footer preview */}
      {footer.show !== false && (
        <div
          style={{ paddingLeft: margins.left * mmPx, paddingRight: margins.right * mmPx }}
          className="pb-3 select-none"
        >
          <div className="border-t border-slate-400 pt-1 text-[9px] text-slate-500">
            <div className="flex items-center justify-between gap-3">
              <span className="flex-1 truncate text-left">{footer.leftText}</span>
              <span className="flex-1 truncate text-center">{footer.centerText}</span>
              <span className="flex-1 truncate text-right">
                {[footer.rightText, footer.showPageNumbers !== false ? 'Page 1 of N' : ''].filter(Boolean).join('    ')}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SectionDropZone({ sectionId, actions, readOnly }: { sectionId: string; actions: CanvasActions; readOnly?: boolean }) {
  if (readOnly) return null;
  return (
    <div
      className="mt-1 h-3 rounded transition hover:bg-accent-100/70"
      onDragOver={(e) => {
        if (!hasDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        const payload = readDrag(e);
        if (!payload) return;
        e.preventDefault();
        e.stopPropagation();
        actions.onDropPayload(payload, { sectionId });
      }}
    />
  );
}

interface ElementListProps {
  elements: BmrElement[];
  parentSectionId: string;
  containerId?: string;
  ctx: Record<string, any>;
  sectionHint?: string;
  signatureSeq?: SignatureSequence;
  selectedId: string | null;
  readOnly?: boolean;
  actions: CanvasActions;
}

function ElementList({ elements, parentSectionId, containerId, ctx, sectionHint, signatureSeq, selectedId, readOnly, actions }: ElementListProps) {
  return (
    <div
      className="space-y-1.5"
      onDragOver={(e) => {
        if (!hasDrag(e) || readOnly) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        if (readOnly) return;
        if (!hasDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const payload = readDrag(e);
        if (payload) actions.onDropPayload(payload, { sectionId: parentSectionId, containerId });
      }}
    >
      {elements.map((el) => (
        <CanvasElement
          key={el.id}
          el={el}
          sectionId={parentSectionId}
          containerId={containerId}
          ctx={ctx}
          sectionHint={sectionHint}
          signatureSeq={signatureSeq}
          selectedId={selectedId}
          readOnly={readOnly}
          actions={actions}
        />
      ))}
      {!readOnly && (
        <div
          className="h-3 rounded transition hover:bg-accent-100/70"
          onDragOver={(e) => {
            if (!hasDrag(e)) return;
            e.preventDefault();
            e.stopPropagation();
          }}
          onDrop={(e) => {
            const payload = readDrag(e);
            if (!payload) return;
            e.preventDefault();
            e.stopPropagation();
            actions.onDropPayload(payload, { sectionId: parentSectionId, containerId });
          }}
        />
      )}
    </div>
  );
}

interface CanvasElementProps {
  el: BmrElement;
  sectionId: string;
  containerId?: string;
  ctx: Record<string, any>;
  sectionHint?: string;
  signatureSeq?: SignatureSequence;
  selectedId: string | null;
  readOnly?: boolean;
  actions: CanvasActions;
}

function CanvasElement({ el, sectionId, containerId, ctx, sectionHint, signatureSeq, selectedId, readOnly, actions }: CanvasElementProps) {
  const props = el.props ?? {};
  if (props.visibleWhen?.field) {
    const visible = conditionVisible(props.visibleWhen, ctx);
    if (!visible) {
      return (
        <div className="rounded border border-dashed border-slate-200 bg-slate-50 px-2 py-1 text-[10px] italic text-slate-400">
          Conditionally hidden: {props.visibleWhen.field} {props.visibleWhen.operator} {props.visibleWhen.value}
        </div>
      );
    }
  }
  const selected = selectedId === el.id;
  return (
    <div
      className={`group relative rounded-[2px] transition ${
        selected ? 'ring-2 ring-accent-500' : readOnly ? '' : 'hover:ring-1 hover:ring-sky-400/70'
      }`}
      draggable={!readOnly}
      onDragStart={(e) => {
        if (readOnly) return;
        e.stopPropagation();
        e.dataTransfer.setData('application/x-bmr-move', el.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={(e) => {
        e.stopPropagation();
        actions.onSelectElement(el.id);
      }}
      onDragOver={(e) => {
        if (!hasDrag(e) || readOnly) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
      }}
      onDrop={(e) => {
        if (readOnly || !hasDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const payload = readDrag(e);
        if (!payload) return;
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const position = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        actions.onDropPayload(payload, { sectionId, containerId, anchorId: el.id, position });
      }}
    >
      {el.type !== 'columns' && el.type !== 'container' && (
        <ElementBody
          el={el}
          ctx={ctx}
          sectionHint={sectionHint}
          signatureSeq={signatureSeq}
          readOnly={readOnly}
          actions={actions}
        />
      )}
      {el.type === 'columns' && (
        <div className="flex" style={{ gap: props.gap ?? 8 }}>
          {(el.columns ?? []).map((col, ci) => (
            <div
              key={col.id}
              className="min-w-0 rounded border border-dashed border-slate-200 p-1"
              style={{ width: `${(props.widths?.[ci] ?? 100 / Math.max(1, el.columns?.length ?? 1))}%` }}
              onDragOver={(e) => {
                if (!hasDrag(e) || readOnly) return;
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                if (readOnly || !hasDrag(e)) return;
                e.preventDefault();
                e.stopPropagation();
                const payload = readDrag(e);
                if (payload) actions.onDropPayload(payload, { sectionId, containerId: col.id });
              }}
            >
              <ElementList
                elements={col.elements ?? []}
                parentSectionId={sectionId}
                containerId={col.id}
                ctx={ctx}
                sectionHint={sectionHint}
                signatureSeq={signatureSeq}
                selectedId={selectedId}
                readOnly={readOnly}
                actions={actions}
              />
              {(col.elements ?? []).length === 0 && (
                <div className="py-2 text-center text-[10px] text-slate-400">Drop elements here</div>
              )}
            </div>
          ))}
        </div>
      )}
      {el.type === 'container' && (
        <div
          className="rounded"
          style={{
            padding: props.padding ?? 6,
            border: `${props.borderWidth ?? 0}px solid ${props.borderColor || '#c3ced7'}`,
            background: props.bg || undefined,
          }}
          onDragOver={(e) => {
            if (!hasDrag(e) || readOnly) return;
            e.preventDefault();
            e.stopPropagation();
          }}
          onDrop={(e) => {
            if (readOnly || !hasDrag(e)) return;
            e.preventDefault();
            e.stopPropagation();
            const payload = readDrag(e);
            if (payload) actions.onDropPayload(payload, { sectionId, containerId: el.id });
          }}
        >
          <ElementList
            elements={el.elements ?? []}
            parentSectionId={sectionId}
            containerId={el.id}
            ctx={ctx}
            sectionHint={sectionHint}
            signatureSeq={signatureSeq}
            selectedId={selectedId}
            readOnly={readOnly}
            actions={actions}
          />
          {(el.elements ?? []).length === 0 && (
            <div className="py-2 text-center text-[10px] text-slate-400">Drop elements inside container</div>
          )}
        </div>
      )}

      {selected && !readOnly && (
        <div
          className="absolute -top-3 right-1 z-20 flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-1 py-0.5 shadow-md"
          onClick={(e) => e.stopPropagation()}
          onDragStart={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            title="Move up"
            className="rounded p-1 text-slate-600 hover:bg-slate-100"
            onClick={() => actions.onMoveOrder(el.id, -1)}
          >
            <ArrowUp size={12} />
          </button>
          <button
            type="button"
            title="Move down"
            className="rounded p-1 text-slate-600 hover:bg-slate-100"
            onClick={() => actions.onMoveOrder(el.id, 1)}
          >
            <ArrowDown size={12} />
          </button>
          <button
            type="button"
            title="Duplicate"
            className="rounded p-1 text-slate-600 hover:bg-slate-100"
            onClick={() => actions.onDuplicate(el.id)}
          >
            <Copy size={12} />
          </button>
          <button
            type="button"
            title="Delete"
            className="rounded p-1 text-rose-600 hover:bg-rose-50"
            onClick={() => actions.onDelete(el.id)}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

function conditionVisible(rule: Record<string, any>, ctx: Record<string, any>): boolean {
  const actual = getPath(ctx, String(rule.field ?? ''));
  const a = isBlank(actual) ? '' : formatValue(actual).toLowerCase();
  const expected = String(rule.value ?? '').trim().toLowerCase();
  switch (rule.operator) {
    case 'equals':
      return a === expected;
    case 'notEquals':
      return a !== expected;
    case 'contains':
      return a.includes(expected);
    case 'notContains':
      return !a.includes(expected);
    case 'notEmpty':
      return !isBlank(actual);
    case 'empty':
      return isBlank(actual);
    case 'gt':
      return Number(actual) > Number(rule.value);
    case 'gte':
      return Number(actual) >= Number(rule.value);
    case 'lt':
      return Number(actual) < Number(rule.value);
    case 'lte':
      return Number(actual) <= Number(rule.value);
    default:
      return true;
  }
}

const TEXT_BODY_TYPES = new Set([
  'heading',
  'subheading',
  'paragraph',
  'richText',
  'instructions',
  'notes',
]);

function ElementBody({
  el,
  ctx,
  sectionHint,
  signatureSeq,
  readOnly,
  actions,
}: {
  el: BmrElement;
  ctx: Record<string, any>;
  sectionHint?: string;
  signatureSeq?: SignatureSequence;
  readOnly?: boolean;
  actions: CanvasActions;
}) {
  const p = el.props ?? {};
  const type = el.type;
  const sop = (value: unknown, field = 'text', occurrenceOffset = 0) =>
    resolveBmrText(value, ctx, sectionHint, fieldSopSelections(p, field), occurrenceOffset);
  const style: React.CSSProperties = {
    fontFamily: p.fontFamily || undefined,
    fontSize: p.fontSize ? `${p.fontSize * 1.333}px` : undefined,
    fontWeight: p.bold ? 700 : undefined,
    fontStyle: p.italic ? 'italic' : undefined,
    textDecoration: p.underline ? 'underline' : undefined,
    textAlign: p.align || undefined,
    color: p.color || undefined,
  };
  const box: React.CSSProperties = {
    background: p.bg || undefined,
    border: p.borderWidth ? `${p.borderWidth}px solid ${p.borderColor || '#d5dee5'}` : undefined,
    padding: p.padding ? `${p.padding}px` : undefined,
  };

  let body: React.ReactNode = null;
  let sopField: string | null = null;
  let sopCount = 0;
  let sopSelection: SopSelectionInput = '';

  switch (type) {
    case 'heading':
      body = (
        <div style={{ ...style, color: p.color || '#0b4f6c', fontSize: `${(p.fontSize ?? 13.5) * 1.333}px` }} className="font-bold">
          {p.text ? sop(p.text) : 'Heading'}
        </div>
      );
      break;
    case 'subheading':
      body = (
        <div style={{ ...style, fontSize: `${(p.fontSize ?? 11) * 1.333}px` }} className="font-semibold">
          {p.text ? sop(p.text) : 'Subheading'}
        </div>
      );
      break;
    case 'paragraph':
      body = <div style={{ ...style, ...box }} className="whitespace-pre-wrap">{sop(p.text ?? '')}</div>;
      break;
    case 'richText':
      body = (
        <div
          style={{ ...style, ...box }}
          className="bmr-richtext [&_p]:my-0.5"
          dangerouslySetInnerHTML={{ __html: sop(p.text || '') }}
        />
      );
      break;
    case 'bulletList':
    case 'numberedList': {
      const selections = fieldSopSelections(p, 'items');
      let offset = 0;
      const items: string[] = Array.isArray(p.items)
        ? p.items.map((it: unknown) => {
            const raw = String(it ?? '');
            const resolved = resolveBmrText(raw, ctx, sectionHint, selections, offset);
            offset += countSopOccurrences(raw);
            return resolved;
          })
        : [];
      body = (
        <ul style={{ ...style, ...box }} className={`${type === 'bulletList' ? 'list-disc' : 'list-decimal'} pl-5`}>
          {items.map((it, i) => (
            <li key={i}>{it}</li>
          ))}
        </ul>
      );
      break;
    }
    case 'instructions':
      body = (
        <div
          className="whitespace-pre-wrap text-[11px] italic"
          style={{ background: p.bg || '#f3f7fa', border: `1px solid ${p.borderColor || '#d9e2ea'}`, color: p.color || '#3f4c57', padding: p.padding ?? 6, ...style }}
        >
          {p.text ? sop(p.text) : 'Instructions'}
        </div>
      );
      break;
    case 'notes':
      body = (
        <div
          className="whitespace-pre-wrap text-[11px] italic"
          style={{ background: p.bg || '#fff8e6', border: `1px solid ${p.borderColor || '#e8cf94'}`, color: p.color || '#6b4e16', padding: p.padding ?? 6, ...style }}
        >
          {p.text ? sop(p.text) : 'Note'}
        </div>
      );
      break;
    case 'divider':
      body = <div style={{ borderTop: `${p.borderWidth || 1}px solid ${p.borderColor || p.color || '#9fb0bd'}`, marginTop: 4, marginBottom: 4 }} />;
      break;
    case 'spacer':
      body = <div style={{ height: p.height ?? 14 }} />;
      break;
    case 'table':
      body = <TablePreview el={el} ctx={ctx} sectionHint={sectionHint} signatureSeq={signatureSeq} />;
      sopField = 'title';
      sopSelection = fieldSopSelections(p, 'title');
      sopCount = countSopOccurrences(p.title);
      break;
    case 'image':
    case 'imageCaption':
    case 'productLabel':
      body = <ImagePreview el={el} ctx={ctx} />;
      break;
    case 'imageGallery':
      body = <GalleryPreview el={el} ctx={ctx} />;
      break;
    case 'attachment':
    case 'pdfAttachment':
      body = <AttachmentPreview el={el} ctx={ctx} />;
      break;
    case 'qrCode':
    case 'barcode':
      body = <CodePreview el={el} ctx={ctx} />;
      break;
    case 'pageBreak':
      body = (
        <div className="flex items-center gap-2 py-2 text-[10px] font-medium uppercase tracking-wide text-slate-400">
          <span className="h-px flex-1 border-t border-dashed border-slate-400" />
          Page break
          <span className="h-px flex-1 border-t border-dashed border-slate-400" />
        </div>
      );
      break;
    default:
      if (FIELD_TYPES.has(type)) {
        body = <FieldPreview el={el} ctx={ctx} />;
        sopField = 'label';
        sopSelection = fieldSopSelections(p, 'label');
        sopCount = countSopOccurrences(p.label);
      } else if (SIGNATURE_TYPES.has(type)) {
        body = <SignaturePreview el={el} ctx={ctx} sectionHint={sectionHint} signatureSeq={signatureSeq} />;
        sopField = 'label';
        sopSelection = fieldSopSelections(p, 'label');
        sopCount = countSopOccurrences(p.label);
      } else {
        body = <div className="text-[11px] text-slate-400">[{type}]</div>;
      }
  }

  if (!sopField && TEXT_BODY_TYPES.has(type)) {
    sopField = 'text';
    sopSelection = fieldSopSelections(p, 'text');
    sopCount = countSopOccurrences(p.text);
  } else if (!sopField && (type === 'bulletList' || type === 'numberedList')) {
    sopField = 'items';
    sopSelection = fieldSopSelections(p, 'items');
    sopCount = Array.isArray(p.items)
      ? p.items.reduce((sum: number, it: unknown) => sum + countSopOccurrences(it), 0)
      : 0;
  }

  return (
    <>
      {body}
      {sopField && sopCount > 0 && (
        <InlineSopSelections
          count={sopCount}
          selections={selectionList(sopSelection, sopCount)}
          readOnly={readOnly}
          onChange={(next) => actions.onSetElementSopSelections?.(el.id, sopField as string, next)}
        />
      )}
    </>
  );
}

function FieldPreview({ el, ctx }: { el: BmrElement; ctx: Record<string, any> }) {
  const p = el.props ?? {};
  const type = el.type;
  const display = resolveField(el, ctx);
  const size = p.fontSize ?? 9.5;
  const label = String(resolveBmrText(p.label ?? '', ctx, undefined, fieldSopSelections(p, 'label'))).trim();
  const stacked = p.layout === 'stacked' || p.layout === 'boxed';
  const widthStyle: React.CSSProperties = { width: `${Math.min(100, Math.max(10, p.width ?? 100))}%` };
  const labelEl = label && (
    <span className="text-slate-600" style={{ fontSize: `${Math.max(8.5, size - 1.2) * 1.333}px` }}>
      {label}
      {p.required ? <span className="text-rose-600"> *</span> : null}
    </span>
  );
  const boxStyle: React.CSSProperties = {
    background: p.bg || undefined,
    border: p.borderWidth ? `${p.borderWidth}px solid ${p.borderColor || '#c3ced7'}` : undefined,
    padding: p.layout === 'boxed' ? 5 : undefined,
    width: p.layout === 'boxed' ? widthStyle.width : undefined,
  };
  const valueStyle: React.CSSProperties = {
    fontFamily: p.fontFamily || undefined,
    fontSize: `${size * 1.333}px`,
    fontWeight: p.bold ? 700 : undefined,
    fontStyle: p.italic ? 'italic' : undefined,
    color: p.color || '#14212b',
    textAlign: (p.align as React.CSSProperties['textAlign']) || undefined,
  };

  if (type === 'checkbox') {
    return (
      <div style={{ ...boxStyle, ...widthStyle }} className="flex items-center gap-1.5 text-[11px]">
        <span
          className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[2px] border ${
            display.checked ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-500 bg-white'
          }`}
        >
          {display.checked ? '✓' : ''}
        </span>
        <span style={valueStyle}>{label || 'Checkbox'}</span>
      </div>
    );
  }

  if (type === 'yesno' || type === 'passfail') {
    const opts = type === 'passfail' ? ['Pass', 'Fail'] : ['Yes', 'No'];
    const selected = display.hasValue ? (/pass|yes|true/i.test(display.text) ? 0 : 1) : -1;
    return (
      <div style={{ ...boxStyle, ...widthStyle }}>
        {stacked && labelEl && <div className="mb-0.5">{labelEl}</div>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1" style={valueStyle}>
          {!stacked && labelEl && <span style={{ fontSize: `${Math.max(8.5, size - 1.2) * 1.333}px`, color: '#5a6b76' }}>{labelEl}</span>}
          {opts.map((opt, i) => (
            <span key={opt} className="inline-flex items-center gap-1">
              <span
                className={`inline-flex h-3 w-3 items-center justify-center rounded-[2px] border ${
                  selected === i ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-500 bg-white'
                }`}
              >
                {selected === i ? '✓' : ''}
              </span>
              {opt}
            </span>
          ))}
        </div>
      </div>
    );
  }

  if (type === 'select' || type === 'radio') {
    const options: string[] = Array.isArray(p.options) ? p.options : [];
    return (
      <div style={{ ...boxStyle, ...widthStyle }}>
        {labelEl && <div className="mb-0.5">{labelEl}</div>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5" style={valueStyle}>
          {options.length > 0 ? (
            options.map((opt) => {
              const on = display.text.toLowerCase() === opt.toLowerCase();
              return (
                <span key={opt} className="inline-flex items-center gap-1">
                  <span className="text-[10px]">{type === 'radio' ? (on ? '(●)' : '( )') : on ? '☑' : '☐'}</span>
                  {opt}
                </span>
              );
            })
          ) : (
            <span className="text-slate-400">Add options in properties…</span>
          )}
        </div>
      </div>
    );
  }

  if (type === 'productInfo' || type === 'batchInfo') {
    return (
      <div style={{ ...boxStyle, ...widthStyle }} className="text-[11px]">
        {labelEl && <div className="text-slate-600">{labelEl}</div>}
        <div style={valueStyle} className="whitespace-pre-wrap">
          {display.hasValue ? display.text : <span className="text-slate-400 italic">Bind to product/batch data</span>}
        </div>
      </div>
    );
  }

  const isLong = type === 'textarea';
  return (
    <div style={{ ...boxStyle, ...widthStyle }} className="text-[11px]">
      {stacked ? (
        <>
          {labelEl && <div className="mb-0.5">{labelEl}</div>}
          <div style={valueStyle} className="whitespace-pre-wrap">
            {display.hasValue
              ? display.text
              : isLong
                ? Array.from({ length: p.rows ?? 3 }).map((_, i) => <div key={i} className="mb-1 h-px w-full bg-slate-200" />)
                : ' '}
          </div>
        </>
      ) : (
        <div className="flex items-end gap-1">
          {labelEl}
          <div
            style={valueStyle}
            className={`min-w-0 flex-1 whitespace-pre-wrap ${display.hasValue ? '' : 'border-b border-slate-400'}`}
          >
            {display.hasValue ? display.text : isLong ? ' ' : '\u00A0'}
          </div>
        </div>
      )}
    </div>
  );
}

function TablePreview({
  el,
  ctx,
  sectionHint,
  signatureSeq,
}: {
  el: BmrElement;
  ctx: Record<string, any>;
  sectionHint?: string;
  signatureSeq?: SignatureSequence;
}) {
  const p = el.props ?? {};
  const resolved = resolveTable(el, ctx);
  if (resolved.columns.length === 0) {
    return <div className="rounded border border-dashed border-slate-300 px-2 py-2 text-[11px] text-slate-400">Table has no columns</div>;
  }
  const hs = p.headerStyle ?? {};
  const fontSize = p.fontSize ?? 8.5;
  const pad = p.cellPadding ?? 4;
  const bw = p.borderWidth ?? 0.6;
  const borderColor = p.borderColor || '#7b8790';
  const headerMerged = new Set<number>();
  for (const m of resolved.headerMerges) for (let c = m.col + 1; c < m.col + m.colSpan; c += 1) headerMerged.add(c);
  const widthStyle = { width: `${Math.min(100, Math.max(10, p.width ?? 100))}%` };

  return (
    <div style={widthStyle}>
      {p.title && <div className="mb-1 text-[11.5px] font-bold text-slate-800">{resolveBmrText(p.title, ctx, sectionHint, fieldSopSelections(p, 'title'))}</div>}
      <table
        className="w-full table-fixed border-collapse"
        style={{ fontSize: `${fontSize * 1.333}px`, color: p.color || '#14212b' }}
      >
        <colgroup>
          {resolved.columns.map((c) => (
            <col key={c.id} style={{ width: `${c.width}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {resolved.columns.map((c, i) => {
              if (headerMerged.has(i)) return null;
              const merge = resolved.headerMerges.find((m) => m.col === i);
              const seqMap = signatureSeq?.columns[String(el.id)] ?? {};
              const seqNo = c.isRowNumber ? 0 : seqMap[c.id] ?? seqMap[c.key] ?? 0;
              const headerLabel = numberedSignatureLabel(seqNo, c.label);
              return (
                <th
                  key={c.id}
                  colSpan={merge?.colSpan}
                  className="align-middle"
                  style={{
                    background: hs.bg || '#e8eef3',
                    color: hs.color || '#14212b',
                    fontWeight: hs.bold !== false ? 700 : 400,
                    fontSize: `${(hs.fontSize ?? 8.5) * 1.333}px`,
                    border: `${bw}px solid ${borderColor}`,
                    padding: pad,
                    textAlign: (c.align as React.CSSProperties['textAlign']) || 'left',
                  }}
                >
                  {headerLabel}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {resolved.rows.map((row, r) => {
            const covered = new Set<number>();
            for (const m of resolved.merges) {
              if (m.row !== r) continue;
              for (let c = m.col + 1; c < m.col + m.colSpan; c += 1) covered.add(c);
            }
            return (
              <tr key={r} style={{ background: row.bg || undefined, color: row.color || undefined }}>
                {resolved.columns.map((c, ci) => {
                  if (covered.has(ci)) return null;
                  const merge = resolved.merges.find((m) => m.row === r && m.col === ci);
                  const cell = row.cells[ci];
                  return (
                    <td
                      key={c.id}
                      colSpan={merge?.colSpan}
                      style={{
                        border: `${bw}px solid ${borderColor}`,
                        padding: pad,
                        minHeight: p.minRowHeight ?? 20,
                        height: p.minRowHeight ?? 20,
                        background: cell?.bg || undefined,
                        color: cell?.color || undefined,
                        textAlign: (c.align as React.CSSProperties['textAlign']) || 'left',
                        verticalAlign: 'middle',
                        wordBreak: 'break-word',
                      }}
                    >
                      {c.isRowNumber ? (
                        cell?.text
                      ) : c.type === 'checkbox' ? (
                        <span className="inline-flex items-center gap-1">
                          <span
                            className={`inline-flex h-3 w-3 items-center justify-center rounded-[2px] border border-slate-500 ${
                              cell?.checked ? 'bg-sky-700 text-white' : 'bg-white'
                            }`}
                          >
                            {cell?.checked ? '✓' : ''}
                          </span>
                          {cell?.text && cell.text !== 'Yes' ? cell.text : ''}
                        </span>
                      ) : cell?.text ? (
                        <span className={c.type === 'signature' ? 'italic' : ''}>{cell.text}</span>
                      ) : c.options?.length ? (
                        <span className="text-[9px] text-slate-400">{c.options.slice(0, 4).join(' / ')}</span>
                      ) : (
                        '\u00A0'
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {resolved.rows.length === 0 && (
        <div className="mt-1 text-[10px] italic text-slate-400">Auto table source returned no rows — sample/preview data may be empty.</div>
      )}
    </div>
  );
}

function ImagePreview({ el, ctx }: { el: BmrElement; ctx: Record<string, any> }) {
  const p = el.props ?? {};
  let src = typeof p.src === 'string' ? p.src.trim() : '';
  if (!src) {
    // dynamic images bound to attachments
    const list: Array<Record<string, any>> = Array.isArray(ctx.attachments?.list) ? ctx.attachments.list : [];
    const first = list.find((a) => String(a.mimeType ?? '').startsWith('image/'));
    if (first?.url) src = String(first.url);
  }
  const width = `${Math.min(100, Math.max(10, p.width ?? 60))}%`;
  const align = p.align === 'center' ? 'mx-auto' : p.align === 'right' ? 'ml-auto' : '';
  return (
    <div style={{ width }} className={align}>
      {src ? (
        <img src={src} alt={p.caption || 'image'} className="block max-h-[260px] w-full object-contain" />
      ) : (
        <div className="flex h-24 w-full items-center justify-center rounded border border-slate-300 bg-slate-50 text-slate-400">
          <ImageIcon size={22} />
        </div>
      )}
      {p.caption && <div className="mt-1 text-center text-[10px] italic text-slate-600">{p.caption}</div>}
      {p.description && <div className="mt-0.5 text-center text-[9.5px] text-slate-500">{p.description}</div>}
    </div>
  );
}

function GalleryPreview({ el, ctx }: { el: BmrElement; ctx: Record<string, any> }) {
  const p = el.props ?? {};
  const cols = Math.max(1, Math.min(4, Number(p.columns ?? 2)));
  let items: Array<{ src?: string; caption?: string }> = Array.isArray(p.images) ? p.images : [];
  if (items.length === 0) {
    const att: Array<Record<string, any>> = Array.isArray(ctx.attachments?.list) ? ctx.attachments.list : [];
    items = att
      .filter((a) => String(a.mimeType ?? '').startsWith('image/'))
      .slice(0, Number(p.limit) || 8)
      .map((a) => ({ src: String(a.url || ''), caption: String(a.originalName ?? '') }));
  }
  return (
    <div>
      {p.caption && <div className="mb-1 text-[10px] italic text-slate-600">{p.caption}</div>}
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {items.map((it, i) => (
          <div key={i}>
            {it.src ? (
              <img src={it.src} alt={it.caption || `image ${i + 1}`} className="h-24 w-full rounded border border-slate-200 object-contain" />
            ) : (
              <div className="flex h-24 w-full flex-col items-center justify-center gap-1 rounded border border-dashed border-slate-300 bg-slate-50 text-[10px] text-slate-400">
                <ImageIcon size={18} />
                <span className="max-w-full truncate px-1">{it.caption || 'Image placeholder'}</span>
              </div>
            )}
            {it.caption && it.src && <div className="mt-0.5 truncate text-center text-[9px] italic text-slate-500">{it.caption}</div>}
          </div>
        ))}
        {items.length === 0 && (
          <div className="col-span-full rounded border border-dashed border-slate-300 py-4 text-center text-[10px] text-slate-400">
            Add images or bind to batch attachments
          </div>
        )}
      </div>
    </div>
  );
}

function AttachmentPreview({ el, ctx }: { el: BmrElement; ctx: Record<string, any> }) {
  const p = el.props ?? {};
  const pdfOnly = el.type === 'pdfAttachment' || p.filter === 'pdf';
  const filter: string = pdfOnly ? 'pdf' : String(p.filter ?? 'all');
  const all: Array<Record<string, any>> = Array.isArray(ctx.attachments?.list) ? ctx.attachments.list : [];
  const list = all
    .filter((a) => {
      const mime = String(a.mimeType ?? '');
      if (filter === 'pdf') return mime === 'application/pdf';
      if (filter === 'images') return mime.startsWith('image/');
      return true;
    })
    .slice(0, Number(p.limit) || 20);
  const title = p.title || (pdfOnly ? 'Attached PDF Documents' : 'Attachments');
  return (
    <div className="overflow-hidden rounded border border-slate-300">
      <div className="bg-[#eef2f5] px-2 py-1 text-[10.5px] font-bold text-[#0b4f6c]">{title}</div>
      {list.length === 0 ? (
        <div className="px-2 py-2 text-[10px] italic text-slate-400">{p.emptyText || 'No attachments recorded.'}</div>
      ) : (
        <ol className="divide-y divide-slate-100">
          {list.map((a, i) => (
            <li key={a.id ?? i} className="px-2 py-1 text-[10px]">
              <div className="font-medium text-slate-700">
                {i + 1}. {a.originalName ?? a.name ?? 'Attachment'}
              </div>
              <div className="text-[8.5px] italic text-slate-500">
                {[a.mimeType, a.stageSlug, a.createdAt].filter(Boolean).join('  |  ')}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function CodePreview({ el, ctx }: { el: BmrElement; ctx: Record<string, any> }) {
  const p = el.props ?? {};
  const isQr = el.type === 'qrCode';
  const binding = typeof p.binding === 'string' ? p.binding.trim() : '';
  const bound = binding ? getPath(ctx, binding) : undefined;
  const value = String(p.value || (isBlank(bound) ? '' : formatValue(bound)) || p.fallbackValue || '');
  const boxSize = isQr ? Math.max(48, (Number(p.size) || 24) * 3.2) : 0;
  const align = p.align === 'center' ? 'mx-auto' : p.align === 'right' ? 'ml-auto' : '';
  return (
    <div className={align} style={{ width: isQr ? boxSize : `${Math.min(100, p.width ?? 52)}%` }}>
      <div
        className="flex flex-col items-center justify-center gap-1 rounded border border-slate-300 bg-slate-50 text-slate-400"
        style={{ height: isQr ? boxSize : 56, width: isQr ? boxSize : '100%' }}
      >
        {isQr ? <QrIcon size={boxSize * 0.45} /> : <BarcodeIcon size={34} />}
        <span className="max-w-full truncate px-1 text-[9px]">{value || (isQr ? 'QR Code' : 'Barcode')}</span>
      </div>
      {p.caption && <div className="mt-0.5 text-center text-[9px] text-slate-500">{p.caption}</div>}
    </div>
  );
}

const SIG_DEFAULT_LABELS: Record<string, string> = {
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

function SignaturePreview({
  el,
  ctx,
  sectionHint,
  signatureSeq,
}: {
  el: BmrElement;
  ctx: Record<string, any>;
  sectionHint?: string;
  signatureSeq?: SignatureSequence;
}) {
  const p = el.props ?? {};
  const sig = resolveSignature(el, ctx);
  const compact = el.type === 'designation' || el.type === 'approvalDate';
  const baseLabel =
    String(resolveBmrText(p.label ?? '', ctx, sectionHint, fieldSopSelections(p, 'label'))).trim() ||
    sig.label ||
    SIG_DEFAULT_LABELS[el.type] ||
    'Signature';
  const label = compact ? baseLabel : numberedSignatureLabel(signatureSeq?.elements[el.id], baseLabel);
  const width = `${Math.min(100, Math.max(15, p.width ?? 100))}%`;
  if (compact) {
    const value = el.type === 'designation' ? sig.designation || sig.name : sig.signedAt;
    return (
      <div style={{ width }} className="text-[10.5px]">
        {value ? (
          <span className="text-slate-800">{value}</span>
        ) : (
          <span className="block border-b border-slate-400 pb-0.5 text-slate-400 italic">({label})</span>
        )}
      </div>
    );
  }
  return (
    <div
      style={{ width, background: p.bg || undefined, border: `${p.borderWidth ?? 0.8}px solid ${p.borderColor || '#9fb0bd'}` }}
      className="overflow-hidden rounded-[2px] text-[10.5px]"
    >
      <div
        className="px-2 py-1 text-[9.5px] font-bold uppercase tracking-wide"
        style={{ background: p.headerBg || '#eef2f5', color: p.headerColor || '#0b4f6c' }}
      >
        {label}
      </div>
      <div className="px-2 py-1.5">
        {sig.hasValue ? (
          <>
            <div className="font-bold text-slate-800">{sig.name || 'Signed'}</div>
            {(sig.designation || sig.employeeId) && (
              <div className="text-[9.5px] text-slate-600">{[sig.designation, sig.employeeId ? `(${sig.employeeId})` : ''].filter(Boolean).join(' ')}</div>
            )}
            <div className="text-[9px] text-slate-500">
              {[sig.signedAt, el.type === 'digitalSignature' && sig.method ? `e-Signature (${sig.method})` : ''].filter(Boolean).join('  |  ')}
            </div>
            {el.type === 'digitalSignature' && sig.statement && (
              <div className="mt-1 text-[9px] italic text-slate-500">“{sig.statement}”</div>
            )}
            {el.type !== 'digitalSignature' && p.showStatement === true && sig.statement && (
              <div className="mt-1 text-[9px] italic text-slate-500">{sig.statement}</div>
            )}
          </>
        ) : (
          <>
            <div className="mt-3 flex items-end gap-3">
              <div className="flex-1 border-b border-slate-400 pb-0.5 text-[8px] text-slate-500">Signature</div>
              <div className="w-16 border-b border-slate-400 pb-0.5 text-[8px] text-slate-500">Date</div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export { createElement, stripHtmlToText };
