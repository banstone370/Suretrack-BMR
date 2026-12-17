import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  Plus,
  Settings2,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import type { ApiResponse, Role, UserOption } from '../../types';
import {
  FIELD_ROLES,
  FIELD_TYPES,
  instructionHint,
  newCustomSection,
  parseLines,
  sectionDef,
  sectionLabel,
  type FieldType,
  type SectionFieldRow,
  type SectionLayout,
  type SectionRow,
} from './templateSections';

type DropPos = 'before' | 'after';

type DragState =
  | { kind: 'section'; from: number; over: number | null; pos: DropPos }
  | { kind: 'field'; section: number; from: number; over: number | null; pos: DropPos };

/**
 * Where an item should land after a drag, or null when the drop would not
 * change the order. `over` is the hovered row and `pos` the half of that row.
 */
function insertionIndex(from: number, over: number, pos: DropPos): number | null {
  if (over === from) return null;
  let boundary = pos === 'before' ? over : over + 1;
  if (from < boundary) boundary -= 1;
  if (boundary === from) return null;
  return boundary;
}

interface Props {
  sections: SectionRow[];
  onChange: (next: SectionRow[]) => void;
}

/**
 * Shared BMR section builder used by the template editor and the product
 * creation wizard. Sections and their columns can be reordered with a
 * pointer drag handle (mouse + touch) or with the up/down buttons.
 */
export function SectionsBuilder({ sections, onChange }: Props) {
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [drag, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const usersQuery = useQuery({
    queryKey: ['users', 'options'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<UserOption[]>>('/users/options');
      return data.data;
    },
  });
  const userOptions = usersQuery.data ?? [];

  function setDrag(next: DragState | null) {
    dragRef.current = next;
    setDragState(next);
  }

  /* ---------------------------------------------------------------- */
  /* Row updates                                                      */
  /* ---------------------------------------------------------------- */

  function updateRow(sectionIndex: number, patch: Partial<SectionRow>) {
    onChange(
      sections.map((row, i) => (i === sectionIndex ? { ...row, ...patch } : row)),
    );
  }

  function updateFieldRow(
    sectionIndex: number,
    fieldIndex: number,
    patch: Partial<SectionFieldRow>,
  ) {
    onChange(
      sections.map((row, i) =>
        i === sectionIndex
          ? {
              ...row,
              fields: row.fields.map((field, j) =>
                j === fieldIndex ? { ...field, ...patch } : field,
              ),
            }
          : row,
      ),
    );
  }

  function updateFieldList(
    sectionIndex: number,
    fieldIndex: number,
    key: 'roles' | 'users',
    update: (list: string[]) => string[],
  ) {
    onChange(
      sections.map((row, i) =>
        i === sectionIndex
          ? {
              ...row,
              fields: row.fields.map((field, j) => {
                if (j !== fieldIndex) return field;
                return { ...field, [key]: update(field[key]) };
              }),
            }
          : row,
      ),
    );
  }

  function toggleFieldRole(sectionIndex: number, fieldIndex: number, role: Role) {
    updateFieldList(sectionIndex, fieldIndex, 'roles', (roles) =>
      roles.includes(role) ? roles.filter((r) => r !== role) : [...roles, role],
    );
  }

  function setLabel(sectionIndex: number, key: string, value: string) {
    onChange(
      sections.map((row, i) =>
        i === sectionIndex ? { ...row, labels: { ...row.labels, [key]: value } } : row,
      ),
    );
  }

  function addColumn(sectionIndex: number) {
    onChange(
      sections.map((row, i) =>
        i === sectionIndex
          ? {
              ...row,
              fields: [
                ...row.fields,
                {
                  key: `col${row.fields.length + 1}_${Date.now()}`,
                  label: 'New column',
                  type: 'text' as FieldType,
                  options: '',
                  roles: [],
                  users: [],
                },
              ],
            }
          : row,
      ),
    );
  }

  function removeColumn(sectionIndex: number, fieldIndex: number) {
    onChange(
      sections.map((row, i) =>
        i === sectionIndex
          ? { ...row, fields: row.fields.filter((_, j) => j !== fieldIndex) }
          : row,
      ),
    );
  }

  function addSection() {
    const row = newCustomSection();
    setOpenSections((prev) => ({ ...prev, [row.key]: true }));
    onChange([...sections, row]);
  }

  function removeSection(sectionIndex: number) {
    onChange(sections.filter((_, i) => i !== sectionIndex));
  }

  function moveSection(from: number, to: number) {
    if (from === to || to < 0 || to >= sections.length || from < 0 || from >= sections.length) {
      return;
    }
    const next = [...sections];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  }

  function moveField(sectionIndex: number, from: number, to: number) {
    const fields = sections[sectionIndex]?.fields;
    if (!fields || from === to || to < 0 || to >= fields.length) return;
    const nextFields = [...fields];
    const [moved] = nextFields.splice(from, 1);
    nextFields.splice(to, 0, moved);
    onChange(sections.map((row, i) => (i === sectionIndex ? { ...row, fields: nextFields } : row)));
  }

  function toggleSectionOpen(key: string) {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  /* ---------------------------------------------------------------- */
  /* Pointer drag (mouse + touch)                                     */
  /* ---------------------------------------------------------------- */

  function capturePointer(e: ReactPointerEvent<HTMLButtonElement>) {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer capture is a progressive enhancement */
    }
  }

  function beginSectionDrag(e: ReactPointerEvent<HTMLButtonElement>, from: number) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (sections.length < 2) return;
    e.preventDefault();
    capturePointer(e);
    setDrag({ kind: 'section', from, over: null, pos: 'before' });
  }

  function moveSectionDrag(e: ReactPointerEvent<HTMLButtonElement>, from: number) {
    const current = dragRef.current;
    if (!current || current.kind !== 'section' || current.from !== from) return;
    const card = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>('[data-section-drop]');
    if (!card) {
      if (current.over !== null) setDrag({ ...current, over: null });
      return;
    }
    const over = Number(card.dataset.sectionDrop);
    if (!Number.isInteger(over) || over < 0 || over >= sections.length) return;
    const rect = card.getBoundingClientRect();
    const pos: DropPos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    if (current.over !== over || current.pos !== pos) {
      setDrag({ ...current, over, pos });
    }
  }

  function endSectionDrag(from: number) {
    const current = dragRef.current;
    setDrag(null);
    if (!current || current.kind !== 'section' || current.from !== from) return;
    if (current.over === null) return;
    const to = insertionIndex(current.from, current.over, current.pos);
    if (to !== null) moveSection(current.from, to);
  }

  function beginFieldDrag(
    e: ReactPointerEvent<HTMLButtonElement>,
    sectionIndex: number,
    from: number,
  ) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const count = sections[sectionIndex]?.fields.length ?? 0;
    if (count < 2) return;
    e.preventDefault();
    capturePointer(e);
    setDrag({ kind: 'field', section: sectionIndex, from, over: null, pos: 'before' });
  }

  function moveFieldDrag(
    e: ReactPointerEvent<HTMLButtonElement>,
    sectionIndex: number,
    from: number,
  ) {
    const current = dragRef.current;
    if (
      !current ||
      current.kind !== 'field' ||
      current.section !== sectionIndex ||
      current.from !== from
    ) {
      return;
    }
    const card = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>('[data-field-drop]');
    if (!card || card.dataset.fieldSection !== String(sectionIndex)) {
      if (current.over !== null) setDrag({ ...current, over: null });
      return;
    }
    const over = Number(card.dataset.fieldDrop);
    const count = sections[sectionIndex]?.fields.length ?? 0;
    if (!Number.isInteger(over) || over < 0 || over >= count) return;
    const rect = card.getBoundingClientRect();
    const pos: DropPos = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    if (current.over !== over || current.pos !== pos) {
      setDrag({ ...current, over, pos });
    }
  }

  function endFieldDrag(sectionIndex: number, from: number) {
    const current = dragRef.current;
    setDrag(null);
    if (!current || current.kind !== 'field' || current.section !== sectionIndex) return;
    if (current.from !== from || current.over === null) return;
    const to = insertionIndex(current.from, current.over, current.pos);
    if (to !== null) moveField(sectionIndex, current.from, to);
  }

  function cancelDrag() {
    setDrag(null);
  }

  /* ---------------------------------------------------------------- */
  /* Render                                                           */
  /* ---------------------------------------------------------------- */

  const smallInput =
    'w-full rounded-md border border-line bg-white px-2 py-1.5 text-xs outline-none ring-brand-800 focus:ring-2';
  const printedCount = sections.filter((row) => row.enabled).length;
  const isSectionDrag = drag?.kind === 'section';
  const isFieldDrag = drag?.kind === 'field';

  return (
    <div className={cn('space-y-3', drag && 'select-none')}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-xs text-muted">
          <span className="font-medium text-ink">
            {printedCount} of {sections.length}
          </span>{' '}
          printed in the PDF
        </p>
        <p className="flex items-center gap-1.5 text-[11px] text-muted">
          <GripVertical size={12} aria-hidden="true" />
          Drag the handle to reorder — mouse or touch
        </p>
      </div>

      <div className="space-y-3">
        {sections.map((row, index) => {
          const def = sectionDef(row.key);
          const expanded = Boolean(openSections[row.key]);
          const headingCount = parseLines(row.headings).length;
          const isDragging = isSectionDrag && drag.from === index;
          let sectionDropPos: DropPos | null = null;
          if (isSectionDrag && drag.over === index && drag.over !== null) {
            if (insertionIndex(drag.from, drag.over, drag.pos) !== null) {
              sectionDropPos = drag.pos;
            }
          }
          const fieldCount = row.fields.length;
          const summary = [
            row.layout === 'keyValue'
              ? 'Name & value layout'
              : `${fieldCount} column${fieldCount === 1 ? '' : 's'}`,
            headingCount > 0
              ? `${headingCount} extra heading${headingCount === 1 ? '' : 's'}`
              : null,
          ]
            .filter(Boolean)
            .join(' · ');

          return (
            <div
              key={row.key}
              data-section-drop={index}
              className={cn(
                'relative rounded-xl border bg-white shadow-sm transition-[box-shadow,border-color,opacity]',
                row.enabled ? 'border-line' : 'border-line/80 bg-brand-50/40',
                isDragging && 'z-10 opacity-60 shadow-lg ring-2 ring-brand-800/30',
                sectionDropPos && 'border-brand-800/40',
              )}
            >
              {sectionDropPos && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute inset-x-2 z-20 flex items-center',
                    sectionDropPos === 'before' ? '-top-[7px]' : '-bottom-[7px]',
                  )}
                >
                  <span className="h-2 w-2 rounded-full bg-brand-800" />
                  <span className="h-0.5 flex-1 rounded-full bg-brand-800" />
                </span>
              )}

              <div className="flex items-start gap-1 p-2 sm:items-center sm:gap-1.5 sm:p-2.5">
                <button
                  type="button"
                  onPointerDown={(e) => beginSectionDrag(e, index)}
                  onPointerMove={(e) => moveSectionDrag(e, index)}
                  onPointerUp={() => endSectionDrag(index)}
                  onPointerCancel={cancelDrag}
                  onLostPointerCapture={() => {
                    if (dragRef.current) cancelDrag();
                  }}
                  disabled={sections.length < 2}
                  className="flex h-10 w-8 shrink-0 touch-none select-none items-center justify-center rounded-lg text-muted hover:bg-brand-50 hover:text-ink active:cursor-grabbing active:bg-brand-50 disabled:cursor-default disabled:opacity-30 sm:h-8"
                  aria-label={`Drag ${sectionLabel(row.key)} to reorder`}
                  title="Drag to reorder"
                >
                  <GripVertical size={16} />
                </button>

                <label
                  className="flex h-10 w-7 shrink-0 cursor-pointer items-center justify-center sm:h-8"
                  title={row.enabled ? 'Printed in the BMR PDF' : 'Not printed'}
                >
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => updateRow(index, { enabled: e.target.checked })}
                    className="h-4 w-4 cursor-pointer accent-brand-800"
                    aria-label={`Print ${sectionLabel(row.key)}`}
                  />
                </label>

                <span
                  className={cn(
                    'flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md px-1 text-[11px] font-semibold tabular-nums',
                    row.enabled ? 'bg-brand-50 text-brand-900' : 'bg-slate-100 text-muted',
                  )}
                  aria-hidden="true"
                >
                  {index + 1}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      className={cn(
                        'truncate text-sm font-semibold',
                        row.enabled ? 'text-brand-950' : 'text-muted line-through',
                      )}
                    >
                      {row.custom
                        ? row.title.trim() || 'Custom section'
                        : sectionLabel(row.key)}
                    </span>
                    {row.custom && (
                      <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-800">
                        Custom
                      </span>
                    )}
                    {!row.enabled && (
                      <span className="text-[11px] font-medium text-muted">Not printed</span>
                    )}
                  </div>
                  {!expanded && <p className="mt-0.5 truncate text-[11px] text-muted">{summary}</p>}
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => moveSection(index, index - 1)}
                    disabled={index === 0}
                    className="flex h-8 w-7 items-center justify-center rounded text-muted hover:bg-brand-50 hover:text-ink disabled:pointer-events-none disabled:opacity-30 sm:w-8"
                    aria-label={`Move ${sectionLabel(row.key)} up`}
                    title="Move up"
                  >
                    <ChevronUp size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveSection(index, index + 1)}
                    disabled={index === sections.length - 1}
                    className="flex h-8 w-7 items-center justify-center rounded text-muted hover:bg-brand-50 hover:text-ink disabled:pointer-events-none disabled:opacity-30 sm:w-8"
                    aria-label={`Move ${sectionLabel(row.key)} down`}
                    title="Move down"
                  >
                    <ChevronDown size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleSectionOpen(row.key)}
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Collapse' : 'Expand'} ${sectionLabel(row.key)}`}
                    title={expanded ? 'Collapse section' : 'Edit section'}
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-lg border text-muted transition',
                      expanded
                        ? 'border-brand-800/30 bg-brand-50 text-brand-900'
                        : 'border-line hover:bg-brand-50',
                    )}
                  >
                    <ChevronDown
                      size={15}
                      className={cn('transition-transform', expanded && 'rotate-180')}
                    />
                  </button>
                  {row.custom && (
                    <button
                      type="button"
                      onClick={() => removeSection(index)}
                      className="flex h-8 w-7 items-center justify-center rounded text-danger hover:bg-red-50 sm:w-8"
                      aria-label={`Remove ${sectionLabel(row.key)}`}
                      title="Remove custom section"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              {expanded && (
                <div className="space-y-3 border-t border-line/70 px-3 pb-3 pt-3 sm:px-4 sm:pl-12">
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted">
                    Section heading in PDF
                    <input
                      value={row.title}
                      onChange={(e) => updateRow(index, { title: e.target.value })}
                      placeholder={def?.defaultTitle ?? 'Section heading'}
                      className={cn(smallInput, 'mt-1')}
                      aria-label={`Heading for ${sectionLabel(row.key)}`}
                    />
                  </label>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line/70 bg-brand-50/30 px-3 py-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      Print
                    </p>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={row.instructionHeadingEnabled}
                        onChange={(e) =>
                          updateRow(index, { instructionHeadingEnabled: e.target.checked })
                        }
                        className="accent-brand-800"
                        aria-label={`Print instruction heading for ${sectionLabel(row.key)}`}
                      />
                      Instruction heading
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={row.instructionsEnabled}
                        onChange={(e) =>
                          updateRow(index, { instructionsEnabled: e.target.checked })
                        }
                        className="accent-brand-800"
                        aria-label={`Print instructions for ${sectionLabel(row.key)}`}
                      />
                      Instructions
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={row.tableEnabled}
                        onChange={(e) => updateRow(index, { tableEnabled: e.target.checked })}
                        className="accent-brand-800"
                        aria-label={`Print table for ${sectionLabel(row.key)}`}
                      />
                      {row.layout === 'keyValue' ? 'Values' : 'Table'}
                    </label>
                  </div>

                  <div className="rounded-lg border border-line/70 bg-brand-50/30 px-3 py-2.5">
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted">
                      Extra headings (one per line)
                      <textarea
                        value={row.headings}
                        onChange={(e) => updateRow(index, { headings: e.target.value })}
                        rows={2}
                        placeholder="e.g. FOR BATCH SIZE 10X22"
                        className={cn(smallInput, 'mt-1')}
                        aria-label={`Extra headings for ${sectionLabel(row.key)}`}
                      />
                    </label>
                    <p className="mt-1 text-[11px] text-muted">
                      Printed centred and underlined under the section title.
                    </p>
                    {row.custom && (
                      <label className="mt-2 block text-[11px] font-semibold uppercase tracking-wide text-muted">
                        Layout
                        <select
                          value={row.layout}
                          onChange={(e) =>
                            updateRow(index, { layout: e.target.value as SectionLayout })
                          }
                          className={cn(smallInput, 'mt-1')}
                          aria-label={`Layout for ${sectionLabel(row.key)}`}
                        >
                          <option value="table">Table (columns)</option>
                          <option value="keyValue">Name &amp; value (two columns)</option>
                        </select>
                      </label>
                    )}
                  </div>

                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted">
                    Instruction heading
                    <input
                      value={row.instructionHeading}
                      onChange={(e) => updateRow(index, { instructionHeading: e.target.value })}
                      placeholder={def?.instructionHeading ?? 'GENERAL INSTRUCTIONS'}
                      className={cn(smallInput, 'mt-1')}
                      aria-label={`Instruction heading for ${sectionLabel(row.key)}`}
                    />
                  </label>
                  {row.key === 'MANUFACTURING' ? (
                    <p className="rounded-md bg-brand-50/60 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
                      Manufacturing instructions are edited in the “Manufacturing
                      (product-specific)” field below — this section prints them.
                    </p>
                  ) : (
                    <>
                      <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted">
                        Instructions (one per line)
                        <textarea
                          value={row.instructions}
                          onChange={(e) => updateRow(index, { instructions: e.target.value })}
                          rows={4}
                          placeholder="One instruction per line…"
                          className="mt-1 w-full rounded-md border border-line bg-white px-2.5 py-1.5 font-mono text-xs outline-none ring-brand-800 focus:ring-2"
                          aria-label={`Instructions for ${sectionLabel(row.key)}`}
                        />
                      </label>
                      <p className="text-[11px] text-muted">
                        {instructionHint(row.key, row.custom)}
                      </p>
                    </>
                  )}

                  <div className="rounded-lg border border-line/80 bg-brand-50/30 p-2.5 sm:p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-brand-900">
                        <Settings2 size={14} aria-hidden="true" />
                        Table columns, data types &amp; labels
                        <span className="font-normal text-muted">
                          ({fieldCount} column{fieldCount === 1 ? '' : 's'})
                        </span>
                      </p>
                      {(row.custom || row.fields.length === 0) && (
                        <button
                          type="button"
                          onClick={() => addColumn(index)}
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11px] font-medium hover:bg-brand-50"
                        >
                          <Plus size={12} /> Add column
                        </button>
                      )}
                    </div>

                    <label className="mt-3 block text-[11px] font-semibold uppercase tracking-wide text-muted">
                      Table heading
                      <input
                        value={row.tableHeading}
                        onChange={(e) => updateRow(index, { tableHeading: e.target.value })}
                        placeholder={def?.tableHeading ?? 'Optional table heading'}
                        className={cn(smallInput, 'mt-1')}
                        aria-label={`Table heading for ${sectionLabel(row.key)}`}
                      />
                    </label>

                    {usersQuery.isError && (
                      <p className="mt-2 text-[11px] text-danger">
                        Could not load the user list — the Users dropdown is empty.
                      </p>
                    )}

                    {row.fields.length === 0 ? (
                      <p className="mt-3 text-xs text-muted">
                        This section has no table. Add a column to create one.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                            Columns
                          </p>
                          {row.fields.length > 1 && (
                            <p className="flex items-center gap-1 text-[11px] text-muted">
                              <GripVertical size={11} aria-hidden="true" /> drag a column handle to
                              reorder
                            </p>
                          )}
                        </div>
                        {row.fields.map((field, fieldIndex) => {
                          const fieldDrag =
                            isFieldDrag && drag.kind === 'field' && drag.section === index
                              ? drag
                              : null;
                          const isFieldDragging = fieldDrag?.from === fieldIndex;
                          let fieldDropPos: DropPos | null = null;
                          if (
                            fieldDrag &&
                            fieldDrag.over === fieldIndex &&
                            fieldDrag.over !== null &&
                            insertionIndex(fieldDrag.from, fieldDrag.over, fieldDrag.pos) !== null
                          ) {
                            fieldDropPos = fieldDrag.pos;
                          }

                          return (
                            <div
                              key={`${row.key}-${field.key}-${fieldIndex}`}
                              data-field-drop={fieldIndex}
                              data-field-section={index}
                              className={cn(
                                'relative rounded-lg border bg-white p-2 transition-[box-shadow,border-color,opacity]',
                                'border-line/70',
                                isFieldDragging &&
                                  'z-10 opacity-60 shadow-md ring-2 ring-brand-800/30',
                                fieldDropPos && 'border-brand-800/40',
                              )}
                            >
                              {fieldDropPos && (
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    'pointer-events-none absolute inset-x-2 z-20 flex items-center',
                                    fieldDropPos === 'before' ? '-top-[5px]' : '-bottom-[5px]',
                                  )}
                                >
                                  <span className="h-1.5 w-1.5 rounded-full bg-brand-800" />
                                  <span className="h-0.5 flex-1 rounded-full bg-brand-800" />
                                </span>
                              )}

                              <div className="flex items-start gap-1.5">
                                <button
                                  type="button"
                                  onPointerDown={(e) => beginFieldDrag(e, index, fieldIndex)}
                                  onPointerMove={(e) =>
                                    moveFieldDrag(e, index, fieldIndex)
                                  }
                                  onPointerUp={() => endFieldDrag(index, fieldIndex)}
                                  onPointerCancel={cancelDrag}
                                  onLostPointerCapture={() => {
                                    if (dragRef.current) cancelDrag();
                                  }}
                                  disabled={row.fields.length < 2}
                                  className="mt-0.5 flex h-9 w-7 shrink-0 touch-none select-none items-center justify-center rounded-md text-muted hover:bg-brand-50 hover:text-ink active:cursor-grabbing active:bg-brand-50 disabled:cursor-default disabled:opacity-30"
                                  aria-label={`Drag column ${fieldIndex + 1} ${field.label || ''} to reorder`}
                                  title="Drag to reorder column"
                                >
                                  <GripVertical size={14} />
                                </button>

                                <div className="min-w-0 flex-1 space-y-2">
                                  <div className="grid gap-1.5 sm:grid-cols-[1.2fr_0.9fr]">
                                    <input
                                      value={field.label}
                                      onChange={(e) =>
                                        updateFieldRow(index, fieldIndex, {
                                          label: e.target.value,
                                        })
                                      }
                                      placeholder="Column name"
                                      className={smallInput}
                                      aria-label={`Column ${fieldIndex + 1} name`}
                                    />
                                    <select
                                      value={field.type}
                                      onChange={(e) =>
                                        updateFieldRow(index, fieldIndex, {
                                          type: e.target.value as FieldType,
                                        })
                                      }
                                      className={smallInput}
                                      aria-label={`Column ${fieldIndex + 1} data type`}
                                    >
                                      {FIELD_TYPES.map((type) => (
                                        <option key={type.value} value={type.value}>
                                          {type.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted">
                                    Known values (one per line) — choices for dropdowns,
                                    suggestions otherwise
                                    <textarea
                                      value={field.options}
                                      onChange={(e) =>
                                        updateFieldRow(index, fieldIndex, {
                                          options: e.target.value,
                                        })
                                      }
                                      rows={2}
                                      placeholder="e.g. PASS / FAIL / NA"
                                      className="mt-1 w-full rounded-md border border-line px-2 py-1.5 font-mono text-xs outline-none ring-brand-800 focus:ring-2"
                                      aria-label={`Column ${fieldIndex + 1} known values`}
                                    />
                                  </label>

                                  <div className="grid gap-2 sm:grid-cols-2">
                                    <div>
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                                        Roles allowed to edit
                                      </p>
                                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                                        {FIELD_ROLES.map((role) => (
                                          <label
                                            key={role}
                                            className="flex items-center gap-1 text-xs"
                                          >
                                            <input
                                              type="checkbox"
                                              checked={field.roles.includes(role)}
                                              onChange={() =>
                                                toggleFieldRole(index, fieldIndex, role)
                                              }
                                              className="accent-brand-800"
                                              aria-label={`Column ${fieldIndex + 1} role ${role}`}
                                            />
                                            {role}
                                          </label>
                                        ))}
                                      </div>
                                    </div>

                                    <div>
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                                        Users allowed to edit
                                      </p>
                                      <select
                                        value=""
                                        onChange={(e) => {
                                          const userId = e.target.value;
                                          if (!userId) return;
                                          updateFieldList(
                                            index,
                                            fieldIndex,
                                            'users',
                                            (users) =>
                                              users.includes(userId)
                                                ? users
                                                : [...users, userId],
                                          );
                                        }}
                                        className={cn(smallInput, 'mt-1')}
                                        aria-label={`Column ${fieldIndex + 1} authorized users`}
                                      >
                                        <option value="" disabled>
                                          {usersQuery.isPending ? 'Loading users…' : 'Add user…'}
                                        </option>
                                        {userOptions
                                          .filter((user) => !field.users.includes(user.id))
                                          .map((user) => (
                                            <option key={user.id} value={user.id}>
                                              {user.name} ({user.role})
                                            </option>
                                          ))}
                                      </select>
                                      {field.users.length > 0 && (
                                        <div className="mt-1.5 flex flex-wrap gap-1">
                                          {field.users.map((userId) => {
                                            const user = userOptions.find(
                                              (option) => option.id === userId,
                                            );
                                            return (
                                              <span
                                                key={userId}
                                                className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-0.5 pl-2 pr-1 text-[11px] text-brand-900"
                                              >
                                                {user
                                                  ? `${user.name} (${user.role})`
                                                  : 'Unknown user'}
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    updateFieldList(
                                                      index,
                                                      fieldIndex,
                                                      'users',
                                                      (users) =>
                                                        users.filter((id) => id !== userId),
                                                    )
                                                  }
                                                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted hover:bg-white hover:text-danger"
                                                  aria-label={`Remove ${user?.name ?? 'user'} from column ${fieldIndex + 1}`}
                                                >
                                                  ×
                                                </button>
                                              </span>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex shrink-0 flex-col items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      moveField(index, fieldIndex, fieldIndex - 1)
                                    }
                                    disabled={fieldIndex === 0}
                                    className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-brand-50 hover:text-ink disabled:pointer-events-none disabled:opacity-30"
                                    aria-label={`Move column ${fieldIndex + 1} up`}
                                    title="Move column up"
                                  >
                                    <ChevronUp size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      moveField(index, fieldIndex, fieldIndex + 1)
                                    }
                                    disabled={fieldIndex === row.fields.length - 1}
                                    className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-brand-50 hover:text-ink disabled:pointer-events-none disabled:opacity-30"
                                    aria-label={`Move column ${fieldIndex + 1} down`}
                                    title="Move column down"
                                  >
                                    <ChevronDown size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeColumn(index, fieldIndex)}
                                    disabled={!row.custom && row.fields.length <= 1}
                                    className="flex h-7 w-7 items-center justify-center rounded text-danger hover:bg-red-50 disabled:pointer-events-none disabled:opacity-30"
                                    aria-label={`Remove column ${fieldIndex + 1}`}
                                    title="Remove column"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {def?.labels && def.labels.length > 0 && (
                      <div className="mt-4 border-t border-line/70 pt-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                          Fill-in labels
                        </p>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          {def.labels.map((item) => (
                            <label key={item.key} className="text-xs text-muted">
                              {item.label}
                              <input
                                value={row.labels[item.key] ?? ''}
                                onChange={(e) => setLabel(index, item.key, e.target.value)}
                                placeholder={item.key}
                                className={cn(smallInput, 'mt-1')}
                              />
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={addSection}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-brand-800/40 bg-brand-50/40 px-3 py-2.5 text-sm font-medium text-brand-900 hover:bg-brand-50 sm:w-auto"
      >
        <Plus size={15} /> Add section
      </button>
    </div>
  );
}
