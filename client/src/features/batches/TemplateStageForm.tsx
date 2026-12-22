import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ImageUp,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ElectronicSignature } from '../../components/forms/ElectronicSignature';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import type { ApiResponse, BatchDetail, ProcessStage, UserOption } from '../../types';
import { useAuth } from '../auth/AuthContext';
import {
  IMAGE_TYPES,
  SIGNATURE_TYPES,
  blankTableRow,
  cleanBmrData,
  errMessage,
  imageUrlOf,
  isManualField,
  isManualTable,
  resolveTableView,
  roleLabel,
  sectionElements,
  type SignatureRole,
  type SnapEl,
} from './bmrSectionUtils';

interface Props {
  batch: BatchDetail;
  sectionId: string;
  stage: ProcessStage;
  locked: boolean;
}

const inputCls =
  'w-full rounded-md border border-line bg-white px-2 py-1 text-xs text-ink outline-none focus:border-accent-500 focus:ring-1 focus:ring-accent-300 disabled:bg-slate-50 disabled:text-slate-500';

function userDisplay(u: UserOption | undefined): string {
  if (!u) return '';
  return `${u.name} (${u.employeeId}${u.role ? ` - ${u.role.replace(/_/g, ' ')}` : ''})`;
}

export function TemplateStageForm({ batch, sectionId, stage, locked }: Props) {
  const { user, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [data, setData] = useState<Record<string, any>>(() => ({ ...(batch.bmrData ?? {}) }));
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [doneByUserId, setDoneByUserId] = useState(stage.doneByUserId ?? '');
  const [checkedByUserId, setCheckedByUserId] = useState(stage.checkedByUserId ?? '');
  const [signRole, setSignRole] = useState<SignatureRole | null>(null);

  useEffect(() => {
    setDoneByUserId(stage.doneByUserId ?? '');
    setCheckedByUserId(stage.checkedByUserId ?? '');
  }, [stage.doneByUserId, stage.checkedByUserId]);

  // Keep local entry state in sync after server actions (sign auto-fills table
  // signer names, throwback/reopen clears them).
  useEffect(() => {
    setData({ ...(batch.bmrData ?? {}) });
  }, [batch.bmrData]);

  const roleSig = (role: SignatureRole): Record<string, any> | undefined =>
    role === 'DONE_BY' ? stage.doneBy : stage.checkedBy;
  const roleAssignedId = (role: SignatureRole): string =>
    (role === 'DONE_BY' ? stage.doneByUserId : stage.checkedByUserId) ?? '';

  const isAdmin = hasPermission('products:manage');
  const isEditor = hasPermission('batches:edit_production');
  const isComplete = stage.state === 'complete' || stage.lockState === 'COMPLETE';
  const signatureMode = stage.signatureMode ?? 'BOTH';
  const requiredRoles: SignatureRole[] =
    stage.requiredRoles ?? (signatureMode === 'BOTH' ? ['DONE_BY', 'CHECKED_BY'] : [signatureMode]);
  const awaitingReview = signatureMode === 'BOTH' && Boolean(stage.doneBy) && !stage.checkedBy;
  const finalRole = requiredRoles[requiredRoles.length - 1];
  const finalSigned = Boolean(finalRole && roleSig(finalRole)?.name);
  const entriesLocked = awaitingReview || finalSigned;
  const firstRole = requiredRoles[0];
  const firstRoleAssigned = (firstRole && roleAssignedId(firstRole) === user?.id) || false;
  const editable = !locked && !isComplete && !entriesLocked && (isAdmin || isEditor || firstRoleAssigned);
  const canAssign = !locked && isAdmin && !isComplete;

  const doc = batch.bmrTemplateSnapshot?.document as
    | { sections?: Array<{ id: string; title?: string; elements?: SnapEl[] }> }
    | undefined;
  const elements = useMemo(() => sectionElements(doc, sectionId), [doc, sectionId]);
  const manualFields = useMemo(() => elements.filter(isManualField), [elements]);
  const manualTables = useMemo(() => elements.filter(isManualTable), [elements]);
  const imageElements = useMemo(() => elements.filter((el) => IMAGE_TYPES.has(el.type)), [elements]);
  const signatureElements = useMemo(() => elements.filter((el) => SIGNATURE_TYPES.has(el.type)), [elements]);

  const usersQuery = useQuery({
    queryKey: ['users', 'options'],
    queryFn: async () => {
      const { data: res } = await api.get<ApiResponse<UserOption[]>>('/users/options');
      return res.data;
    },
  });
  const userOptions = usersQuery.data ?? [];
  const userMap = useMemo(() => new Map(userOptions.map((u) => [u.id, u])), [userOptions]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['batch', batch.id] });
    void queryClient.invalidateQueries({ queryKey: ['batches'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const cleaned = cleanBmrData(data);
      // Keep table row arrays (including intentionally blank rows) so row
      // add/remove actions are persisted exactly as edited.
      for (const table of manualTables) {
        if (Array.isArray(data[table.id])) cleaned[table.id] = data[table.id];
      }
      const { data: res } = await api.put<ApiResponse<BatchDetail>>(
        `/batches/${batch.id}/template-stages/${sectionId}`,
        { data: cleaned },
      );
      return res.data;
    },
    onSuccess: () => {
      setMsg('Section data saved.');
      setErr('');
      invalidate();
    },
    onError: (e: unknown) => {
      setMsg('');
      setErr(errMessage(e, 'Could not save section data'));
    },
  });

  const assign = useMutation({
    mutationFn: async () => {
      const { data: res } = await api.put<ApiResponse<BatchDetail>>(
        `/batches/${batch.id}/template-stages/${sectionId}/assign`,
        {
          doneByUserId: doneByUserId || null,
          checkedByUserId: checkedByUserId || null,
        },
      );
      return res.data;
    },
    onSuccess: () => {
      setMsg('Signer assignment saved.');
      setErr('');
      invalidate();
    },
    onError: (e: unknown) => {
      setMsg('');
      setErr(errMessage(e, 'Could not save signer assignment'));
    },
  });

  const sign = useMutation({
    mutationFn: async (body: { role: SignatureRole; password: string; statement: string }) => {
      const { data: res } = await api.post<ApiResponse<BatchDetail>>(
        `/batches/${batch.id}/template-stages/${sectionId}/sign`,
        body,
      );
      return res.data;
    },
    onSuccess: () => {
      setMsg('Electronic signature recorded.');
      setErr('');
      invalidate();
    },
    onError: () => {
      // ElectronicSignature modal renders the thrown error.
    },
  });

  const throwback = useMutation({
    mutationFn: async (reason: string) => {
      const { data: res } = await api.post<ApiResponse<BatchDetail>>(
        `/batches/${batch.id}/template-stages/${sectionId}/throwback`,
        { reason },
      );
      return res.data;
    },
    onSuccess: () => {
      setMsg('Section thrown back to Done By for correction.');
      setErr('');
      invalidate();
    },
    onError: (e: unknown) => {
      setMsg('');
      setErr(errMessage(e, 'Could not throw this section back'));
    },
  });

  const upload = useMutation({
    mutationFn: async ({ elementId, file }: { elementId: string; file: File }) => {
      const form = new FormData();
      form.append('file', file);
      const { data: res } = await api.post<
        ApiResponse<BatchDetail & { uploadedImage?: Record<string, any>; elementId?: string }>
      >(`/batches/${batch.id}/template-stages/${sectionId}/images/${elementId}`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return { elementId, ...res.data };
    },
    onSuccess: (res) => {
      if (res.elementId && res.uploadedImage) {
        setData((prev) => ({ ...prev, [res.elementId!]: res.uploadedImage }));
      }
      setMsg('Image uploaded.');
      setErr('');
      invalidate();
    },
    onError: (e: unknown) => {
      setMsg('');
      setErr(errMessage(e, 'Could not upload image'));
    },
  });

  const fieldValue = (id: string) => data[id];
  const setField = (id: string, value: unknown) => setData((prev) => ({ ...prev, [id]: value }));
  const setRowCell = (
    tableId: string,
    rows: Array<Record<string, any>>,
    rowIdx: number,
    key: string,
    value: unknown,
  ) => {
    const next = rows.map((r, i) => (i === rowIdx ? { ...r, [key]: value } : r));
    setField(tableId, next);
  };

  const canSignRole = (role: SignatureRole): boolean => {
    if (locked || isComplete || !requiredRoles.includes(role)) return false;
    if (roleSig(role)?.name) return false;
    if (role === 'CHECKED_BY' && requiredRoles.includes('DONE_BY') && !stage.doneBy) return false;
    if (role === 'DONE_BY' && stage.checkedBy) return false;
    return isAdmin || roleAssignedId(role) === user?.id;
  };

  return (
    <div className="space-y-4">
      {isComplete && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800">
          <CheckCircle2 size={13} /> This section is complete and locked. Reopen the stage to change entries or
          signatures.
        </div>
      )}
      {!isComplete && stage.throwbackReason && !stage.doneBy && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          <RotateCcw size={13} className="mt-0.5 shrink-0" />
          <span>
            Thrown back to Done By{stage.thrownBackByName ? ` by ${stage.thrownBackByName}` : ''}
            {stage.thrownBackAt ? ` on ${formatDate(stage.thrownBackAt)}` : ''}. Reason: {stage.throwbackReason}
          </span>
        </div>
      )}
      {!isComplete && awaitingReview && (
        <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900">
          <ShieldCheck size={13} /> Done By has signed. Entries are read-only pending Checked By review — Checked By can
          sign approval or throw the section back to Done By.
        </div>
      )}
      {!isComplete && entriesLocked && !awaitingReview && (
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-slate-600">
          <ShieldCheck size={13} /> Entries are locked because the required signature has been recorded.
        </div>
      )}
      {!isComplete && !editable && !entriesLocked && (
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-slate-600">
          <ShieldCheck size={13} /> You have read-only access. Only the assigned {roleLabel(firstRole)} user or users
          with production edit permission can enter data.
        </div>
      )}

      <section className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-brand-950">Section signers &amp; e-signatures</h2>
            <p className="mt-0.5 text-[11px] text-muted">
              Required for this section:{' '}
              <span className="font-semibold text-slate-700">
                {requiredRoles.map((r) => roleLabel(r)).join(signatureMode === 'BOTH' ? ' → ' : '')}
              </span>
              . {signatureMode === 'BOTH'
                ? 'Done By fills the entries and signs first; Checked By then reviews read-only entries and can sign or throw back.'
                : 'Mandatory fields must be completed before signing.'}{' '}
              Administrators can sign any enabled role and override the assigned user.
            </p>
          </div>
          {signatureMode === 'BOTH' && stage.doneBy && !isComplete && !locked && (isAdmin || roleAssignedId('CHECKED_BY') === user?.id) && (
            <button
              type="button"
              disabled={throwback.isPending}
              onClick={() => {
                const reason = window.prompt('Reason for throwing this section back to Done By');
                if (reason?.trim()) {
                  setMsg('');
                  setErr('');
                  throwback.mutate(reason.trim());
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              {throwback.isPending ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Throw
              back to Done By
            </button>
          )}
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {requiredRoles.map((role) => {
            const label = roleLabel(role);
            const sig = roleSig(role);
            const assignedId = roleAssignedId(role);
            const assignedUser = userMap.get(assignedId);
            const waitingForDoneBy =
              role === 'CHECKED_BY' && requiredRoles.includes('DONE_BY') && !stage.doneBy;
            return (
              <div key={role} className="space-y-2 rounded-xl border border-line bg-surface/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-brand-900">{label}</p>
                  {sig?.name ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                      <CheckCircle2 size={11} /> Signed
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                      {waitingForDoneBy ? 'Waiting for Done By' : 'Pending'}
                    </span>
                  )}
                </div>
                {canAssign ? (
                  <label className="block space-y-1">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-muted">
                      Assigned user
                    </span>
                    <select
                      className={inputCls}
                      value={role === 'DONE_BY' ? doneByUserId : checkedByUserId}
                      onChange={(e) =>
                        role === 'DONE_BY' ? setDoneByUserId(e.target.value) : setCheckedByUserId(e.target.value)
                      }
                    >
                      <option value="">Unassigned (admin signs)</option>
                      {userOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {userDisplay(u)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p className="text-xs text-slate-700">
                    {assignedId
                      ? assignedUser
                        ? userDisplay(assignedUser)
                        : `Assigned user ${assignedId}`
                      : 'Unassigned (admin signs)'}
                  </p>
                )}
                {sig?.name ? (
                  <p className="text-[11px] leading-5 text-slate-700">
                    <span className="font-semibold">{String(sig.name)}</span>
                    {sig.employeeId ? ` (${String(sig.employeeId)})` : ''}
                    {sig.designation ? ` - ${String(sig.designation)}` : ''}
                    <br />
                    <span className="text-muted">
                      {sig.signedAt ? formatDate(String(sig.signedAt)) : ''}
                      {sig.method ? ` | e-Signature (${String(sig.method)})` : ''}
                    </span>
                  </p>
                ) : (
                  <p className="text-[11px] text-muted">No signature recorded yet.</p>
                )}
                {canSignRole(role) && (
                  <button
                    type="button"
                    onClick={() => {
                      setErr('');
                      setSignRole(role);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-accent-600 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-accent-700 hover:bg-accent-50"
                  >
                    <UserCheck size={12} /> Sign as {label}
                  </button>
                )}
                {!canSignRole(role) && !sig?.name && !isComplete && (
                  <p className="text-[10px] text-muted">
                    {waitingForDoneBy
                      ? 'Done By must sign this section first. Checked By can then review, sign or throw it back.'
                      : isAdmin
                        ? ''
                        : `Only the assigned ${label} user or an administrator can sign this role.`}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {canAssign && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={assign.isPending}
              onClick={() => assign.mutate()}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
            >
              {assign.isPending ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Save signer
              assignment
            </button>
            <span className="text-[10px] text-muted">
              Changing an assigned signer clears an existing signature for that role.
            </span>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-brand-950">Section entries</h2>
            <p className="mt-0.5 text-[11px] text-muted">
              Fill the fields, tables and images for this BMR section. Changes are stored with the batch and printed in
              the generated PDF.
            </p>
          </div>
        </div>

        {manualFields.length === 0 && manualTables.length === 0 && imageElements.length === 0 && (
          <p className="mt-3 rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
            This section has no manual fields, tables or images. Its content is populated automatically from batch data.
          </p>
        )}

        {imageElements.length > 0 && (
          <div className="mt-4 space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">Section images</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {imageElements.map((el) => {
                const p = el.props ?? {};
                const url = imageUrlOf(el, data);
                const uploaded = data[el.id] && typeof data[el.id] === 'object' ? data[el.id] : undefined;
                const isUploading = upload.isPending && upload.variables?.elementId === el.id;
                return (
                  <div key={el.id} className="space-y-2 rounded-xl border border-line bg-surface/40 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                        {String(p.label || p.alt || p.placeholder || el.type)}
                      </p>
                      {uploaded && (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          Uploaded
                        </span>
                      )}
                    </div>
                    <div className="flex min-h-[110px] items-center justify-center overflow-hidden rounded-lg border border-dashed border-line bg-white p-2">
                      {url ? (
                        <img src={url} alt={String(p.label || 'Section image')} className="max-h-48 object-contain" />
                      ) : (
                        <span className="text-[11px] text-muted">No image uploaded</span>
                      )}
                    </div>
                    {uploaded && (
                      <p className="text-[10px] text-muted">
                        {String(uploaded.originalName ?? 'Image')}
                        {uploaded.uploadedByName ? ` | Uploaded by ${String(uploaded.uploadedByName)}` : ''}
                        {uploaded.uploadedAt ? ` | ${formatDate(String(uploaded.uploadedAt))}` : ''}
                      </p>
                    )}
                    {editable ? (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-surface">
                        {isUploading ? <Loader2 size={12} className="animate-spin" /> : <ImageUp size={12} />}
                        {isUploading ? 'Uploading...' : uploaded ? 'Replace image' : 'Upload image'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          className="hidden"
                          disabled={isUploading}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            setMsg('');
                            setErr('');
                            upload.mutate({ elementId: el.id, file });
                          }}
                        />
                      </label>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {manualFields.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Fields</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {manualFields.map((el) => {
                const p = el.props ?? {};
                const label = String(p.label || el.type);
                const value = fieldValue(el.id);
                const type = el.type;
                const disabled = !editable;
                let input: React.ReactNode;
                if (type === 'checkbox') {
                  input = (
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={value === true || value === 'true' || value === 'Yes'}
                        onChange={(e) => setField(el.id, e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0b4f6c]"
                      />
                      {value === true || value === 'true' || value === 'Yes' ? 'Yes' : 'No'}
                    </label>
                  );
                } else if (type === 'textarea') {
                  input = (
                    <textarea
                      rows={Math.min(6, Math.max(2, Number(p.rows) || 3))}
                      disabled={disabled}
                      className={inputCls}
                      value={value ?? ''}
                      onChange={(e) => setField(el.id, e.target.value)}
                    />
                  );
                } else if (type === 'select' || type === 'radio') {
                  const options: string[] = Array.isArray(p.options) ? p.options.map(String) : [];
                  input = (
                    <select
                      disabled={disabled}
                      className={inputCls}
                      value={value ?? ''}
                      onChange={(e) => setField(el.id, e.target.value)}
                    >
                      <option value="">-- Select --</option>
                      {options.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  );
                } else if (type === 'yesno') {
                  input = (
                    <select
                      disabled={disabled}
                      className={inputCls}
                      value={value ?? ''}
                      onChange={(e) => setField(el.id, e.target.value)}
                    >
                      <option value="">-- Select --</option>
                      <option value="Yes">Yes</option>
                      <option value="No">No</option>
                    </select>
                  );
                } else if (type === 'passfail') {
                  input = (
                    <select
                      disabled={disabled}
                      className={inputCls}
                      value={value ?? ''}
                      onChange={(e) => setField(el.id, e.target.value)}
                    >
                      <option value="">-- Select --</option>
                      <option value="PASS">PASS</option>
                      <option value="FAIL">FAIL</option>
                    </select>
                  );
                } else if (type === 'date' || type === 'time' || type === 'datetime') {
                  input = (
                    <input
                      type={type === 'date' ? 'date' : type === 'time' ? 'time' : 'datetime-local'}
                      disabled={disabled}
                      className={inputCls}
                      value={typeof value === 'string' ? value : ''}
                      onChange={(e) => setField(el.id, e.target.value)}
                    />
                  );
                } else {
                  input = (
                    <input
                      type={type === 'number' || type === 'decimal' ? 'number' : 'text'}
                      step={type === 'decimal' ? 'any' : undefined}
                      disabled={disabled}
                      className={inputCls}
                      value={value ?? ''}
                      onChange={(e) => setField(el.id, e.target.value)}
                    />
                  );
                }
                return (
                  <label key={el.id} className="block space-y-1">
                    <span className="block text-[10.5px] font-medium text-slate-600">
                      {label}
                      {p.required === true ? <span className="text-rose-600"> *</span> : null}
                    </span>
                    {input}
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {manualTables.length > 0 && (
          <div className="mt-4 space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">Tables</h3>
            {manualTables.map((table) => {
              const p = table.props ?? {};
              const view = resolveTableView(table, data[table.id]);
              const rows = view.rows;
              const dataColumns = view.dataColumns;
              const rowLocked = p.lockRows === true;
              const canChangeRows = editable && !rowLocked;
              const setRows = (next: Array<Record<string, any>>) => setField(table.id, next);
              return (
                <div key={table.id} className="overflow-hidden rounded-lg border border-line">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[#eef2f5] px-3 py-1.5">
                    <div>
                      <p className="text-[11px] font-bold text-[#0b4f6c]">
                        {p.title || `Table - ${dataColumns.length} columns`}
                      </p>
                      {rowLocked && (
                        <p className="text-[10px] text-muted">
                          Row count is locked{p.rowsFromColumn ? ` (rows generated from ${String(p.rowsFromColumn)})` : ''}.
                        </p>
                      )}
                    </div>
                    {canChangeRows && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setRows([...rows, blankTableRow(dataColumns)])}
                          className="inline-flex items-center gap-1 rounded border border-line bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-surface"
                        >
                          <Plus size={10} /> Add row
                        </button>
                        <button
                          type="button"
                          disabled={rows.length <= 1}
                          onClick={() => setRows(rows.slice(0, -1))}
                          className="inline-flex items-center gap-1 rounded border border-line bg-white px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                        >
                          <Trash2 size={10} /> Remove last
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[540px] border-collapse text-[11px]">
                      <thead>
                        <tr className="bg-surface/70 text-left text-[10px] uppercase tracking-wide text-slate-500">
                          {view.columns.map((c) =>
                            c.isRowNumber ? (
                              <th
                                key="__rownum"
                                style={{ width: `${c.width}%` }}
                                className="border-b border-line px-2 py-1.5 text-center font-semibold"
                              >
                                {c.label}
                              </th>
                            ) : (
                              <th
                                key={c.id}
                                style={{ width: `${c.width}%` }}
                                className="border-b border-line px-2 py-1.5 font-semibold"
                              >
                                {c.label}
                                {p.columns?.find((pc: any) => String(pc.key) === c.key)?.required === true ? (
                                  <span className="text-rose-600"> *</span>
                                ) : null}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row, ri) => (
                          <tr key={ri} className="border-b border-line last:border-b-0">
                            {view.columns.map((c) => {
                              if (c.isRowNumber) {
                                const number = ri + 1 + (Number(p.rowNumberStart) || 0);
                                return (
                                  <td key="__rownum" className="px-2 py-1 text-center text-[10.5px] text-muted">
                                    {formatRn(number, String(p.rowNumberFormat || 'plain'))}
                                  </td>
                                );
                              }
                              const key = c.key;
                              const val = row?.[key];
                              const ctype = c.type;
                              const options: string[] = Array.isArray(c.options) ? c.options.map(String) : [];
                              const isFilledSignature =
                                val && typeof val === 'object' && ('name' in val || 'signedAt' in val);
                              return (
                                <td key={c.id} className="px-1.5 py-1 align-middle">
                                  {ctype === 'signature' || isFilledSignature ? (
                                    isFilledSignature ? (
                                      <span
                                        title={
                                          val.designation
                                            ? `${String(val.name)} - ${String(val.designation)}`
                                            : String(val.name ?? 'Signed')
                                        }
                                        className="block rounded bg-emerald-50/70 px-1.5 py-1 text-[10.5px] font-medium leading-4 text-emerald-900"
                                      >
                                        {String(val.name ?? '')}
                                        {val.signedAt ? (
                                          <span className="block text-[9px] font-normal text-emerald-700">
                                            {formatDate(String(val.signedAt))}
                                          </span>
                                        ) : null}
                                      </span>
                                    ) : (
                                      <span className="block px-1.5 py-1 text-[10px] text-muted">—</span>
                                    )
                                  ) : ctype === 'checkbox' ? (
                                    <input
                                      type="checkbox"
                                      disabled={!editable}
                                      checked={val === true || val === 'true' || val === 'Yes'}
                                      onChange={(e) => setRowCell(table.id, rows, ri, key, e.target.checked)}
                                      className="h-3.5 w-3.5 accent-[#0b4f6c]"
                                    />
                                  ) : ctype === 'select' || ctype === 'dropdown' ? (
                                    <select
                                      disabled={!editable}
                                      className={inputCls}
                                      value={val ?? ''}
                                      onChange={(e) => setRowCell(table.id, rows, ri, key, e.target.value)}
                                    >
                                      <option value="">--</option>
                                      {options.map((o) => (
                                        <option key={o} value={o}>
                                          {o}
                                        </option>
                                      ))}
                                    </select>
                                  ) : ctype === 'textarea' ? (
                                    <textarea
                                      rows={2}
                                      disabled={!editable}
                                      className={inputCls}
                                      value={val ?? ''}
                                      onChange={(e) => setRowCell(table.id, rows, ri, key, e.target.value)}
                                    />
                                  ) : (
                                    <input
                                      type={
                                        ctype === 'date'
                                          ? 'date'
                                          : ctype === 'time'
                                            ? 'time'
                                            : ctype === 'datetime'
                                              ? 'datetime-local'
                                              : ctype === 'number' || ctype === 'decimal'
                                                ? 'number'
                                                : 'text'
                                      }
                                      step={ctype === 'decimal' ? 'any' : undefined}
                                      disabled={!editable}
                                      className={inputCls}
                                      value={val ?? ''}
                                      onChange={(e) => setRowCell(table.id, rows, ri, key, e.target.value)}
                                    />
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {editable && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => {
                setMsg('');
                setErr('');
                save.mutate();
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-50"
            >
              {save.isPending ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save section data
            </button>
          </div>
        )}

        {signatureElements.length > 0 && (
          <p className="mt-3 text-[10px] text-muted">
            Signature boxes in this section:{' '}
            {signatureElements
              .map((el) => `${String(el.props?.label || 'Signature')} (${roleLabel(signatureRoleFor(el))})`)
              .join(', ')}
          </p>
        )}

        {msg && <p className="mt-3 text-xs text-emerald-700">{msg}</p>}
        {err && <p className="mt-3 text-xs text-rose-600">{err}</p>}
      </section>

      <ElectronicSignature
        open={signRole !== null}
        title={signRole ? `Sign as ${roleLabel(signRole)}` : 'Sign section'}
        statement={
          signRole
            ? `I confirm that I have ${signRole === 'DONE_BY' ? 'completed' : 'checked and verified'} section "${stage.title}" and its entries are accurate.`
            : ''
        }
        confirmLabel={signRole ? `Sign as ${roleLabel(signRole)}` : 'Sign'}
        onClose={() => setSignRole(null)}
        onConfirm={async ({ password, statement }) => {
          if (!signRole) return;
          // Persist the current entries first so mandatory-field validation and
          // signer auto-fill run against what the operator just entered.
          if (editable) await save.mutateAsync();
          await sign.mutateAsync({ role: signRole, password, statement });
          setSignRole(null);
        }}
      />
    </div>
  );
}

function formatRn(value: number, format: string): string {
  if (format === 'paddedDot') return `${String(value).padStart(2, '0')}.`;
  if (format === 'padded') return String(value).padStart(2, '0');
  return String(value);
}

function signatureRoleFor(el: SnapEl): SignatureRole {
  const explicit = String(el?.props?.signatureRole ?? '').toUpperCase();
  if (explicit === 'DONE_BY' || explicit === 'CHECKED_BY') return explicit as SignatureRole;
  const label = String(el?.props?.label ?? '');
  if (/check|verif|\bqa\b|quality|approv|authoriz/i.test(label)) return 'CHECKED_BY';
  return 'DONE_BY';
}
