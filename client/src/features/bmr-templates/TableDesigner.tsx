import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ALIGN_OPTIONS, COLUMN_TYPES, DATA_BINDINGS, TABLE_KINDS, tableColumns, uid } from './definitions';

interface TableDesignerProps {
  props: Record<string, any>;
  onChange: (patch: Record<string, any>) => void;
  /** Section sign-off roles available for explicit signature column mapping. */
  roles?: Array<{ id: string; label: string; userId?: string }>;
}

const inputCls =
  'w-full rounded-md border border-line bg-white px-2 py-1 text-xs text-ink outline-none focus:border-accent-500 focus:ring-1 focus:ring-accent-300';
const labelCls = 'block text-[10px] font-medium uppercase tracking-wide text-muted';

const SEP = '\u0000';

export function parseOptions(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Keeps the raw draft text locally so typing a comma or a trailing newline is
 * not swallowed by the array round-trip. The parsed options are still stored
 * in the template on every keystroke.
 */
function OptionsEditor({
  columnKey,
  value,
  onChange,
}: {
  columnKey: string;
  value: string[];
  onChange: (options: string[]) => void;
}) {
  const [text, setText] = useState(() => value.join('\n'));
  const prevKey = useRef(columnKey);
  const parentJoined = value.join(SEP);

  useEffect(() => {
    if (prevKey.current !== columnKey) {
      prevKey.current = columnKey;
      setText(value.join('\n'));
      return;
    }
    if (parseOptions(text).join(SEP) !== parentJoined) {
      setText(value.join('\n'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columnKey, parentJoined]);

  return (
    <textarea
      className={inputCls}
      rows={3}
      placeholder={'One option per line, or separate with commas'}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseOptions(e.target.value));
      }}
    />
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

export function TableDesigner({ props, onChange, roles = [] }: TableDesignerProps) {
  const columns: Array<Record<string, any>> = Array.isArray(props.columns) ? props.columns : [];
  const merges: Array<Record<string, any>> = Array.isArray(props.merges) ? props.merges : [];
  const formats: Array<Record<string, any>> = Array.isArray(props.conditionalFormats) ? props.conditionalFormats : [];
  const hs = props.headerStyle ?? { bg: '#e8eef3', color: '#14212b', bold: true, fontSize: 8.5 };
  const tableBindings = DATA_BINDINGS.filter((b) => b.group === 'Stage data' || b.group === 'Attachments');

  const patchColumn = (index: number, patch: Record<string, any>) => {
    const next = columns.map((c, i) => (i === index ? { ...c, ...patch } : c));
    onChange({ columns: next });
  };
  const moveColumn = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[index], next[target]] = [next[target], next[index]];
    onChange({ columns: next });
  };
  const duplicateColumn = (index: number) => {
    const copy = { ...JSON.parse(JSON.stringify(columns[index])), id: uid('col'), key: `${columns[index].key}_copy` };
    const next = [...columns.slice(0, index + 1), copy, ...columns.slice(index + 1)];
    onChange({ columns: next });
  };
  const removeColumn = (index: number) => {
    const next = columns.filter((_, i) => i !== index);
    onChange({ columns: next });
  };
  const addColumn = () => {
    const n = columns.length + 1;
    const next = [
      ...columns,
      {
        id: uid('col'),
        key: `column_${n}`,
        label: `Column ${n}`,
        type: 'text',
        width: 20,
        align: 'left',
        binding: '',
        options: [],
        formula: '',
        required: false,
        defaultValue: '',
      },
    ];
    onChange({ columns: next });
  };

  const changeKind = (kind: string) => {
    onChange({
      tableKind: kind,
      columns: tableColumns(kind),
      merges: [],
      conditionalFormats: [],
      dataSource:
        kind === 'inspection'
          ? 'manual'
          : kind === 'materialConsumption'
            ? 'stages.rawMaterialConsumption.lines'
            : kind === 'manufacturing'
              ? 'stages.manufacturing.steps'
              : props.dataSource === 'manual'
                ? 'manual'
                : props.dataSource,
    });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Table preset">
          <select className={inputCls} value={props.tableKind ?? 'dynamic'} onChange={(e) => changeKind(e.target.value)}>
            {TABLE_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Width (%)">
          <input
            type="number"
            min={10}
            max={100}
            className={inputCls}
            value={props.width ?? 100}
            onChange={(e) => onChange({ width: Math.max(10, Math.min(100, Number(e.target.value) || 100)) })}
          />
        </Field>
      </div>
      <Field label="Table title">
        <input
          className={inputCls}
          value={props.title ?? ''}
          placeholder="e.g. Table 1 – Raw Material Consumption"
          onChange={(e) => onChange({ title: e.target.value })}
        />
      </Field>
      <Field label="Data source">
        <input
          className={inputCls}
          list="bmr-table-sources"
          value={props.dataSource ?? 'manual'}
          placeholder="manual or stages.rawMaterialConsumption.lines"
          onChange={(e) => onChange({ dataSource: e.target.value || 'manual' })}
        />
        <datalist id="bmr-table-sources">
          <option value="manual">manual entry</option>
          {tableBindings.map((b) => (
            <option key={b.value} value={b.value}>
              {b.label}
            </option>
          ))}
        </datalist>
        <p className="text-[10px] text-muted">
          “manual” renders blank rows for batch-time entry. A binding path auto-fills rows from stage/process data.
        </p>
      </Field>
      <div className="rounded-lg border border-line bg-surface/60 p-2.5 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Add rows from column">
            <select
              className={inputCls}
              value={props.rowsFromColumn ?? ''}
              onChange={(e) => onChange({ rowsFromColumn: e.target.value })}
            >
              <option value="">None — use blank rows</option>
              {columns.map((c) => (
                <option key={c.id ?? c.key} value={c.key ?? c.id}>
                  {c.label || c.key}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Blank rows (manual)">
            <input
              type="number"
              min={0}
              max={400}
              className={inputCls}
              value={props.rows ?? 4}
              onChange={(e) => onChange({ rows: Math.max(0, Math.min(400, Number(e.target.value) || 0)) })}
            />
          </Field>
        </div>
        <p className="text-[10px] text-muted">
          Choosing a column adds one row per option / default-value line of that column (for fixed process or test lists).
          For a text column, enter one value per line in its Default value; for a dropdown, each option becomes a row.
          Leave as None to start with the blank-row count instead.
        </p>
        <Field label="Min row height (pt)">
          <input
            type="number"
            min={8}
            max={200}
            className={inputCls}
            value={props.minRowHeight ?? 22}
            onChange={(e) => onChange({ minRowHeight: Number(e.target.value) || 20 })}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={props.repeatHeader !== false} onChange={(e) => onChange({ repeatHeader: e.target.checked })} />
          Repeat header on each page
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={props.showRowNumbers === true} onChange={(e) => onChange({ showRowNumbers: e.target.checked })} />
          Auto Sr. No. column
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={props.lockRows === true} onChange={(e) => onChange({ lockRows: e.target.checked })} />
          Lock row count in batch
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={props.repeatable !== false} onChange={(e) => onChange({ repeatable: e.target.checked })} />
          Repeatable records
        </label>
      </div>
      {props.showRowNumbers === true && (
        <div className="grid grid-cols-3 gap-2">
          <Field label="Sr. column label">
            <input
              className={inputCls}
              value={props.rowNumberLabel ?? '#'}
              onChange={(e) => onChange({ rowNumberLabel: e.target.value })}
            />
          </Field>
          <Field label="Number format">
            <select
              className={inputCls}
              value={props.rowNumberFormat ?? 'plain'}
              onChange={(e) => onChange({ rowNumberFormat: e.target.value })}
            >
              <option value="plain">1, 2, 3</option>
              <option value="padded">01, 02, 03</option>
              <option value="paddedDot">01., 02., 03.</option>
            </select>
          </Field>
          <Field label="Sr. column width (%)">
            <input
              type="number"
              min={2}
              max={30}
              className={inputCls}
              value={props.rowNumberWidth ?? 5}
              onChange={(e) => onChange({ rowNumberWidth: Math.max(2, Math.min(30, Number(e.target.value) || 5)) })}
            />
          </Field>
        </div>
      )}

      {/* Header & borders */}
      <div className="rounded-lg border border-line p-2.5 space-y-2">
        <p className="text-[11px] font-semibold text-ink">Header & borders</p>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Header background">
            <input type="color" className="h-7 w-full rounded border border-line bg-white" value={hs.bg || '#e8eef3'} onChange={(e) => onChange({ headerStyle: { ...hs, bg: e.target.value } })} />
          </Field>
          <Field label="Header text">
            <input type="color" className="h-7 w-full rounded border border-line bg-white" value={hs.color || '#14212b'} onChange={(e) => onChange({ headerStyle: { ...hs, color: e.target.value } })} />
          </Field>
          <Field label="Header font size">
            <input type="number" step={0.5} min={5} max={24} className={inputCls} value={hs.fontSize ?? 8.5} onChange={(e) => onChange({ headerStyle: { ...hs, fontSize: Number(e.target.value) || 8.5 } })} />
          </Field>
          <Field label="Body font size">
            <input type="number" step={0.5} min={5} max={24} className={inputCls} value={props.fontSize ?? 8.5} onChange={(e) => onChange({ fontSize: Number(e.target.value) || 8.5 })} />
          </Field>
          <Field label="Border colour">
            <input type="color" className="h-7 w-full rounded border border-line bg-white" value={props.borderColor || '#7b8790'} onChange={(e) => onChange({ borderColor: e.target.value })} />
          </Field>
          <Field label="Border width">
            <input type="number" step={0.1} min={0} max={6} className={inputCls} value={props.borderWidth ?? 0.6} onChange={(e) => onChange({ borderWidth: Number(e.target.value) })} />
          </Field>
          <Field label="Cell padding">
            <input type="number" min={0} max={24} className={inputCls} value={props.cellPadding ?? 4} onChange={(e) => onChange({ cellPadding: Number(e.target.value) || 0 })} />
          </Field>
          <Field label="Body text colour">
            <input type="color" className="h-7 w-full rounded border border-line bg-white" value={props.color || '#14212b'} onChange={(e) => onChange({ color: e.target.value })} />
          </Field>
        </div>
        <label className="flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={hs.bold !== false} onChange={(e) => onChange({ headerStyle: { ...hs, bold: e.target.checked } })} />
          Bold header text
        </label>
      </div>

      {/* Columns */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold text-ink">Columns ({columns.length})</p>
          <button type="button" onClick={addColumn} className="inline-flex items-center gap-1 rounded-md bg-accent-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-accent-700">
            <Plus size={12} /> Add column
          </button>
        </div>
        {columns.map((c, i) => (
          <div key={c.id ?? i} className="rounded-lg border border-line bg-surface/60 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-700">Column {i + 1}</span>
              <div className="flex items-center gap-0.5">
                <button type="button" title="Move left" onClick={() => moveColumn(i, -1)} className="rounded p-1 text-slate-500 hover:bg-white"><ArrowUp size={12} /></button>
                <button type="button" title="Move right" onClick={() => moveColumn(i, 1)} className="rounded p-1 text-slate-500 hover:bg-white"><ArrowDown size={12} /></button>
                <button type="button" title="Duplicate column" onClick={() => duplicateColumn(i)} className="rounded p-1 text-slate-500 hover:bg-white"><Copy size={12} /></button>
                <button type="button" title="Delete column" onClick={() => removeColumn(i)} className="rounded p-1 text-rose-600 hover:bg-rose-50"><Trash2 size={12} /></button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Label">
                <input className={inputCls} value={c.label ?? ''} onChange={(e) => patchColumn(i, { label: e.target.value })} />
              </Field>
              <Field label="Key">
                <input className={inputCls} value={c.key ?? ''} onChange={(e) => patchColumn(i, { key: e.target.value })} />
              </Field>
              <Field label="Type">
                <select className={inputCls} value={c.type ?? 'text'} onChange={(e) => patchColumn(i, { type: e.target.value })}>
                  {COLUMN_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </Field>
              <Field label="Width (%)">
                <input type="number" min={1} max={100} className={inputCls} value={c.width ?? 10} onChange={(e) => patchColumn(i, { width: Number(e.target.value) || 10 })} />
              </Field>
              <Field label="Align">
                <select className={inputCls} value={c.align ?? 'left'} onChange={(e) => patchColumn(i, { align: e.target.value })}>
                  {ALIGN_OPTIONS.map((a) => (
                    <option key={a.value} value={a.value}>{a.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Row field binding">
                <input className={inputCls} value={c.binding ?? ''} placeholder="e.g. rawMaterialName" onChange={(e) => patchColumn(i, { binding: e.target.value })} />
              </Field>
              <Field label="Sign-off role">
                <select
                  className={inputCls}
                  value={c.signatureRole ?? ''}
                  onChange={(e) => patchColumn(i, { signatureRole: e.target.value })}
                >
                  <option value="">Auto (match key/label)</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                      {roles.filter((x) => x.label.trim().toLowerCase() === r.label.trim().toLowerCase()).length > 1
                        ? ` (${r.id})`
                        : ''}
                    </option>
                  ))}
                  {c.signatureRole && !roles.some((r) => r.id === c.signatureRole) && (
                    <option value={c.signatureRole}>{c.signatureRole}</option>
                  )}
                </select>
              </Field>
            </div>
            {(c.type === 'select' || c.type === 'dropdown') && (
              <Field label="Options (one per line, or comma separated)">
                <OptionsEditor
                  columnKey={String(c.id ?? c.key ?? i)}
                  value={Array.isArray(c.options) ? c.options.map(String) : []}
                  onChange={(options) => patchColumn(i, { options })}
                />
                <p className="text-[10px] text-muted">
                  Each option becomes a selectable value. If this column is used in “Add rows from column”, each option
                  also generates one row.
                </p>
              </Field>
            )}
            {c.type === 'calculated' && (
              <Field label="Formula (use {field} tokens, e.g. {qty} * {rate})">
                <input className={inputCls} value={c.formula ?? ''} onChange={(e) => patchColumn(i, { formula: e.target.value })} />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Field label="Default value">
                {c.type === 'text' || c.type === 'textarea' ? (
                  <textarea
                    className={inputCls}
                    rows={3}
                    placeholder="Use one line per row when used with Add rows from column"
                    value={c.defaultValue ?? ''}
                    onChange={(e) => patchColumn(i, { defaultValue: e.target.value })}
                  />
                ) : (
                  <input
                    className={inputCls}
                    value={c.defaultValue ?? ''}
                    onChange={(e) => patchColumn(i, { defaultValue: e.target.value })}
                  />
                )}
              </Field>
              <label className="flex items-end gap-1.5 pb-1 text-xs">
                <input type="checkbox" checked={c.required === true} onChange={(e) => patchColumn(i, { required: e.target.checked })} />
                Required
              </label>
            </div>
          </div>
        ))}
        {columns.length === 0 && <p className="text-[11px] text-muted">No columns yet — add at least one column.</p>}
      </div>

      {/* Merges */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold text-ink">Cell merges ({merges.length})</p>
          <button
            type="button"
            onClick={() => onChange({ merges: [...merges, { row: -1, col: 0, colSpan: 2 }] })}
            className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-slate-600 hover:bg-surface"
          >
            <Plus size={12} /> Add merge
          </button>
        </div>
        <p className="text-[10px] text-muted">
          Row <b>-1</b> merges header cells; row 0+ merges body cells. Column index is 0-based among the designed columns (the automatic “#” row-number column is not counted).
        </p>
        {merges.map((m, i) => (
          <div key={i} className="flex items-end gap-1.5">
            <Field label="Row">
              <input type="number" min={-1} className={`${inputCls} w-16`} value={m.row ?? -1} onChange={(e) => onChange({ merges: merges.map((x, xi) => (xi === i ? { ...x, row: Number(e.target.value) } : x)) })} />
            </Field>
            <Field label="Col">
              <input type="number" min={0} className={`${inputCls} w-14`} value={m.col ?? 0} onChange={(e) => onChange({ merges: merges.map((x, xi) => (xi === i ? { ...x, col: Number(e.target.value) } : x)) })} />
            </Field>
            <Field label="Span">
              <input type="number" min={2} className={`${inputCls} w-14`} value={m.colSpan ?? 2} onChange={(e) => onChange({ merges: merges.map((x, xi) => (xi === i ? { ...x, colSpan: Math.max(2, Number(e.target.value) || 2) } : x)) })} />
            </Field>
            <button type="button" onClick={() => onChange({ merges: merges.filter((_, xi) => xi !== i) })} className="mb-1 rounded p-1 text-rose-600 hover:bg-rose-50">
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>

      {/* Conditional formats */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold text-ink">Conditional formatting ({formats.length})</p>
          <button
            type="button"
            onClick={() => onChange({ conditionalFormats: [...formats, { column: '__row', operator: 'equals', value: 'FAIL', bg: '#fde8e8', color: '#b42318' }] })}
            className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-slate-600 hover:bg-surface"
          >
            <Plus size={12} /> Add rule
          </button>
        </div>
        {formats.map((r, i) => (
          <div key={i} className="grid grid-cols-2 gap-1.5 rounded-lg border border-line bg-surface/60 p-2">
            <Field label="Column">
              <select className={inputCls} value={r.column ?? '__row'} onChange={(e) => onChange({ conditionalFormats: formats.map((x, xi) => (xi === i ? { ...x, column: e.target.value } : x)) })}>
                <option value="__row">Whole row</option>
                {columns.map((c) => (
                  <option key={c.id} value={c.key}>{c.label || c.key}</option>
                ))}
              </select>
            </Field>
            <Field label="Operator">
              <select className={inputCls} value={r.operator ?? 'equals'} onChange={(e) => onChange({ conditionalFormats: formats.map((x, xi) => (xi === i ? { ...x, operator: e.target.value } : x)) })}>
                {['equals', 'notEquals', 'contains', 'notEmpty', 'gt', 'gte', 'lt', 'lte'].map((op) => (
                  <option key={op} value={op}>{op}</option>
                ))}
              </select>
            </Field>
            <Field label="Value">
              <input className={inputCls} value={r.value ?? ''} onChange={(e) => onChange({ conditionalFormats: formats.map((x, xi) => (xi === i ? { ...x, value: e.target.value } : x)) })} />
            </Field>
            <div className="grid grid-cols-2 gap-1.5">
              <Field label="Background">
                <input type="color" className="h-7 w-full rounded border border-line bg-white" value={r.bg || '#ffffff'} onChange={(e) => onChange({ conditionalFormats: formats.map((x, xi) => (xi === i ? { ...x, bg: e.target.value } : x)) })} />
              </Field>
              <Field label="Text">
                <input type="color" className="h-7 w-full rounded border border-line bg-white" value={r.color || '#14212b'} onChange={(e) => onChange({ conditionalFormats: formats.map((x, xi) => (xi === i ? { ...x, color: e.target.value } : x)) })} />
              </Field>
            </div>
            <div className="col-span-2 flex justify-end">
              <button type="button" onClick={() => onChange({ conditionalFormats: formats.filter((_, xi) => xi !== i) })} className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50">
                <Trash2 size={12} /> Remove rule
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
