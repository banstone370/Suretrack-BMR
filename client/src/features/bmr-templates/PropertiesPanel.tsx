import { ChevronDown, Copy, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api } from '../../lib/api';
import type { ApiResponse, UserOption } from '../../types';
import { ALIGN_OPTIONS, DATA_BINDINGS, FONT_FAMILIES } from './definitions';
import { TableDesigner } from './TableDesigner';
import type { BmrDocument, BmrSection, BmrSignRole, BmrElement } from './types';

export type BuilderSelection =
  | { kind: 'doc' }
  | { kind: 'section'; id: string }
  | { kind: 'element'; id: string };

export interface TemplateMeta {
  name: string;
  description: string;
  docId: string;
  issueNo: string;
  effectiveDate: string;
}

interface PropertiesPanelProps {
  doc: BmrDocument;
  meta: TemplateMeta;
  selection: BuilderSelection;
  selectedSection: BmrSection | null;
  selectedElement: BmrElement | null;
  readOnly: boolean;
  onChangeDocument: (next: BmrDocument) => void;
  onChangeMeta: (patch: Partial<TemplateMeta>) => void;
  onChangeSection: (next: BmrSection) => void;
  onChangeElement: (next: BmrElement) => void;
  onUploadImage: (file: File) => Promise<string>;
}

const inputCls =
  'w-full rounded-md border border-line bg-white px-2 py-1 text-xs text-ink outline-none focus:border-accent-500 focus:ring-1 focus:ring-accent-300 disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'block text-[10px] font-medium uppercase tracking-wide text-muted';

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className={labelCls}>{label}</span>
      {children}
      {hint && <span className="block text-[10px] text-muted">{hint}</span>}
    </label>
  );
}

function Group({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-600 hover:bg-surface"
      >
        {title}
        <span className="text-[10px] text-slate-400">{open ? '▾' : '▸'}</span>
      </button>
      {open && <div className="space-y-2.5 px-3 pb-3">{children}</div>}
    </div>
  );
}

function Color({ value, onChange, fallback }: { value?: string; onChange: (v: string) => void; fallback: string }) {
  return (
    <div className="flex items-center gap-1">
      <input type="color" className="h-7 w-9 shrink-0 rounded border border-line bg-white" value={value || fallback} onChange={(e) => onChange(e.target.value)} />
      <input className={inputCls} value={value ?? ''} placeholder={fallback} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function ImageUploadButton({
  label,
  onUpload,
  onDone,
}: {
  label: string;
  onUpload: (file: File) => Promise<string>;
  onDone: (url: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div>
      <input
        ref={ref}
        type="file"
        accept="image/png,image/jpeg"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          setError('');
          try {
            const url = await onUpload(file);
            onDone(url);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Upload failed');
          } finally {
            setBusy(false);
          }
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => ref.current?.click()}
        className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-surface disabled:opacity-60"
      >
        <ImagePlus size={13} /> {busy ? 'Uploading…' : label}
      </button>
      {error && <p className="mt-1 text-[10px] text-rose-600">{error}</p>}
    </div>
  );
}

export function PropertiesPanel(props: PropertiesPanelProps) {
  const { selection, selectedSection, selectedElement } = props;
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line bg-surface/60 px-3 py-2.5">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-accent-700">Properties</p>
        <p className="mt-0.5 truncate text-xs font-medium text-ink">
          {selection.kind === 'element' && selectedElement
            ? `${selectedElement.type} · ${selectedElement.id}`
            : selection.kind === 'section' && selectedSection
              ? `Section · ${selectedSection.title || selectedSection.key}`
              : 'Document & Template settings'}
        </p>
      </div>
      <div className="flex-1 overflow-y-auto">
        {props.readOnly && (
          <div className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
            Read-only: you don’t have template management permission or this template is archived.
          </div>
        )}
        {selection.kind === 'element' && selectedElement ? (
          <ElementProperties {...props} element={selectedElement} />
        ) : selection.kind === 'section' && selectedSection ? (
          <SectionProperties {...props} section={selectedSection} />
        ) : (
          <DocumentProperties {...props} />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Document & template meta
// ---------------------------------------------------------------------------

function DocumentProperties({ doc, meta, readOnly, onChangeDocument, onChangeMeta, onUploadImage }: PropertiesPanelProps) {
  const page = doc.page;
  const header = doc.header ?? {};
  const footer = doc.footer ?? {};
  const setPage = (patch: Record<string, any>) => onChangeDocument({ ...doc, page: { ...page, ...patch } });
  const setMargins = (patch: Record<string, number>) =>
    onChangeDocument({ ...doc, page: { ...page, margins: { ...page.margins, ...patch } } });
  const setHeader = (patch: Record<string, any>) => onChangeDocument({ ...doc, header: { ...header, ...patch } });
  const setFooter = (patch: Record<string, any>) => onChangeDocument({ ...doc, footer: { ...footer, ...patch } });
  const settings = doc.settings ?? {};
  const setSettings = (patch: Record<string, any>) =>
    onChangeDocument({ ...doc, settings: { ...settings, ...patch } });

  return (
    <fieldset disabled={readOnly} className="min-w-0">
      <Group title="Template information">
        <Field label="Template name">
          <input className={inputCls} value={meta.name} onChange={(e) => onChangeMeta({ name: e.target.value })} />
        </Field>
        <Field label="Description">
          <textarea className={inputCls} rows={2} value={meta.description} onChange={(e) => onChangeMeta({ description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Document ID">
            <input className={inputCls} value={meta.docId} placeholder="ST/BMR/001" onChange={(e) => onChangeMeta({ docId: e.target.value })} />
          </Field>
          <Field label="Issue No.">
            <input className={inputCls} value={meta.issueNo} onChange={(e) => onChangeMeta({ issueNo: e.target.value })} />
          </Field>
          <Field label="Revision">
            <input className={inputCls} disabled value={`Rev ${doc ? meta.issueNo && '—' : ''}`} />
          </Field>
          <Field label="Effective date">
            <input type="date" className={inputCls} value={meta.effectiveDate} onChange={(e) => onChangeMeta({ effectiveDate: e.target.value })} />
          </Field>
        </div>
        <p className="text-[10px] text-muted">Revision number is controlled by the server and increments automatically when a published/approved template is edited.</p>
      </Group>

      <Group title="Page setup">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Orientation">
            <select className={inputCls} value={page.orientation} onChange={(e) => setPage({ orientation: e.target.value })}>
              <option value="portrait">Portrait (A4)</option>
              <option value="landscape">Landscape (A4)</option>
            </select>
          </Field>
          <Field label="Page background">
            <Color value={page.background} fallback="#ffffff" onChange={(v) => setPage({ background: v })} />
          </Field>
        </div>
        <p className="text-[10px] font-medium uppercase tracking-wide text-muted">Margins (mm)</p>
        <div className="grid grid-cols-4 gap-1.5">
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <Field key={side} label={side}>
              <input
                type="number"
                min={5}
                max={80}
                className={inputCls}
                value={page.margins[side]}
                onChange={(e) => setMargins({ [side]: Math.max(0, Number(e.target.value) || 0) })}
              />
            </Field>
          ))}
        </div>
      </Group>

      <Group title="Repeating header">
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={header.show !== false} onChange={(e) => setHeader({ show: e.target.checked })} />
          Show document header on every page
        </label>
        <Field label="Company name">
          <input className={inputCls} value={header.companyName ?? ''} onChange={(e) => setHeader({ companyName: e.target.value })} />
        </Field>
        <Field label="Company address">
          <input className={inputCls} value={header.companyAddress ?? ''} onChange={(e) => setHeader({ companyAddress: e.target.value })} />
        </Field>
        <Field label="Document title">
          <input className={inputCls} value={header.title ?? ''} onChange={(e) => setHeader({ title: e.target.value })} />
        </Field>
        <Field label="Accent colour">
          <Color value={header.accentColor} fallback="#0b4f6c" onChange={(v) => setHeader({ accentColor: v })} />
        </Field>
        <Field label="Logo">
          <div className="space-y-1.5">
            {header.logoUrl && <img src={header.logoUrl} alt="logo" className="h-12 rounded border border-line bg-white object-contain p-1" />}
            <div className="flex flex-wrap items-center gap-1.5">
              <ImageUploadButton label={header.logoUrl ? 'Replace logo' : 'Upload logo'} onUpload={onUploadImage} onDone={(url) => setHeader({ logoUrl: url })} />
              {header.logoUrl && (
                <button type="button" onClick={() => setHeader({ logoUrl: '' })} className="rounded-md border border-line px-2 py-1.5 text-[11px] text-slate-600 hover:bg-surface">
                  Remove
                </button>
              )}
            </div>
          </div>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Logo width (mm)">
            <input type="number" min={4} max={80} className={inputCls} value={header.logoWidth ?? 16} onChange={(e) => setHeader({ logoWidth: Number(e.target.value) || 16 })} />
          </Field>
          <Field label="Logo height (mm)">
            <input type="number" min={4} max={80} className={inputCls} value={header.logoHeight ?? 16} onChange={(e) => setHeader({ logoHeight: Number(e.target.value) || 16 })} />
          </Field>
          <Field label="Logo align">
            <select className={inputCls} value={header.logoAlign ?? 'left'} onChange={(e) => setHeader({ logoAlign: e.target.value })}>
              {ALIGN_OPTIONS.map((a) => (
                <option key={a.value} value={a.value}>{a.label}</option>
              ))}
            </select>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={header.showMeta !== false} onChange={(e) => setHeader({ showMeta: e.target.checked })} />
          Show doc no. / issue / revision / effective date strip
        </label>
        {header.showMeta !== false && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Doc label">
              <input className={inputCls} value={header.docLabel ?? ''} onChange={(e) => setHeader({ docLabel: e.target.value })} />
            </Field>
            <Field label="Issue label">
              <input className={inputCls} value={header.issueLabel ?? ''} onChange={(e) => setHeader({ issueLabel: e.target.value })} />
            </Field>
            <Field label="Revision label">
              <input className={inputCls} value={header.revisionLabel ?? ''} onChange={(e) => setHeader({ revisionLabel: e.target.value })} />
            </Field>
            <Field label="Effective label">
              <input className={inputCls} value={header.effectiveLabel ?? ''} onChange={(e) => setHeader({ effectiveLabel: e.target.value })} />
            </Field>
          </div>
        )}
      </Group>

      <Group title="Repeating footer">
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={footer.show !== false} onChange={(e) => setFooter({ show: e.target.checked })} />
          Show footer on every page
        </label>
        <Field label="Left text">
          <input className={inputCls} value={footer.leftText ?? ''} placeholder="e.g. CONFIDENTIAL" onChange={(e) => setFooter({ leftText: e.target.value })} />
        </Field>
        <Field label="Center text">
          <input className={inputCls} value={footer.centerText ?? ''} onChange={(e) => setFooter({ centerText: e.target.value })} />
        </Field>
        <Field label="Right text">
          <input className={inputCls} value={footer.rightText ?? ''} placeholder="e.g. Controlled Copy" onChange={(e) => setFooter({ rightText: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={footer.showPageNumbers !== false} onChange={(e) => setFooter({ showPageNumbers: e.target.checked })} />
          Show dynamic page numbers
        </label>
        <Field label="Page number format" hint="Use {page} and {pages}, e.g. Page {page} of {pages}">
          <input className={inputCls} value={footer.pageNumberFormat ?? 'Page {page} of {pages}'} onChange={(e) => setFooter({ pageNumberFormat: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={footer.signoffEnabled === true}
            onChange={(e) => setFooter({ signoffEnabled: e.target.checked })}
          />
          Show fixed sign-off band at the bottom of every page
        </label>
        {footer.signoffEnabled === true && (
          <div className="space-y-2 rounded-lg border border-line bg-surface/40 p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Sign-off band labels</span>
              <button
                type="button"
                disabled={((footer.signoffLabels as string[] | undefined) ?? ['PRODUCTION ENGG', 'QUALITY ANALYSIS']).length >= 4}
                onClick={() => {
                  const current = Array.isArray(footer.signoffLabels) && footer.signoffLabels.length > 0
                    ? [...footer.signoffLabels]
                    : ['PRODUCTION ENGG', 'QUALITY ANALYSIS'];
                  setFooter({ signoffLabels: [...current, 'Additional Sign-Off'] });
                }}
                className="inline-flex items-center gap-1 rounded border border-line bg-white px-1.5 py-1 text-[10px] font-medium text-slate-600 hover:bg-surface disabled:opacity-40"
              >
                <Plus size={11} /> Add label
              </button>
            </div>
            {(Array.isArray(footer.signoffLabels) && footer.signoffLabels.length > 0
              ? (footer.signoffLabels as string[])
              : ['PRODUCTION ENGG', 'QUALITY ANALYSIS']
            ).map((label, i, arr) => (
              <div key={i} className="flex items-center gap-1.5">
                <input
                  className={inputCls}
                  value={label}
                  placeholder="e.g. VERIFIED BY"
                  onChange={(e) => {
                    const next = [...arr];
                    next[i] = e.target.value;
                    setFooter({ signoffLabels: next });
                  }}
                />
                <button
                  type="button"
                  title="Remove label"
                  disabled={arr.length <= 1}
                  onClick={() => setFooter({ signoffLabels: arr.filter((_, idx) => idx !== i) })}
                  className="rounded border border-line bg-white p-1 text-slate-500 hover:bg-surface disabled:opacity-40"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
            <Field label="Sign-off band height (mm)">
              <input
                type="number"
                min={10}
                max={60}
                className={inputCls}
                value={footer.signoffHeight ?? 20}
                onChange={(e) => setFooter({ signoffHeight: Math.max(10, Math.min(60, Number(e.target.value) || 20)) })}
              />
            </Field>
            <p className="text-[10px] text-muted">
              The band repeats on every page; body content automatically stops above it.
            </p>
          </div>
        )}
      </Group>

      <Group title="Batch filling options">
        <label className="flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={settings.etoStockEnabled === true}
            onChange={(e) => setSettings({ etoStockEnabled: e.target.checked })}
          />
          <span>
            Enable ETO cartridge batch selection and stock tracking
            <span className="mt-1 block text-[10px] text-muted">
              When enabled, ETO/sterilization sections in this template let batch entry select an ETO cartridge batch.
              Selecting a batch reserves 1 stock unit and updates the ETO inventory ledger.
            </span>
          </span>
        </label>
      </Group>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Section properties
// ---------------------------------------------------------------------------

const SIGN_ROLE_PRESETS: BmrSignRole[] = [
  { id: 'DONE_BY', label: 'Done By', userId: '' },
  { id: 'CHECKED_BY', label: 'Checked By', userId: '' },
  { id: 'VERIFIED_BY', label: 'Verified By', userId: '' },
  { id: 'APPROVED_BY', label: 'Approved By', userId: '' },
  { id: 'AUTHORIZED_BY', label: 'Authorized By', userId: '' },
  { id: 'ISSUED_BY', label: 'Issued By', userId: '' },
  { id: 'REVIEWED_BY', label: 'Reviewed By', userId: '' },
];

function SectionProperties({ selectedSection, readOnly, onChangeSection }: PropertiesPanelProps & { section: BmrSection }) {
  const s = selectedSection;
  const usersQuery = useQuery({
    queryKey: ['users', 'options'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<UserOption[]>>('/users/options');
      return data.data;
    },
    staleTime: 5 * 60 * 1000,
  });
  if (!s) return null;
  const patch = (p: Partial<BmrSection>) => onChangeSection({ ...s, ...p });
  const cond = s.condition ?? { field: '', operator: 'equals', value: '' };
  const users = usersQuery.data ?? [];
  const signatureMode = s.signatureMode ?? 'BOTH';
  const roles: BmrSignRole[] = (() => {
    if (Array.isArray(s.signRoles) && s.signRoles.length > 0) return s.signRoles;
    if (signatureMode === 'DONE_BY') {
      return [{ id: 'DONE_BY', label: 'Done By', userId: s.doneByUserId ?? '' }];
    }
    if (signatureMode === 'CHECKED_BY') {
      return [{ id: 'CHECKED_BY', label: 'Checked By', userId: s.checkedByUserId ?? '' }];
    }
    return [
      { id: 'DONE_BY', label: 'Done By', userId: s.doneByUserId ?? '' },
      { id: 'CHECKED_BY', label: 'Checked By', userId: s.checkedByUserId ?? '' },
    ];
  })();
  const patchRoles = (next: BmrSignRole[]) => {
    const done = next.find((r) => r.id === 'DONE_BY')?.userId ?? '';
    const checked = next.find((r) => r.id === 'CHECKED_BY')?.userId ?? '';
    const nextMode: 'DONE_BY' | 'CHECKED_BY' | 'BOTH' =
      next.length === 1 && next[0].id === 'DONE_BY'
        ? 'DONE_BY'
        : next.length === 1 && next[0].id === 'CHECKED_BY'
          ? 'CHECKED_BY'
          : 'BOTH';
    patch({
      signRoles: next,
      signatureMode: nextMode,
      doneByUserId: done,
      checkedByUserId: checked,
    });
  };
  const addRole = () => {
    const used = new Set(roles.map((r) => r.id));
    let n = roles.length + 1;
    let id = `CUSTOM_ROLE_${n}`;
    while (used.has(id)) {
      n += 1;
      id = `CUSTOM_ROLE_${n}`;
    }
    patchRoles([...roles, { id, label: 'New Sign-Off Role', userId: '' }]);
  };
  const moveRole = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= roles.length) return;
    const next = [...roles];
    [next[index], next[target]] = [next[target], next[index]];
    patchRoles(next);
  };
  const duplicateRole = (index: number) => {
    if (roles.length >= 12) return;
    const source = roles[index];
    const used = new Set(roles.map((r) => r.id));
    const base = source.id.replace(/_\d+$/, '') || 'CUSTOM_ROLE';
    let n = 2;
    let id = `${base}_${n}`;
    while (used.has(id)) {
      n += 1;
      id = `${base}_${n}`;
    }
    const copy: BmrSignRole = { id, label: source.label, userId: '' };
    const next = [...roles.slice(0, index + 1), copy, ...roles.slice(index + 1)];
    patchRoles(next);
  };

  const userOptionLabel = (u: UserOption) =>
    `${u.name} (${u.employeeId}${u.role ? ` - ${u.role.replace(/_/g, ' ')}` : ''})`;
  const presetIds = new Set(SIGN_ROLE_PRESETS.map((r) => r.id));
  const roleOptions: BmrSignRole[] = [
    ...SIGN_ROLE_PRESETS,
    ...roles.filter((r) => !presetIds.has(r.id)),
  ];
  const allRolesSelected =
    roleOptions.length > 0 && roleOptions.every((o) => roles.some((r) => r.id === o.id));
  const toggleRequiredRole = (option: BmrSignRole) => {
    if (roles.some((r) => r.id === option.id)) {
      if (roles.length <= 1) return;
      patchRoles(roles.filter((r) => r.id !== option.id));
      return;
    }
    if (roles.length >= 12) return;
    patchRoles([...roles, { id: option.id, label: option.label, userId: '' }]);
  };
  const toggleAllRequiredRoles = () => {
    if (allRolesSelected) {
      patchRoles(roles.slice(0, 1));
      return;
    }
    const next = [...roles];
    for (const option of roleOptions) {
      if (next.length >= 12) break;
      if (!next.some((r) => r.id === option.id)) {
        next.push({ id: option.id, label: option.label, userId: '' });
      }
    }
    patchRoles(next);
  };
  const requiredSummary = roles.map((r) => r.label || r.id).join(', ');
  return (
    <fieldset disabled={readOnly} className="min-w-0">
      <Group title="Section">
        <Field label="Section title">
          <input className={inputCls} value={s.title} onChange={(e) => patch({ title: e.target.value })} />
        </Field>
        <Field label="Section key">
          <input className={inputCls} value={s.key} onChange={(e) => patch({ key: e.target.value })} />
        </Field>
        <Field label="Instructions (shown below heading)">
          <textarea className={inputCls} rows={3} value={s.instructions ?? ''} onChange={(e) => patch({ instructions: e.target.value })} />
        </Field>
        {hasSopPlaceholder(s.instructions ?? '') && (
          <SopSourcePicker
            value={s.sopSelection}
            onChange={(v) => patch({ sopSelection: v })}
          />
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={s.hidden === true} onChange={(e) => patch({ hidden: e.target.checked })} />
            Hide section in PDF
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={s.pageBreakBefore === true} onChange={(e) => patch({ pageBreakBefore: e.target.checked })} />
            Start on new page
          </label>
        </div>
      </Group>
      <Group title="Sign-off workflow">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] text-muted">
            Ordered sign-off roles. Each role signs after all preceding roles; defaults are inherited by new batches
            and can be overridden per batch.
          </p>
          <button
            type="button"
            onClick={addRole}
            disabled={roles.length >= 12}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-surface disabled:opacity-40"
          >
            <Plus size={11} /> Add sign-off role
          </button>
        </div>
        <Field
          label="Required signatures"
          hint="Select one, multiple, or all roles required to sign this section."
        >
          <details className="relative">
            <summary
              className={`${inputCls} flex cursor-pointer list-none items-center justify-between gap-1`}
            >
              <span className="truncate">{requiredSummary || 'Select required signatures'}</span>
              <ChevronDown size={12} className="shrink-0 text-slate-400" />
            </summary>
            <div className="absolute z-30 mt-1 w-full rounded-lg border border-line bg-white p-1.5 shadow-lg">
              <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-surface">
                <input
                  type="checkbox"
                  checked={allRolesSelected}
                  onChange={toggleAllRequiredRoles}
                />
                Select all
              </label>
              <div className="my-1 border-t border-line" />
              <div className="max-h-56 space-y-0.5 overflow-y-auto">
                {roleOptions.map((option) => {
                  const selected = roles.some((r) => r.id === option.id);
                  const isPreset = presetIds.has(option.id);
                  return (
                    <label
                      key={option.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-surface"
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={(selected && roles.length <= 1) || (!selected && roles.length >= 12)}
                        onChange={() => toggleRequiredRole(option)}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {option.label}
                        {!isPreset ? ` (${option.id})` : ''}
                      </span>
                      {!isPreset ? (
                        <span className="text-[9px] uppercase tracking-wide text-muted">Custom</span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </div>
          </details>
        </Field>
        <div className="space-y-2">
          {roles.map((role, index) => (
            <div key={role.id} className="space-y-1.5 rounded-lg border border-line bg-surface/40 p-2">
              <div className="flex items-center gap-1.5">
                <span className="w-4 shrink-0 text-center text-[10px] font-semibold text-muted">{index + 1}</span>
                <span className="sr-only">{role.id}</span>
                <input
                  className={inputCls}
                  value={role.label}
                  placeholder="e.g. Verified By"
                  onChange={(e) => {
                    const next = roles.map((r) => (r.id === role.id ? { ...r, label: e.target.value } : r));
                    patchRoles(next);
                  }}
                />
                <button
                  type="button"
                  title="Duplicate role"
                  disabled={roles.length >= 12}
                  onClick={() => duplicateRole(index)}
                  className="rounded border border-line bg-white p-1 text-slate-500 hover:bg-surface disabled:opacity-30"
                >
                  <Copy size={11} />
                </button>
                <button
                  type="button"
                  title="Move up"
                  disabled={index === 0}
                  onClick={() => moveRole(index, -1)}
                  className="rounded border border-line bg-white px-1.5 py-1 text-[10px] text-slate-600 hover:bg-surface disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  title="Move down"
                  disabled={index === roles.length - 1}
                  onClick={() => moveRole(index, 1)}
                  className="rounded border border-line bg-white px-1.5 py-1 text-[10px] text-slate-600 hover:bg-surface disabled:opacity-30"
                >
                  ↓
                </button>
                <button
                  type="button"
                  title="Remove role"
                  disabled={roles.length <= 1}
                  onClick={() => patchRoles(roles.filter((r) => r.id !== role.id))}
                  className="rounded border border-line bg-white p-1 text-slate-500 hover:bg-surface disabled:opacity-30"
                >
                  <Trash2 size={11} />
                </button>
              </div>
              <label className="flex items-center gap-2 pl-5 text-[10px] text-muted">
                <span className="shrink-0">Default signer</span>
                <select
                  className={inputCls}
                  value={role.userId ?? ''}
                  onChange={(e) => {
                    const next = roles.map((r) =>
                      r.id === role.id ? { ...r, userId: e.target.value } : r,
                    );
                    patchRoles(next);
                  }}
                >
                  <option value="">Unassigned (admin assigns / signs)</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {userOptionLabel(u)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ))}
        </div>
        {roles.length > 1 ? (
          <p className="text-[10px] text-muted">
            {roles.map((r) => r.label || 'Sign-Off').join(' → ')}. The first role fills the section and e-signs first;
            later roles review read-only entries and can sign or throw the section back to the first role. Mandatory
            fields block signing until completed.
          </p>
        ) : (
          <p className="text-[10px] text-muted">
            Only the {roles[0]?.label || 'Sign-Off'} e-signature is required to complete this section. Mandatory fields
            block signing until completed.
          </p>
        )}
      </Group>
      <Group title="Appearance">
        <Field label="Background">
          <Color value={s.background} fallback="#ffffff" onChange={(v) => patch({ background: v })} />
        </Field>
        <Field label="Padding (mm)">
          <input type="number" min={0} max={40} className={inputCls} value={s.padding ?? 0} onChange={(e) => patch({ padding: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
      </Group>
      <Group title="Conditional visibility">
        <p className="text-[10px] text-muted">Show this section only when batch/product data matches the rule. Leave field empty to always show.</p>
        <Field label="Field (binding path)">
          <input className={inputCls} list="bmr-section-cond" value={cond.field} placeholder="e.g. batch.status" onChange={(e) => patch({ condition: { ...cond, field: e.target.value } })} />
          <datalist id="bmr-section-cond">
            {DATA_BINDINGS.map((b) => (
              <option key={b.value} value={b.value}>{b.label}</option>
            ))}
          </datalist>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Operator">
            <select className={inputCls} value={cond.operator} onChange={(e) => patch({ condition: { ...cond, operator: e.target.value } })}>
              {['equals', 'notEquals', 'contains', 'notContains', 'notEmpty', 'empty', 'gt', 'gte', 'lt', 'lte'].map((op) => (
                <option key={op} value={op}>{op}</option>
              ))}
            </select>
          </Field>
          <Field label="Value">
            <input className={inputCls} value={cond.value ?? ''} onChange={(e) => patch({ condition: { ...cond, value: e.target.value } })} />
          </Field>
        </div>
      </Group>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Element properties
// ---------------------------------------------------------------------------

function BindingInput({ value, onChange, listId, placeholder }: { value?: string; onChange: (v: string) => void; listId: string; placeholder?: string }) {
  const known = DATA_BINDINGS.some((b) => b.value === value);
  const groups = Array.from(new Set(DATA_BINDINGS.map((b) => b.group)));
  return (
    <div className="space-y-1.5">
      <select
        className={inputCls}
        value={known ? (value ?? '') : value ? '__custom' : ''}
        onChange={(e) => onChange(e.target.value === '__custom' ? '' : e.target.value)}
      >
        <option value="">(none – manual / static)</option>
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {DATA_BINDINGS.filter((b) => b.group === g).map((b) => (
              <option key={b.value} value={b.value}>{b.label} — {b.value}</option>
            ))}
          </optgroup>
        ))}
        <option value="__custom">Custom path…</option>
      </select>
      <input
        className={inputCls}
        list={listId}
        value={value ?? ''}
        placeholder={placeholder || 'Custom binding path, e.g. stages.manufacturing.status'}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {DATA_BINDINGS.map((b) => (
          <option key={b.value} value={b.value}>{b.label}</option>
        ))}
      </datalist>
    </div>
  );
}

interface SopOptionRecord {
  _id: string;
  sopNo: string;
  title: string;
  version: string;
  status?: string;
  description?: string;
  sections?: Array<{ title: string; content: string }>;
}

function hasSopPlaceholder(value: unknown): boolean {
  return /\{\s*data_sop\s*\}/i.test(String(value ?? ''));
}

function SopSourcePicker({
  value,
  onChange,
  label = 'SOP source for {data_sop}',
}: {
  value?: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  const sopsQuery = useQuery({
    queryKey: ['sops'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<SopOptionRecord[]>>('/sops');
      return data.data;
    },
    staleTime: 60 * 1000,
  });
  const sops = sopsQuery.data ?? [];
  const picked = String(value ?? '');
  const known = sops.some(
    (sop) =>
      picked === sop.sopNo ||
      (sop.sections ?? []).some((section) => picked === (section.content || section.title)),
  );
  return (
    <Field
      label={label}
      hint="Fetched from SOPs and their sections. Choose a source to replace {data_sop} in this content, or leave Auto to match the section/line context."
    >
      <select
        className={inputCls}
        value={picked}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Auto — match from section / line context</option>
        {sops.map((sop) => (
          <optgroup
            key={sop._id}
            label={`${sop.sopNo} — ${sop.title} (v${sop.version}${sop.status ? `, ${sop.status}` : ''})`}
          >
            <option value={sop.sopNo}>{sop.sopNo} — {sop.title}</option>
            {(sop.sections ?? []).map((section, idx) => {
              const sectionValue = section.content || section.title;
              return (
                <option key={`${sop._id}-${idx}`} value={sectionValue}>
                  {sop.sopNo} › {section.title}
                </option>
              );
            })}
          </optgroup>
        ))}
        {picked && !known && <option value={picked}>{picked}</option>}
      </select>
      {sopsQuery.isError && (
        <span className="mt-1 block text-[10px] text-danger">Could not load SOPs from the server.</span>
      )}
    </Field>
  );
}

function ElementProperties({ element, selectedSection, readOnly, onChangeElement, onUploadImage }: PropertiesPanelProps & { element: BmrElement }) {
  const el = element;
  const p = el.props ?? {};
  const sectionRoles: BmrSignRole[] = (() => {
    const s = selectedSection;
    if (!s) return [];
    if (Array.isArray(s.signRoles) && s.signRoles.length > 0) return s.signRoles;
    const mode = s.signatureMode ?? 'BOTH';
    if (mode === 'DONE_BY') return [{ id: 'DONE_BY', label: 'Done By', userId: s.doneByUserId ?? '' }];
    if (mode === 'CHECKED_BY') return [{ id: 'CHECKED_BY', label: 'Checked By', userId: s.checkedByUserId ?? '' }];
    return [
      { id: 'DONE_BY', label: 'Done By', userId: s.doneByUserId ?? '' },
      { id: 'CHECKED_BY', label: 'Checked By', userId: s.checkedByUserId ?? '' },
    ];
  })();
  const wrapPatch = (patch: Record<string, any>) => onChangeElement({ ...el, props: { ...p, ...patch } });
  if (el.type === 'columns') return <ColumnsProperties el={el} readOnly={readOnly} onChangeElement={onChangeElement} />;
  const type = el.type;
  const isText = ['heading', 'subheading', 'paragraph', 'richText', 'instructions', 'notes'].includes(type);
  const isList = type === 'bulletList' || type === 'numberedList';
  const isField = ['text', 'textarea', 'number', 'decimal', 'date', 'time', 'datetime', 'select', 'radio', 'checkbox', 'yesno', 'passfail', 'calculated', 'productInfo', 'batchInfo'].includes(type);
  const isSig = ['signature', 'authorizedSignature', 'preparedBy', 'checkedBy', 'verifiedBy', 'approvedBy', 'digitalSignature'].includes(type);
  const isCompactSig = type === 'designation' || type === 'approvalDate';
  const isMedia = ['image', 'imageCaption', 'productLabel', 'imageGallery', 'attachment', 'pdfAttachment', 'qrCode', 'barcode'].includes(type);

  return (
    <fieldset disabled={readOnly} className="min-w-0">
      <Group title="Content">
        {isText && (
          <>
            <Field
              label={type === 'richText' ? 'HTML content' : 'Text'}
              hint={
                type === 'richText'
                  ? 'Supported tags: p, br, b/strong, i/em, u, ul/ol/li. Placeholders: {data_sop}, {eto_batch_no}, {eto.manufacturer}, {eto.expiry_date}, {eto.received_date}, {eto_quantity}, {eto_used_at}'
                  : 'Placeholders: {data_sop}, {eto_batch_no}, {eto.manufacturer}, {eto.expiry_date}, {eto.received_date}, {eto_quantity}, {eto_used_at}'
              }
            >
              <textarea className={inputCls} rows={type === 'richText' || type === 'paragraph' ? 5 : 3} value={p.text ?? ''} onChange={(e) => wrapPatch({ text: e.target.value })} />
            </Field>
            {type === 'richText' && (
              <div className="flex flex-wrap gap-1">
                {[
                  { label: 'B', wrap: ['<b>', '</b>'] },
                  { label: 'I', wrap: ['<i>', '</i>'] },
                  { label: 'U', wrap: ['<u>', '</u>'] },
                  { label: '¶', wrap: ['</p><p>', ''] },
                  { label: '•', wrap: ['<ul><li>', '</li><li></li></ul>'] },
                ].map((b) => (
                  <button
                    key={b.label}
                    type="button"
                    className="rounded border border-line px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-surface"
                    onClick={() => wrapPatch({ text: `${p.text ?? ''}${b.wrap[0]}text${b.wrap[1]}` })}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            )}
            {hasSopPlaceholder(p.text ?? '') && (
              <SopSourcePicker
                value={p.sopSelection}
                onChange={(v) => wrapPatch({ sopSelection: v })}
              />
            )}
          </>
        )}
        {isList && (
          <>
            <Field label="List items (one per line)">
              <textarea
                className={inputCls}
                rows={4}
                value={Array.isArray(p.items) ? p.items.join('\n') : ''}
                onChange={(e) => wrapPatch({ items: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
              />
            </Field>
            {hasSopPlaceholder(Array.isArray(p.items) ? p.items.join('\n') : '') && (
              <SopSourcePicker
                value={p.sopSelection}
                onChange={(v) => wrapPatch({ sopSelection: v })}
              />
            )}
          </>
        )}
        {type === 'spacer' && (
          <Field label="Height (pt)">
            <input type="number" min={2} max={200} className={inputCls} value={p.height ?? 14} onChange={(e) => wrapPatch({ height: Number(e.target.value) || 0 })} />
          </Field>
        )}
        {type === 'divider' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Line colour">
              <Color value={p.borderColor} fallback="#9fb0bd" onChange={(v) => wrapPatch({ borderColor: v })} />
            </Field>
            <Field label="Thickness">
              <input type="number" step={0.1} min={0.2} max={6} className={inputCls} value={p.borderWidth ?? 0.8} onChange={(e) => wrapPatch({ borderWidth: Number(e.target.value) || 0.8 })} />
            </Field>
          </div>
        )}

        {isField && (
          <>
            {type !== 'productInfo' && type !== 'batchInfo' && (
              <Field label="Field label">
                <input className={inputCls} value={p.label ?? ''} onChange={(e) => wrapPatch({ label: e.target.value })} />
              </Field>
            )}
            {(type === 'productInfo' || type === 'batchInfo') && (
              <Field label="Field label (optional)">
                <input className={inputCls} value={p.label ?? ''} onChange={(e) => wrapPatch({ label: e.target.value })} />
              </Field>
            )}
            <Field label="Data binding">
              <BindingInput value={p.binding ?? ''} onChange={(v) => wrapPatch({ binding: v })} listId={`bind-${el.id}`} />
            </Field>
            {hasSopPlaceholder(p.label ?? '') && (
              <SopSourcePicker
                value={p.sopSelection}
                onChange={(v) => wrapPatch({ sopSelection: v })}
              />
            )}
            {type === 'calculated' && (
              <Field label="Formula" hint="Arithmetic with {binding.path} tokens, + - * / ( ), round(), min(), max()">
                <input className={inputCls} value={p.formula ?? ''} placeholder="{batch.batchSize} * 2" onChange={(e) => wrapPatch({ formula: e.target.value })} />
              </Field>
            )}
            {type === 'textarea' && (
              <Field label="Visible rows">
                <input type="number" min={1} max={40} className={inputCls} value={p.rows ?? 3} onChange={(e) => wrapPatch({ rows: Math.max(1, Number(e.target.value) || 1) })} />
              </Field>
            )}
            {(type === 'select' || type === 'radio') && (
              <Field label="Options (comma or newline separated)">
                <textarea
                  className={inputCls}
                  rows={3}
                  value={Array.isArray(p.options) ? p.options.join('\n') : ''}
                  onChange={(e) => wrapPatch({ options: e.target.value.split(/[\n,]/).map((s) => s.trim()).filter(Boolean) })}
                />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Field label="Layout">
                <select className={inputCls} value={p.layout ?? 'inline'} onChange={(e) => wrapPatch({ layout: e.target.value })}>
                  <option value="inline">Inline (label + value)</option>
                  <option value="stacked">Stacked</option>
                  <option value="boxed">Boxed</option>
                </select>
              </Field>
              <Field label="Width (%)">
                <input type="number" min={10} max={100} className={inputCls} value={p.width ?? 100} onChange={(e) => wrapPatch({ width: Number(e.target.value) || 100 })} />
              </Field>
            </div>
            <Field label="Default value">
              <input className={inputCls} value={p.defaultValue ?? ''} onChange={(e) => wrapPatch({ defaultValue: e.target.value })} />
            </Field>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={p.required === true} onChange={(e) => wrapPatch({ required: e.target.checked })} />
                Required
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={p.showFillLine !== false} onChange={(e) => wrapPatch({ showFillLine: e.target.checked })} />
                Show fill line when blank
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Validation: min">
                <input className={inputCls} value={p.min ?? ''} onChange={(e) => wrapPatch({ min: e.target.value })} />
              </Field>
              <Field label="Validation: max">
                <input className={inputCls} value={p.max ?? ''} onChange={(e) => wrapPatch({ max: e.target.value })} />
              </Field>
            </div>
            <Field label="Validation pattern (regex)">
              <input className={inputCls} value={p.pattern ?? ''} onChange={(e) => wrapPatch({ pattern: e.target.value })} />
            </Field>
            <Field label="Validation message">
              <input className={inputCls} value={p.validationMessage ?? ''} placeholder="e.g. Value is out of range" onChange={(e) => wrapPatch({ validationMessage: e.target.value })} />
            </Field>
          </>
        )}

        {type === 'table' && (
          <div className="space-y-3">
            <div className="rounded-md border border-line bg-surface/60 p-2 text-[10px] text-muted">
              Design the table below. Use the canvas to preview sample/auto data. Fill table rows inside each batch
              process stage; enable the auto Sr. No. column or generate rows from a column as needed.
            </div>
            <TableDesigner props={p} onChange={(patch) => wrapPatch(patch)} roles={sectionRoles} />
          </div>
        )}

        {(type === 'image' || type === 'imageCaption' || type === 'productLabel') && (
          <>
            <Field label="Image source">
              <div className="space-y-1.5">
                <input className={inputCls} value={p.src ?? ''} placeholder="Upload an image or paste a URL/asset path" onChange={(e) => wrapPatch({ src: e.target.value })} />
                <ImageUploadButton label={p.src ? 'Replace image' : 'Upload image'} onUpload={onUploadImage} onDone={(url) => wrapPatch({ src: url })} />
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Width (%)">
                <input type="number" min={10} max={100} className={inputCls} value={p.width ?? 60} onChange={(e) => wrapPatch({ width: Number(e.target.value) || 60 })} />
              </Field>
              <Field label="Align">
                <select className={inputCls} value={p.align ?? 'left'} onChange={(e) => wrapPatch({ align: e.target.value })}>
                  {ALIGN_OPTIONS.map((a) => (<option key={a.value} value={a.value}>{a.label}</option>))}
                </select>
              </Field>
            </div>
            <Field label="Height (mm, optional)">
              <input type="number" min={5} max={250} className={inputCls} value={p.imageHeight ?? ''} placeholder="Auto (preserve aspect ratio)" onChange={(e) => wrapPatch({ imageHeight: e.target.value ? Number(e.target.value) : undefined })} />
            </Field>
            <Field label="Caption">
              <input className={inputCls} value={p.caption ?? ''} onChange={(e) => wrapPatch({ caption: e.target.value })} />
            </Field>
            <Field label="Description">
              <input className={inputCls} value={p.description ?? ''} onChange={(e) => wrapPatch({ description: e.target.value })} />
            </Field>
            <Field label="Dynamic image binding (optional)">
              <BindingInput value={p.binding ?? ''} onChange={(v) => wrapPatch({ binding: v })} listId={`bind-${el.id}`} placeholder="e.g. batch.photoUrl or attachments.list" />
            </Field>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={p.required === true}
                onChange={(e) => wrapPatch({ required: e.target.checked })}
              />
              Required / Mandatory image in batch
            </label>
            {p.required === true && (
              <p className="text-[10px] text-muted">
                Batch filling shows this image as mandatory and blocks signing/completion until an image is
                uploaded (unless a template/static or bound image is already provided).
              </p>
            )}
          </>
        )}

        {type === 'imageGallery' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Columns">
                <select className={inputCls} value={p.columns ?? 2} onChange={(e) => wrapPatch({ columns: Number(e.target.value) })}>
                  {[1, 2, 3, 4].map((n) => (<option key={n} value={n}>{n}</option>))}
                </select>
              </Field>
              <Field label="Max images">
                <input type="number" min={1} max={24} className={inputCls} value={p.limit ?? 8} onChange={(e) => wrapPatch({ limit: Number(e.target.value) || 8 })} />
              </Field>
            </div>
            <Field label="Gallery caption">
              <input className={inputCls} value={p.caption ?? ''} onChange={(e) => wrapPatch({ caption: e.target.value })} />
            </Field>
            <div className="space-y-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted">Gallery images ({(p.images ?? []).length})</p>
              {(p.images ?? []).map((img: { src?: string; caption?: string }, i: number) => (
                <div key={i} className="space-y-1.5 rounded-md border border-line p-2">
                  {img.src ? <img src={img.src} alt="" className="h-14 w-full rounded bg-surface object-contain" /> : null}
                  <ImageUploadButton
                    label={img.src ? 'Replace image' : `Upload image ${i + 1}`}
                    onUpload={onUploadImage}
                    onDone={(url) => wrapPatch({ images: (p.images ?? []).map((x: any, xi: number) => (xi === i ? { ...x, src: url } : x)) })}
                  />
                  <input
                    className={inputCls}
                    value={img.caption ?? ''}
                    placeholder="Caption"
                    onChange={(e) => wrapPatch({ images: (p.images ?? []).map((x: any, xi: number) => (xi === i ? { ...x, caption: e.target.value } : x)) })}
                  />
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:underline"
                    onClick={() => wrapPatch({ images: (p.images ?? []).filter((_: any, xi: number) => xi !== i) })}
                  >
                    <Trash2 size={12} /> Remove image
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-slate-700 hover:bg-surface"
                onClick={() => wrapPatch({ images: [...(p.images ?? []), { src: '', caption: '' }] })}
              >
                <Plus size={12} /> Add gallery slot
              </button>
            </div>
            <Field label="Attachments binding (when gallery is empty)">
              <BindingInput value={p.binding ?? ''} onChange={(v) => wrapPatch({ binding: v })} listId={`bind-${el.id}`} placeholder="attachments.list" />
            </Field>
          </>
        )}

        {(type === 'attachment' || type === 'pdfAttachment') && (
          <>
            <Field label="Title">
              <input className={inputCls} value={p.title ?? ''} onChange={(e) => wrapPatch({ title: e.target.value })} />
            </Field>
            {type === 'attachment' && (
              <Field label="Filter">
                <select className={inputCls} value={p.filter ?? 'all'} onChange={(e) => wrapPatch({ filter: e.target.value })}>
                  <option value="all">All attachments</option>
                  <option value="pdf">PDF only</option>
                  <option value="images">Images only</option>
                </select>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Field label="Max items">
                <input type="number" min={1} max={100} className={inputCls} value={p.limit ?? 20} onChange={(e) => wrapPatch({ limit: Number(e.target.value) || 20 })} />
              </Field>
              <Field label="Stage filter (slug)">
                <input className={inputCls} value={p.stageFilter ?? ''} placeholder="e.g. qa" onChange={(e) => wrapPatch({ stageFilter: e.target.value })} />
              </Field>
            </div>
            <Field label="Empty message">
              <input className={inputCls} value={p.emptyText ?? ''} placeholder="No attachments recorded." onChange={(e) => wrapPatch({ emptyText: e.target.value })} />
            </Field>
            <Field label="Data binding (optional)">
              <BindingInput value={p.binding ?? ''} onChange={(v) => wrapPatch({ binding: v })} listId={`bind-${el.id}`} placeholder="attachments.list" />
            </Field>
          </>
        )}

        {(type === 'qrCode' || type === 'barcode') && (
          <>
            <Field label="Value binding">
              <BindingInput value={p.binding ?? ''} onChange={(v) => wrapPatch({ binding: v })} listId={`bind-${el.id}`} placeholder="e.g. batch.batchNo" />
            </Field>
            <Field label="Static value (overrides binding if set)">
              <input className={inputCls} value={p.value ?? ''} onChange={(e) => wrapPatch({ value: e.target.value })} />
            </Field>
            <Field label="Fallback value">
              <input className={inputCls} value={p.fallbackValue ?? ''} onChange={(e) => wrapPatch({ fallbackValue: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              {type === 'qrCode' ? (
                <Field label="Size (mm)">
                  <input type="number" min={8} max={80} className={inputCls} value={p.size ?? 24} onChange={(e) => wrapPatch({ size: Number(e.target.value) || 24 })} />
                </Field>
              ) : (
                <Field label="Width (mm)">
                  <input type="number" min={10} max={180} className={inputCls} value={p.width ?? 52} onChange={(e) => wrapPatch({ width: Number(e.target.value) || 52 })} />
                </Field>
              )}
              <Field label="Align">
                <select className={inputCls} value={p.align ?? 'left'} onChange={(e) => wrapPatch({ align: e.target.value })}>
                  {ALIGN_OPTIONS.map((a) => (<option key={a.value} value={a.value}>{a.label}</option>))}
                </select>
              </Field>
            </div>
            <Field label="Caption">
              <input className={inputCls} value={p.caption ?? ''} onChange={(e) => wrapPatch({ caption: e.target.value })} />
            </Field>
          </>
        )}

        {(isSig || isCompactSig) && (
          <>
            {!isCompactSig && (
              <Field label="Signature label">
                <input className={inputCls} value={p.label ?? ''} onChange={(e) => wrapPatch({ label: e.target.value })} />
              </Field>
            )}
            {isSig && sectionRoles.length > 0 && (
              <Field
                label="Sign-off role"
                hint="Auto matches the signature label to this section's sign-off roles."
              >
                <select
                  className={inputCls}
                  value={p.signatureRole ?? ''}
                  onChange={(e) => wrapPatch({ signatureRole: e.target.value })}
                >
                  <option value="">Auto (match by label)</option>
                  {sectionRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                      {sectionRoles.filter((x) => x.label.trim().toLowerCase() === r.label.trim().toLowerCase()).length > 1
                        ? ` (${r.id})`
                        : ''}
                    </option>
                  ))}
                  {p.signatureRole && !sectionRoles.some((r) => r.id === p.signatureRole) && (
                    <option value={p.signatureRole}>{p.signatureRole}</option>
                  )}
                </select>
              </Field>
            )}
            <Field label="Signature binding">
              <BindingInput value={p.binding ?? ''} onChange={(v) => wrapPatch({ binding: v })} listId={`bind-${el.id}`} placeholder="e.g. approvals.preparedBy" />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Width (%)">
                <input type="number" min={15} max={100} className={inputCls} value={p.width ?? 100} onChange={(e) => wrapPatch({ width: Number(e.target.value) || 100 })} />
              </Field>
              {!isCompactSig && (
                <Field label="Blank signing height (pt)">
                  <input type="number" min={8} max={120} className={inputCls} value={p.signatureHeight ?? 22} onChange={(e) => wrapPatch({ signatureHeight: Number(e.target.value) || 22 })} />
                </Field>
              )}
            </div>
            {!isCompactSig && (
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={p.showStatement === true} onChange={(e) => wrapPatch({ showStatement: e.target.checked })} />
                Show signature statement
              </label>
            )}
            {!isCompactSig && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="Header background">
                  <Color value={p.headerBg} fallback="#eef2f5" onChange={(v) => wrapPatch({ headerBg: v })} />
                </Field>
                <Field label="Header text">
                  <Color value={p.headerColor} fallback="#0b4f6c" onChange={(v) => wrapPatch({ headerColor: v })} />
                </Field>
                <Field label="Border colour">
                  <Color value={p.borderColor} fallback="#9fb0bd" onChange={(v) => wrapPatch({ borderColor: v })} />
                </Field>
                <Field label="Background">
                  <Color value={p.bg} fallback="#ffffff" onChange={(v) => wrapPatch({ bg: v })} />
                </Field>
              </div>
            )}
          </>
        )}
      </Group>

      {isMedia && <ImageVisibilityNote />}

      {/* Style */}
      <Group title="Style & typography" defaultOpen={false}>
        <Field label="Font family">
          <select className={inputCls} value={p.fontFamily ?? 'Helvetica'} onChange={(e) => wrapPatch({ fontFamily: e.target.value })}>
            {FONT_FAMILIES.map((f) => (<option key={f.value} value={f.value}>{f.label}</option>))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Font size (pt)">
            <input type="number" step={0.5} min={5} max={40} className={inputCls} value={p.fontSize ?? ''} placeholder="Auto" onChange={(e) => wrapPatch({ fontSize: e.target.value ? Number(e.target.value) : undefined })} />
          </Field>
          <Field label="Alignment">
            <select className={inputCls} value={p.align ?? 'left'} onChange={(e) => wrapPatch({ align: e.target.value })}>
              {ALIGN_OPTIONS.map((a) => (<option key={a.value} value={a.value}>{a.label}</option>))}
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap gap-4 text-xs">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={p.bold === true} onChange={(e) => wrapPatch({ bold: e.target.checked })} /> Bold</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={p.italic === true} onChange={(e) => wrapPatch({ italic: e.target.checked })} /> Italic</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={p.underline === true} onChange={(e) => wrapPatch({ underline: e.target.checked })} /> Underline</label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Text colour"><Color value={p.color} fallback="#14212b" onChange={(v) => wrapPatch({ color: v })} /></Field>
          <Field label="Background"><Color value={p.bg} fallback="#ffffff" onChange={(v) => wrapPatch({ bg: v })} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Border width">
            <input type="number" step={0.1} min={0} max={8} className={inputCls} value={p.borderWidth ?? ''} placeholder="0" onChange={(e) => wrapPatch({ borderWidth: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </Field>
          <Field label="Border colour"><Color value={p.borderColor} fallback="#d5dee5" onChange={(v) => wrapPatch({ borderColor: v })} /></Field>
          <Field label="Padding (pt)">
            <input type="number" min={0} max={40} className={inputCls} value={p.padding ?? ''} placeholder="Auto" onChange={(e) => wrapPatch({ padding: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Margin bottom (pt)">
            <input type="number" min={0} max={60} className={inputCls} value={p.margin ?? ''} placeholder="Auto" onChange={(e) => wrapPatch({ margin: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </Field>
          <Field label="Width (%)">
            {type !== 'table' && (
              <input type="number" min={10} max={100} className={inputCls} value={p.width ?? 100} onChange={(e) => wrapPatch({ width: Number(e.target.value) || 100 })} />
            )}
          </Field>
        </div>
      </Group>

      {/* Visibility */}
      <Group title="Conditional visibility" defaultOpen={false}>
        <ConditionEditor props={p} onChange={(patch) => wrapPatch(patch)} idPrefix={el.id} />
      </Group>
    </fieldset>
  );
}

function ImageVisibilityNote() {
  return (
    <div className="border-t border-line bg-surface/50 px-3 py-2 text-[10px] text-muted">
      Images are embedded in the generated PDF (PNG/JPEG). Remote URLs are not fetched by the PDF engine — upload assets for reliable output.
    </div>
  );
}

export function ConditionEditor({ props, onChange, idPrefix }: { props: Record<string, any>; onChange: (patch: Record<string, any>) => void; idPrefix: string }) {
  const vw = props.visibleWhen ?? { field: '', operator: 'equals', value: '' };
  const update = (patch: Record<string, any>) => {
    const next = { ...vw, ...patch };
    onChange({ visibleWhen: next.field ? next : undefined });
  };
  return (
    <div className="space-y-2">
      <p className="text-[10px] text-muted">Show this element only when the resolved data matches. Leave field empty to always show.</p>
      <Field label="Field (binding path)">
        <input className={inputCls} list={`cond-${idPrefix}`} value={vw.field ?? ''} placeholder="e.g. batch.status" onChange={(e) => update({ field: e.target.value })} />
        <datalist id={`cond-${idPrefix}`}>
          {DATA_BINDINGS.map((b) => (<option key={b.value} value={b.value}>{b.label}</option>))}
        </datalist>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Operator">
          <select className={inputCls} value={vw.operator ?? 'equals'} onChange={(e) => update({ operator: e.target.value })}>
            {['equals', 'notEquals', 'contains', 'notContains', 'notEmpty', 'empty', 'gt', 'gte', 'lt', 'lte'].map((op) => (
              <option key={op} value={op}>{op}</option>
            ))}
          </select>
        </Field>
        <Field label="Value">
          <input className={inputCls} value={vw.value ?? ''} onChange={(e) => update({ value: e.target.value })} />
        </Field>
      </div>
      {vw.field && (
        <button type="button" className="text-[11px] text-rose-600 hover:underline" onClick={() => onChange({ visibleWhen: undefined })}>
          Clear visibility rule
        </button>
      )}
    </div>
  );
}

function ColumnsProperties({ el, readOnly, onChangeElement }: { el: BmrElement; readOnly: boolean; onChangeElement: (next: BmrElement) => void }) {
  const p = el.props ?? {};
  const cols = el.columns ?? [];
  const widths: number[] = Array.isArray(p.widths) ? p.widths : cols.map(() => 100 / Math.max(1, cols.length));
  const setCols = (nextCols: typeof cols, nextWidths: number[]) => onChangeElement({ ...el, columns: nextCols, props: { ...p, widths: nextWidths } });
  const addColumn = () => {
    const n = cols.length + 1;
    const w = Math.round(100 / n);
    setCols([...cols, { id: `col_${Date.now().toString(36)}`, elements: [] }], Array.from({ length: n }, () => w));
  };
  const removeColumn = (i: number) => {
    if (cols.length <= 1) return;
    const nextCols = cols.filter((_, xi) => xi !== i);
    const nextWidths = widths.filter((_, xi) => xi !== i);
    const sum = nextWidths.reduce((s, x) => s + x, 0) || 1;
    onChangeElement({ ...el, columns: nextCols, props: { ...p, widths: nextWidths.map((w) => Math.round((w / sum) * 100)) } });
  };
  return (
    <fieldset disabled={readOnly} className="min-w-0">
      <Group title="Columns layout">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Gap (pt)">
            <input type="number" min={0} max={40} className={inputCls} value={p.gap ?? 8} onChange={(e) => onChangeElement({ ...el, props: { ...p, gap: Number(e.target.value) || 0 } })} />
          </Field>
          <Field label="Margin bottom (pt)">
            <input type="number" min={0} max={60} className={inputCls} value={p.margin ?? 5} onChange={(e) => onChangeElement({ ...el, props: { ...p, margin: Number(e.target.value) || 0 } })} />
          </Field>
        </div>
        {cols.map((c, i) => (
          <div key={c.id} className="flex items-end gap-2 rounded-md border border-line p-2">
            <Field label={`Column ${i + 1} width (%)`}>
              <input
                type="number"
                min={5}
                max={95}
                className={inputCls}
                value={Math.round(widths[i] ?? 100 / cols.length)}
                onChange={(e) => {
                  const nw = [...widths];
                  nw[i] = Number(e.target.value) || 10;
                  onChangeElement({ ...el, props: { ...p, widths: nw } });
                }}
              />
            </Field>
            <button type="button" onClick={() => removeColumn(i)} disabled={cols.length <= 1} className="mb-1 rounded p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-30" title="Remove column">
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        <button type="button" onClick={addColumn} disabled={cols.length >= 6} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-slate-700 hover:bg-surface disabled:opacity-40">
          <Plus size={12} /> Add column
        </button>
        <div className="border-t border-line pt-2">
          <ConditionEditor props={p} onChange={(patch) => onChangeElement({ ...el, props: { ...p, ...patch } })} idPrefix={el.id} />
        </div>
      </Group>
    </fieldset>
  );
}

function ContainerExtra() {
  return null;
}

void ContainerExtra;
