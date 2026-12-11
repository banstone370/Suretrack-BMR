import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../features/auth/AuthContext';
import { ElectronicSignature } from '../forms/ElectronicSignature';
import type { ApiResponse, UserOption } from '../../types';

type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'time'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'user';

interface SectionField {
  key: string;
  label: string;
  type: FieldType;
  /** Known values: choices for select/radio, suggestions otherwise. */
  options?: string[];
  required?: boolean;
  /** Roles allowed to change this field. */
  roles?: string[];
  /** Specific user ids allowed to change this field. */
  users?: string[];
}

interface SectionConfig {
  key: string;
  title?: string;
  instructionHeading?: string;
  instructions?: string[];
  tableHeading?: string;
  fields?: SectionField[];
  enabled?: boolean;
  layout?: 'table' | 'keyValue';
}

interface SectionSignature {
  name?: string;
  employeeId?: string;
  role?: string;
  signedAt?: string;
  statement?: string;
}

type RowData = Record<string, unknown>;

const BUILTIN_KEYS = new Set([
  'RAW_MATERIAL_QC',
  'RAW_MATERIAL_CONSUMPTION',
  'MANUFACTURING',
  'IN_PROCESS_QC',
  'PACKING',
  'SEALING',
  'VISUAL_INSPECTION',
  'STERILIZATION',
  'LABELLING',
  'STERILITY_TEST',
  'BET_TEST',
  'CONTROL_SAMPLE',
  'FINISHED_GOODS',
  'LABEL_OF_PRODUCT',
  'DISPATCH',
]);

const inputClass =
  'mt-1 w-full rounded-md border border-line px-2 py-1.5 text-sm text-ink outline-none ring-brand-800 focus:ring-2';

interface Props {
  batchId: string;
  processParamsSnapshot: Record<string, unknown>;
  stages: Record<string, unknown>;
  canEdit: boolean;
}

/** Display string stored for a "user" field, e.g. "Asha (QC_OFFICER)". */
function userLabel(user: UserOption): string {
  return `${user.name} (${user.role})`;
}

/**
 * Generic data entry for administrator-defined BMR sections. Each section's
 * field definitions come from the batch's template snapshot, and rows are
 * stored under `stages.customSections[sectionKey].rows`.
 */
export function CustomSectionsPanel({
  batchId,
  processParamsSnapshot,
  stages,
  canEdit,
}: Props) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const sections = useMemo<SectionConfig[]>(() => {
    const list = processParamsSnapshot.sections;
    if (!Array.isArray(list)) return [];
    return (list as SectionConfig[]).filter(
      (section) =>
        section?.enabled !== false &&
        Array.isArray(section.fields) &&
        section.fields.length > 0 &&
        !BUILTIN_KEYS.has(section.key),
    );
  }, [processParamsSnapshot.sections]);

  const initialRows = useMemo(() => {
    const custom = (stages.customSections ?? {}) as Record<string, { rows?: RowData[] }>;
    const next: Record<string, RowData[]> = {};
    for (const section of sections) {
      const rows = custom[section.key]?.rows;
      next[section.key] = Array.isArray(rows) && rows.length > 0 ? rows : [{}];
    }
    return next;
  }, [sections, stages.customSections]);

  const signatures = useMemo(() => {
    const custom = (stages.customSections ?? {}) as Record<
      string,
      { signature?: SectionSignature }
    >;
    const next: Record<string, SectionSignature> = {};
    for (const [key, value] of Object.entries(custom)) {
      if (value?.signature) next[key] = value.signature;
    }
    return next;
  }, [stages.customSections]);

  const usersQuery = useQuery({
    queryKey: ['users', 'options'],
    queryFn: async () => {
      const { data } = await api.get<ApiResponse<UserOption[]>>('/users/options');
      return data.data;
    },
  });
  const userOptions = usersQuery.data ?? [];

  const [rows, setRows] = useState<Record<string, RowData[]>>(initialRows);
  const [msg, setMsg] = useState('');
  const [signOpen, setSignOpen] = useState(false);

  useEffect(() => {
    setRows(initialRows);
  }, [initialRows]);

  const save = useMutation({
    mutationFn: async (signature?: { password: string; statement: string }) => {
      const needing = new Set(
        sections
          .filter((section) =>
            (section.fields ?? []).some(
              (field) =>
                field.type === 'user' &&
                (rows[section.key] ?? []).some((row) =>
                  String(row[field.key] ?? '').trim(),
                ),
            ),
          )
          .map((section) => section.key),
      );
      await api.put(`/batches/${batchId}/custom-sections`, {
        sections: Object.fromEntries(
          Object.entries(rows).map(([key, value]) => [
            key,
            {
              rows: value,
              ...(needing.has(key) && signature
                ? { signature: { password: signature.password, statement: signature.statement } }
                : {}),
            },
          ]),
        ),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['batch', batchId] });
      setMsg('Additional records saved.');
    },
    onError: () => {
      // Surface the server message (e.g. invalid signature) instead of a generic one.
    },
  });

  if (sections.length === 0) return null;

  function updateRow(sectionKey: string, rowIndex: number, fieldKey: string, value: unknown) {
    setRows((prev) => ({
      ...prev,
      [sectionKey]: prev[sectionKey].map((row, i) =>
        i === rowIndex ? { ...row, [fieldKey]: value } : row,
      ),
    }));
  }

  function addRow(sectionKey: string) {
    setRows((prev) => ({ ...prev, [sectionKey]: [...(prev[sectionKey] ?? []), {}] }));
  }

  function removeRow(sectionKey: string, rowIndex: number) {
    setRows((prev) => ({
      ...prev,
      [sectionKey]: (prev[sectionKey] ?? []).filter((_, i) => i !== rowIndex),
    }));
  }

  /** Mirrors the server rule: restricted fields may only be changed by listed roles/users. */
  function canEnter(field: SectionField): boolean {
    const restricted = (field.roles?.length ?? 0) > 0 || (field.users?.length ?? 0) > 0;
    if (!restricted) return true;
    if (!user) return false;
    if (user.role === 'ADMIN') return true;
    if (field.roles?.includes(user.role)) return true;
    if (field.users?.includes(user.id)) return true;
    return false;
  }

  /** System users available for a "user" field, filtered by its roles/users. */
  function userChoices(field: SectionField): UserOption[] {
    if (field.users && field.users.length > 0) {
      return userOptions.filter((option) => field.users!.includes(option.id));
    }
    if (field.roles && field.roles.length > 0) {
      return userOptions.filter((option) => field.roles!.includes(option.role));
    }
    return userOptions;
  }

  /** Stable datalist id so text/number/textarea fields can offer their known values. */
  function suggestionListId(sectionKey: string, field: SectionField): string | null {
    if (!field.options || field.options.length === 0) return null;
    if (field.type !== 'text' && field.type !== 'textarea' && field.type !== 'number') return null;
    return `dl-${sectionKey}-${field.key}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  function fieldControl(section: SectionConfig, field: SectionField, rowIndex: number): ReactNode {
    const row = rows[section.key]?.[rowIndex] ?? {};
    const value = row[field.key];
    const set = (v: unknown) => updateRow(section.key, rowIndex, field.key, v);
    const restricted = !canEnter(field);
    const disabled = !canEdit || restricted;
    const listId = suggestionListId(section.key, field);
    const suggestions = listId ? (
      <datalist id={listId}>
        {(field.options ?? []).map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>
    ) : null;

    const control = (() => {
      if (field.type === 'textarea') {
        return (
          <>
            <textarea
              disabled={disabled}
              rows={2}
              value={String(value ?? '')}
              onChange={(e) => set(e.target.value)}
              className={inputClass}
            />
          </>
        );
      }
      if (field.type === 'select') {
        return (
          <select
            disabled={disabled}
            value={String(value ?? '')}
            onChange={(e) => set(e.target.value)}
            className={inputClass}
          >
            <option value="">Select</option>
            {(field.options ?? []).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        );
      }
      if (field.type === 'radio') {
        return (
          <div className="mt-1 flex flex-wrap gap-2">
            {(field.options ?? []).map((option) => (
              <label key={option} className="flex items-center gap-1 text-xs">
                <input
                  type="radio"
                  disabled={disabled}
                  name={`${section.key}-${rowIndex}-${field.key}`}
                  checked={value === option}
                  onChange={() => set(option)}
                />
                {option}
              </label>
            ))}
          </div>
        );
      }
      if (field.type === 'checkbox') {
        return (
          <input
            type="checkbox"
            disabled={disabled}
            checked={Boolean(value)}
            onChange={(e) => set(e.target.checked)}
            className="mt-2 h-4 w-4"
          />
        );
      }
      if (field.type === 'user') {
        const choices = userChoices(field);
        const current = String(value ?? '');
        const hasCurrent = choices.some((option) => userLabel(option) === current);
        return (
          <select
            disabled={disabled}
            value={current}
            onChange={(e) => set(e.target.value)}
            className={inputClass}
          >
            <option value="">
              {usersQuery.isPending ? 'Loading users…' : 'Select user'}
            </option>
            {current && !hasCurrent && <option value={current}>{current}</option>}
            {choices.map((option) => (
              <option key={option.id} value={userLabel(option)}>
                {userLabel(option)}
              </option>
            ))}
          </select>
        );
      }
      return (
        <>
          <input
            type={
              field.type === 'number'
                ? 'number'
                : field.type === 'date'
                  ? 'date'
                  : field.type === 'time'
                    ? 'time'
                    : 'text'
            }
            disabled={disabled}
            list={listId ?? undefined}
            value={String(value ?? '')}
            onChange={(e) =>
              set(field.type === 'number' ? Number(e.target.value) : e.target.value)
            }
            className={inputClass}
          />
          {suggestions}
        </>
      );
    })();

    return (
      <>
        {control}
        {restricted && (
          <p className="mt-1 text-[11px] leading-tight text-muted">
            Restricted — only authorised users can enter this
          </p>
        )}
      </>
    );
  }

  const signatureRequired = sections.some((section) =>
    (section.fields ?? []).some(
      (field) =>
        field.type === 'user' &&
        (rows[section.key] ?? []).some((row) => String(row[field.key] ?? '').trim()),
    ),
  );

  return (
    <section className="space-y-4 rounded-xl border border-line bg-white/90 p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
          Additional Records
        </h2>
        {canEdit && (
          <button
            type="button"
            disabled={save.isPending}
            onClick={() => {
              setMsg('');
              if (signatureRequired) setSignOpen(true);
              else save.mutate(undefined);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-brand-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-800 disabled:opacity-60"
          >
            <Save size={13} /> {save.isPending ? 'Saving…' : 'Save records'}
          </button>
        )}
      </div>
      {msg && <p className="text-sm text-accent-600">{msg}</p>}
      {save.isError && (
        <p className="text-sm text-danger">
          {(save.error as { response?: { data?: { error?: { message?: string } } } })?.response
            ?.data?.error?.message ?? 'Could not save additional records.'}
        </p>
      )}

      {sections.map((section) => {
        const fields = section.fields ?? [];
        const list = rows[section.key] ?? [];
        const signature = signatures[section.key];
        const keyValue = section.layout === 'keyValue';
        return (
          <div key={section.key} className="space-y-2 rounded-lg border border-line/80 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-brand-950">
                {section.title || section.key.replace(/_/g, ' ')}
              </h3>
              <div className="flex items-center gap-2">
                {signature && (
                  <span className="rounded bg-brand-50 px-2 py-0.5 text-[11px] text-brand-900">
                    E-signed by {signature.name}
                    {signature.signedAt
                      ? ` · ${new Date(signature.signedAt).toLocaleString('en-GB')}`
                      : ''}
                  </span>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => addRow(section.key)}
                    className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs hover:bg-brand-50"
                  >
                    <Plus size={12} /> {keyValue ? 'Add entry' : 'Add row'}
                  </button>
                )}
              </div>
            </div>

            {keyValue ? (
              <div className="space-y-2">
                {list.map((_row, rowIndex) => (
                  <div
                    key={rowIndex}
                    className="space-y-1.5 rounded-md border border-line/60 p-2"
                  >
                    {list.length > 1 && (
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                        Entry {rowIndex + 1}
                      </p>
                    )}
                    {fields.map((field) => (
                      <div
                        key={field.key}
                        className="grid gap-1 sm:grid-cols-[minmax(9rem,0.9fr)_1.7fr] sm:items-start"
                      >
                        <span className="text-xs font-medium text-muted">{field.label}</span>
                        <div>{fieldControl(section, field, rowIndex)}</div>
                      </div>
                    ))}
                    {canEdit && list.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeRow(section.key, rowIndex)}
                        className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-danger hover:bg-red-50"
                      >
                        <Trash2 size={12} /> Remove entry
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="table-scroll">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-brand-50 text-xs uppercase text-muted">
                    <tr>
                      <th className="px-2 py-1.5">#</th>
                      {fields.map((field) => (
                        <th key={field.key} className="px-2 py-1.5">
                          {field.label}
                        </th>
                      ))}
                      {canEdit && <th className="px-2 py-1.5" />}
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((_row, rowIndex) => (
                      <tr key={rowIndex} className="border-t border-line/70 align-top">
                        <td className="px-2 py-1.5 text-muted">{rowIndex + 1}</td>
                        {fields.map((field) => (
                          <td key={field.key} className="px-2 py-1.5">
                            {fieldControl(section, field, rowIndex)}
                          </td>
                        ))}
                        {canEdit && (
                          <td className="px-2 py-1.5">
                            <button
                              type="button"
                              onClick={() => removeRow(section.key, rowIndex)}
                              className="rounded border border-line px-2 py-1 text-danger hover:bg-red-50"
                              aria-label="Remove row"
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                    {list.length === 0 && (
                      <tr>
                        <td
                          colSpan={fields.length + (canEdit ? 2 : 1)}
                          className="px-2 py-4 text-center text-muted"
                        >
                          No rows yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {signature?.statement && (
              <p className="text-[11px] text-muted">{signature.statement}</p>
            )}
          </div>
        );
      })}

      <ElectronicSignature
        open={signOpen}
        title="Sign additional records"
        statement="I confirm the selected users performed / checked the recorded entries."
        onClose={() => setSignOpen(false)}
        onConfirm={async ({ password, statement }) => {
          await save.mutateAsync({ password, statement });
          setMsg('Additional records saved and signed.');
        }}
      />
    </section>
  );
}
