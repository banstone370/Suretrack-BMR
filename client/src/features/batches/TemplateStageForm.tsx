import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ElectronicSignature } from '../../components/forms/ElectronicSignature';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/utils';
import type { ApiResponse, BatchDetail, ProcessStage, UserOption } from '../../types';
import { useAuth } from '../auth/AuthContext';
import {
  cleanBmrData,
  errMessage,
  isManualTable,
  isTemplateAssignedRole,
  resolveSectionSignatureBindings,
  roleDisplayLabel,
  roleLabelOf,
  sectionElements,
  type SignRole,
  type SnapEl,
} from './bmrSectionUtils';
import { BmrStageLayout } from './BmrStageLayout';
import {
  buildBatchDataContext,
  buildEtoContext,
  resolveBmrText,
} from '../bmr-templates/resolve';

interface EtoCartridge {
  _id: string;
  cartridgeBatchNo: string;
  manufacturer: string;
  receivedDate?: string;
  expiryDate: string;
  quantityGrams?: number;
  stockQuantity?: number;
  status: string;
  usedByBatches?: Array<{
    batchId?: string;
    batchNo?: string;
    sectionId?: string;
    usedAt?: string;
  }>;
}

function etoStockOf(c: Pick<EtoCartridge, 'stockQuantity' | 'status'>): number {
  if (typeof c.stockQuantity === 'number' && Number.isFinite(c.stockQuantity)) return Math.max(0, c.stockQuantity);
  return c.status === 'USED' ? 0 : 1;
}

const ETO_SECTION_RE = /steriliz|sterilisation|\beto\b|ethylene\s*oxide/i;
const NON_ETO_SECTION_RE =
  /sterility\s*(?:test|record)|sterile\s*test|bacterial\s*endotoxin|(?:\bbet\b)\s*(?:test|record)|endotoxin\s*test/i;

interface Props {
  batch: BatchDetail;
  sectionId: string;
  stage: ProcessStage;
  locked: boolean;
}

const inputCls =
  'w-full rounded-md border border-line bg-white px-2 py-1 text-xs text-ink outline-none focus:border-accent-500 focus:ring-1 focus:ring-accent-300 disabled:bg-slate-50 disabled:text-slate-500';


interface DateBounds {
  lower: Date | null;
  now: Date;
}

const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function parseLocalDateOnlyClient(value: string): Date | null {
  const v = value.trim();
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return null;
}

function parseLocalDateTimeClient(value: string): Date | null {
  const v = value.trim();
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    return new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6] ?? 0),
    );
  }
  m = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})[ T](\d{1,2}):(\d{2})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]));
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseTimeOfDayClient(value: string): { minutes: number } | null {
  const m = value.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return { minutes: h * 60 + min };
}

function validateStageDateTimes(
  elements: SnapEl[],
  data: Record<string, any>,
  bounds: DateBounds,
): string | null {
  const { lower, now } = bounds;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const lowerDay = lower ? new Date(lower.getFullYear(), lower.getMonth(), lower.getDate()) : null;
  const check = (label: string, kind: string, raw: unknown): string | null => {
    if (raw === undefined || raw === null) return null;
    const value = String(raw).trim();
    if (!value) return null;
    if (kind === 'date') {
      const d = parseLocalDateOnlyClient(value);
      if (!d) return null;
      if (d.getTime() > today.getTime()) return `${label} cannot be later than today`;
      if (lowerDay && d.getTime() < lowerDay.getTime()) {
        return `${label} cannot be earlier than the previous stage / manufacturing date`;
      }
    } else if (kind === 'datetime') {
      const d = parseLocalDateTimeClient(value);
      if (!d) return null;
      if (d.getTime() > now.getTime() + 60_000) {
        return `${label} cannot be later than the current date/time`;
      }
      if (lower && d.getTime() < lower.getTime() - 60_000) {
        return `${label} cannot be earlier than the previous stage / manufacturing date`;
      }
    } else if (kind === 'time') {
      const t = parseTimeOfDayClient(value);
      if (!t) return null;
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      if (t.minutes > nowMinutes) return `${label} cannot be later than the current time`;
      if (lower && sameLocalDay(lower, now)) {
        const lowerMinutes = lower.getHours() * 60 + lower.getMinutes();
        if (t.minutes < lowerMinutes) return `${label} cannot be earlier than the previous stage time`;
      }
    }
    return null;
  };
  for (const el of elements) {
    const type = String(el.type);
    const props = (el.props ?? {}) as Record<string, any>;
    if (type === 'date' || type === 'time' || type === 'datetime') {
      const e = check(String(props.label || el.id), type, data[el.id]);
      if (e) return e;
    } else if (type === 'table') {
      const cols: Array<Record<string, any>> = Array.isArray(props.columns) ? props.columns : [];
      const rows: Array<Record<string, any>> = Array.isArray(data[el.id]) ? data[el.id] : [];
      for (let ri = 0; ri < rows.length; ri += 1) {
        const row = rows[ri];
        if (!row || typeof row !== 'object') continue;
        for (const col of cols) {
          const ct = String(col.type ?? '');
          if (ct !== 'date' && ct !== 'time' && ct !== 'datetime') continue;
          const key = String(col.key ?? col.id ?? '');
          const e = check(
            `${String(props.title || 'Table')} row ${ri + 1} - ${String(col.label || key)}`,
            ct,
            row[key],
          );
          if (e) return e;
        }
      }
    }
  }
  return null;
}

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
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [signRole, setSignRole] = useState<string | null>(null);

  const roles: SignRole[] = useMemo(() => {
    if (Array.isArray(stage.signRoles) && stage.signRoles.length > 0) return stage.signRoles;
    const mode = stage.signatureMode ?? 'BOTH';
    const ids =
      stage.requiredRoles && stage.requiredRoles.length > 0
        ? stage.requiredRoles
        : mode === 'BOTH'
          ? ['DONE_BY', 'CHECKED_BY']
          : [mode];
    return ids.map((id) => ({ id, label: roleLabelOf([], id) }));
  }, [stage.signRoles, stage.requiredRoles, stage.signatureMode]);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const role of roles) {
      const templateAssigned = String(role.userId ?? '').trim();
      const fallback =
        stage.roleAssignments?.[role.id] ??
        (role.id === 'DONE_BY' ? stage.doneByUserId : role.id === 'CHECKED_BY' ? stage.checkedByUserId : '') ??
        '';
      next[role.id] = templateAssigned || fallback;
    }
    setAssignments(next);
  }, [roles, stage.roleAssignments, stage.doneByUserId, stage.checkedByUserId]);

  // Keep local entry state in sync after server actions (sign auto-fills table
  // signer names, throwback/reopen clears them).
  useEffect(() => {
    setData({ ...(batch.bmrData ?? {}) });
  }, [batch.bmrData]);

  const roleSig = (roleId: string): Record<string, any> | undefined => {
    const direct = stage.roleSignatures?.[roleId];
    if (direct) return direct;
    if (roleId === 'DONE_BY') return stage.doneBy;
    if (roleId === 'CHECKED_BY') return stage.checkedBy;
    return undefined;
  };
  const roleAssignedId = (roleId: string): string => {
    const role = roles.find((r) => r.id === roleId);
    const templateAssigned = String(role?.userId ?? '').trim();
    if (templateAssigned) return templateAssigned;
    if (assignments[roleId] !== undefined) return assignments[roleId];
    if (roleId === 'DONE_BY') return stage.doneByUserId ?? '';
    if (roleId === 'CHECKED_BY') return stage.checkedByUserId ?? '';
    return '';
  };

  const isAdmin = hasPermission('products:manage');
  const isEditor = hasPermission('batches:edit_production');
  const isComplete = stage.state === 'complete' || stage.lockState === 'COMPLETE';
  const signedCount = roles.filter((r) => Boolean(roleSig(r.id)?.name)).length;
  const firstRole = roles[0];
  const firstRoleSigned = Boolean(firstRole && roleSig(firstRole.id));
  const firstRoleAssigned = Boolean(firstRole && roleAssignedId(firstRole.id) === user?.id);
  const entriesLocked = signedCount > 0;
  const awaitingReview = signedCount > 0 && signedCount < roles.length;
  const isCurrentStage = stage.state === 'current';
  const editable = !locked && isCurrentStage && !isComplete && !entriesLocked && (isAdmin || isEditor || firstRoleAssigned);
  const editableAssignRoles = roles.filter((role) => !isTemplateAssignedRole(role));
  const canAssign = !locked && isCurrentStage && isAdmin && !isComplete && editableAssignRoles.length > 0;
  const canThrowback =
    !locked &&
    isCurrentStage &&
    !isComplete &&
    !entriesLocked &&
    roles.length >= 2 &&
    firstRoleSigned &&
    (isAdmin || roles.slice(1).some((r) => roleAssignedId(r.id) === user?.id));
  const firstRoleLabel = firstRole ? roleDisplayLabel(roles, firstRole.id) : 'first signer';

  const doc = batch.bmrTemplateSnapshot?.document as
    | {
        settings?: { etoStockEnabled?: boolean };
        sections?: Array<{
          id: string;
          key?: string;
          title?: string;
          instructions?: string;
          elements?: SnapEl[];
        }>;
      }
    | undefined;
  const elements = useMemo(() => sectionElements(doc, sectionId), [doc, sectionId]);
  const sectionDef = useMemo(
    () => (doc?.sections ?? []).find((s) => String(s.id) === String(sectionId)),
    [doc, sectionId],
  );
  const sectionHint = useMemo(
    () => [sectionDef?.title, sectionDef?.key, sectionDef?.instructions].filter(Boolean).join(' '),
    [sectionDef],
  );
  const batchCtx = useMemo(() => buildBatchDataContext(batch as unknown as Record<string, any>), [batch]);
  const liveEtoSnapshot = data.__etoBatch;
  const liveCtx = useMemo(
    () => ({ ...batchCtx, eto: buildEtoContext(liveEtoSnapshot) }),
    [batchCtx, liveEtoSnapshot],
  );
  const etoStockEnabled = doc?.settings?.etoStockEnabled === true;
  const etoApplicable = useMemo(() => {
    if (!etoStockEnabled) return false;
    const hint = [sectionId, sectionDef?.key, sectionDef?.title, sectionDef?.instructions].filter(Boolean).join(' ');
    if (NON_ETO_SECTION_RE.test(hint)) return false;
    return ETO_SECTION_RE.test(hint);
  }, [etoStockEnabled, sectionId, sectionDef]);

  const sectionInstructions = resolveBmrText(
    String(sectionDef?.instructions ?? '').trim(),
    liveCtx,
    sectionHint,
    (sectionDef as { sopSelection?: string } | undefined)?.sopSelection,
  );
  const layoutElements = (sectionDef?.elements ?? []) as SnapEl[];
  const signatureBindings = useMemo(
    () => resolveSectionSignatureBindings(layoutElements, roles),
    [layoutElements, roles],
  );
  const manualTables = useMemo(() => elements.filter(isManualTable), [elements]);
  const dateBounds = useMemo<DateBounds>(() => {
    const stages = batch.processStages ?? [];
    const idx = stages.findIndex((s) => s.sectionId === sectionId);
    let lower: Date | null = null;
    if (idx > 0) {
      for (let i = idx - 1; i >= 0; i -= 1) {
        const completedAt = stages[i]?.completedAt;
        if (!completedAt) continue;
        const d = new Date(completedAt);
        if (!Number.isNaN(d.getTime())) {
          lower = d;
          break;
        }
      }
    }
    if (!lower && batch.manufacturingDate) {
      const d = new Date(batch.manufacturingDate);
      if (!Number.isNaN(d.getTime())) lower = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
    return { lower, now: new Date() };
  }, [batch.processStages, batch.manufacturingDate, sectionId]);

  const usersQuery = useQuery({
    queryKey: ['users', 'options'],
    queryFn: async () => {
      const { data: res } = await api.get<ApiResponse<UserOption[]>>('/users/options');
      return res.data;
    },
  });
  const userOptions = usersQuery.data ?? [];
  const userMap = useMemo(() => new Map(userOptions.map((u) => [u.id, u])), [userOptions]);

  const cartridgesQuery = useQuery({
    queryKey: ['eto-cartridges'],
    enabled: etoApplicable,
    queryFn: async () => {
      const { data: res } = await api.get<ApiResponse<EtoCartridge[]>>('/eto-cartridges');
      return res.data;
    },
  });
  const cartridges = cartridgesQuery.data ?? [];

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['batch', batch.id] });
    void queryClient.invalidateQueries({ queryKey: ['batches'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['eto-cartridges'] });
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
      const roleAssignments = Object.fromEntries(
        editableAssignRoles.map((r) => [r.id, assignments[r.id] || null]),
      );
      const { data: res } = await api.put<ApiResponse<BatchDetail>>(
        `/batches/${batch.id}/template-stages/${sectionId}/assign`,
        { roleAssignments },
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
    mutationFn: async (body: { role: string; password: string; statement: string }) => {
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
      setMsg(`Section thrown back to ${firstRoleLabel} for correction.`);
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

  const setField = (id: string, value: unknown) => setData((prev) => ({ ...prev, [id]: value }));

  const signDisabledReason = (roleId: string): string => {
    const role = roles.find((r) => r.id === roleId);
    if (!role) return 'This sign-off role is not configured for the section.';
    const label = roleDisplayLabel(roles, role.id);
    if (roleSig(roleId)?.name) return `${label} has already signed this section.`;
    if (isComplete) return 'This section is complete. Reopen the stage to change signatures.';
    if (locked) return 'This batch is locked and cannot be signed.';
    if (!isCurrentStage) return 'This is not the current stage. Complete earlier stages first.';
    const idx = roles.findIndex((r) => r.id === roleId);
    const earlier = roles.slice(0, idx).find((r) => !roleSig(r.id)?.name);
    if (earlier) return `${roleDisplayLabel(roles, earlier.id)} must sign this section first.`;
    if (roles.slice(idx + 1).some((r) => Boolean(roleSig(r.id)?.name))) {
      return 'A later sign-off role has already signed this section.';
    }
    if (!(isAdmin || roleAssignedId(roleId) === user?.id)) {
      return `Only the assigned ${label} user or an administrator can sign this role.`;
    }
    return '';
  };

  const canSignRole = (roleId: string): boolean =>
    roles.some((r) => r.id === roleId) && signDisabledReason(roleId) === '';

  const etoSelection =
    data.__etoBatch && typeof data.__etoBatch === 'object'
      ? (data.__etoBatch as Record<string, any>)
      : null;
  const selectedEtoId = String(etoSelection?.cartridgeId ?? '').trim();
  const isAllocatedToBatch = (c: EtoCartridge): boolean =>
    (c.usedByBatches ?? []).some(
      (u) => String(u.batchId ?? '') === String(batch.id) && u.sectionId === '__batch__',
    );
  const allocatedEtoOptions = cartridges.filter(isAllocatedToBatch);
  // Product batches must be registered to an ETO cartridge on the ETO
  // Cartridges page first; only registered cartridges can be used here.
  const etoOptions = cartridges.filter((c) => isAllocatedToBatch(c) || c._id === selectedEtoId);
  const selectedEtoInList = etoOptions.some((c) => c._id === selectedEtoId);
  const selectedEtoAllocated = etoOptions.some(
    (c) => c._id === selectedEtoId && isAllocatedToBatch(c),
  );
  const setEtoSelection = (id: string) => {
    if (!id) {
      setData((prev) => {
        const next = { ...prev };
        delete next.__etoBatch;
        return next;
      });
      return;
    }
    const cartridge = cartridges.find((c) => c._id === id);
    if (!cartridge) return;
    setData((prev) => ({
      ...prev,
      __etoBatch: {
        cartridgeId: cartridge._id,
        cartridgeBatchNo: cartridge.cartridgeBatchNo,
        manufacturer: cartridge.manufacturer,
        expiryDate: cartridge.expiryDate,
        ...(cartridge.receivedDate ? { receivedDate: cartridge.receivedDate } : {}),
        ...(typeof cartridge.quantityGrams === 'number' ? { quantityGrams: cartridge.quantityGrams } : {}),
        usedAt: new Date().toISOString(),
      },
    }));
  };

  return (
    <div className="space-y-4">
      {isComplete && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800">
          <CheckCircle2 size={13} /> This section is complete and locked. Reopen the stage to change entries or
          signatures.
        </div>
      )}
      {!isComplete && stage.throwbackReason && !firstRoleSigned && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          <RotateCcw size={13} className="mt-0.5 shrink-0" />
          <span>
            Thrown back to {firstRoleLabel}
            {stage.thrownBackByName ? ` by ${stage.thrownBackByName}` : ''}
            {stage.thrownBackAt ? ` on ${formatDate(stage.thrownBackAt)}` : ''}. Reason: {stage.throwbackReason}
          </span>
        </div>
      )}
      {!isComplete && awaitingReview && (
        <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-900">
          <ShieldCheck size={13} /> A sign-off has been recorded. Entries are read-only pending the remaining sign-off
          role(s) — the next assigned signer can sign or throw the section back to {firstRoleLabel}.
        </div>
      )}
      {!isComplete && entriesLocked && !awaitingReview && (
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-slate-600">
          <ShieldCheck size={13} /> Entries are locked because the required signature has been recorded.
        </div>
      )}
      {!isComplete && !editable && !entriesLocked && (
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-slate-600">
          <ShieldCheck size={13} /> You have read-only access. Only the assigned {firstRoleLabel} user or users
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
                {roles.map((r) => roleDisplayLabel(roles, r.id)).join(' → ')}
              </span>
              .{' '}
              {roles.length > 1
                ? `Sign-off roles sign in sequence. Entries stay editable until the first sign-off, then become read-only; later roles can sign or throw back to ${firstRoleLabel}.`
                : 'Mandatory fields must be completed before signing.'}{' '}
              Administrators can sign any enabled role. Signers assigned in the BMR template are locked and cannot be
              reassigned or unassigned from batch filling.
            </p>
          </div>
          {canThrowback && (
            <button
              type="button"
              disabled={throwback.isPending}
              onClick={() => {
                const reason = window.prompt(`Reason for throwing this section back to ${firstRoleLabel}`);
                if (reason?.trim()) {
                  setMsg('');
                  setErr('');
                  throwback.mutate(reason.trim());
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              {throwback.isPending ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Throw
              back to {firstRoleLabel}
            </button>
          )}
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {roles.map((role, roleIndex) => {
            const label = roleDisplayLabel(roles, role.id);
            const sig = roleSig(role.id);
            const assignedId = roleAssignedId(role.id);
            const assignedUser = userMap.get(assignedId);
            const templateAssigned = isTemplateAssignedRole(role);
            const waitingForPrevious =
              roleIndex > 0 && !roles.slice(0, roleIndex).every((r) => Boolean(roleSig(r.id)?.name));
            const previousLabel = roleIndex > 0 ? roleDisplayLabel(roles, roles[roleIndex - 1].id) : '';
            return (
              <div key={role.id} className="space-y-2 rounded-xl border border-line bg-surface/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-brand-900">{label}</p>
                  {sig?.name ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                      <CheckCircle2 size={11} /> Signed
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                      {waitingForPrevious ? `Waiting for ${previousLabel}` : 'Pending'}
                    </span>
                  )}
                </div>
                {canAssign && !templateAssigned ? (
                  <label className="block space-y-1">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-muted">
                      Assigned user
                    </span>
                    <select
                      className={inputCls}
                      value={assignments[role.id] ?? ''}
                      onChange={(e) =>
                        setAssignments((prev) => ({ ...prev, [role.id]: e.target.value }))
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
                  <div className="space-y-0.5">
                    <p className="text-xs text-slate-700">
                      {assignedId
                        ? assignedUser
                          ? userDisplay(assignedUser)
                          : `Assigned user ${assignedId}`
                        : 'Unassigned (admin signs)'}
                    </p>
                    {templateAssigned && (
                      <p className="text-[10px] font-medium text-sky-700">
                        Assigned in BMR template — locked in batch filling
                      </p>
                    )}
                  </div>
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
                {!sig?.name && (
                  <>
                    <button
                      type="button"
                      disabled={!canSignRole(role.id)}
                      title={
                        canSignRole(role.id)
                          ? `Sign as ${label}`
                          : signDisabledReason(role.id)
                      }
                      onClick={() => {
                        if (!canSignRole(role.id)) return;
                        setErr('');
                        setSignRole(role.id);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-accent-600 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-accent-700 hover:bg-accent-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-slate-50"
                    >
                      <UserCheck size={12} /> Sign as {label}
                    </button>
                    {!canSignRole(role.id) && !isComplete && (
                      <p className="text-[10px] text-muted">
                        {signDisabledReason(role.id)}
                        {waitingForPrevious
                          ? ` ${label} can then review, sign or throw it back.`
                          : ''}
                      </p>
                    )}
                  </>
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
              Only roles not assigned in the BMR template can be reassigned in batch filling. Changing an assigned
              signer clears an existing signature for that role.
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

        {etoApplicable && (
          <div className="mt-3 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                ETO cartridge batch
              </p>
              {selectedEtoId && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                  {selectedEtoAllocated ? 'Registered to this batch' : 'Reserved for this section'}
                </span>
              )}
            </div>
            <label className="block space-y-1">
              <span className="block text-[10.5px] font-medium text-slate-600">Select ETO batch</span>
              <select
                className={inputCls}
                disabled={
                  !editable ||
                  cartridgesQuery.isLoading ||
                  (allocatedEtoOptions.length === 0 && !selectedEtoId)
                }
                value={selectedEtoId}
                onChange={(e) => setEtoSelection(e.target.value)}
              >
                {allocatedEtoOptions.length === 0 && (
                  <option value="">-- No ETO batch registered to this batch --</option>
                )}
                {etoOptions.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.cartridgeBatchNo} — {c.manufacturer} — stock {etoStockOf(c)} — exp {formatDate(c.expiryDate)}
                    {c._id === selectedEtoId ? ' (selected)' : ''}
                  </option>
                ))}
                {selectedEtoId && !selectedEtoInList && (
                  <option value={selectedEtoId}>
                    {String(etoSelection?.cartridgeBatchNo || selectedEtoId)} — selected
                  </option>
                )}
              </select>
            </label>
            {selectedEtoId ? (
              <p className="text-[10.5px] leading-5 text-slate-700">
                <span className="font-semibold">{String(etoSelection?.cartridgeBatchNo || selectedEtoId)}</span>
                {etoSelection?.manufacturer ? ` · ${String(etoSelection.manufacturer)}` : ''}
                {etoSelection?.expiryDate ? ` · Exp ${formatDate(String(etoSelection.expiryDate))}` : ''}
                {etoSelection?.usedAt ? ` · Selected ${formatDate(String(etoSelection.usedAt))}` : ''}
              </p>
            ) : (
              <p className="text-[10.5px] text-slate-600">
                {cartridgesQuery.isLoading
                  ? 'Loading ETO cartridge batches…'
                  : cartridgesQuery.isError
                    ? 'Could not load ETO cartridge batches.'
                    : allocatedEtoOptions.length === 0
                      ? 'No ETO cartridge is registered to this product batch. Register the batch on the ETO Cartridges page first.'
                      : 'No ETO batch selected for this section.'}
              </p>
            )}
            <p className="text-[10px] text-muted">
              ETO stock is managed manually on the ETO Cartridges page: click Use against a cartridge and select this
              product batch. Only cartridges registered to this batch are available here, and the registered ETO values
              fill table cells and label placeholders automatically.
            </p>
          </div>
        )}

        {sectionInstructions && (
          <div className="mt-3 whitespace-pre-wrap rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-2.5 text-[11px] italic leading-5 text-slate-700">
            {sectionInstructions}
          </div>
        )}

        {layoutElements.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
            This section has no content elements. Its data is populated automatically from batch records.
          </p>
        ) : (
          <div className="mt-4">
            <BmrStageLayout
              elements={layoutElements}
              ctx={liveCtx}
              sectionHint={sectionHint}
              data={data}
              roles={roles}
              signatureBindings={signatureBindings}
              editable={editable}
              dateBounds={dateBounds}
              setField={setField}
              onUploadImage={(el, file) => {
                setMsg('');
                setErr('');
                upload.mutate({ elementId: el.id, file });
              }}
              uploadingElementId={upload.isPending ? upload.variables?.elementId : undefined}
              canSignRole={canSignRole}
              signDisabledReason={signDisabledReason}
              onSignRole={(roleId) => {
                setErr('');
                setSignRole(roleId);
              }}
            />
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
                const dateError = validateStageDateTimes(elements, data, {
                  lower: dateBounds.lower,
                  now: new Date(),
                });
                if (dateError) {
                  setErr(dateError);
                  return;
                }
                save.mutate();
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-50"
            >
              {save.isPending ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save section data
            </button>
          </div>
        )}

        {msg && <p className="mt-3 text-xs text-emerald-700">{msg}</p>}
        {err && <p className="mt-3 text-xs text-rose-600">{err}</p>}
      </section>

      <ElectronicSignature
        open={signRole !== null}
        title={signRole ? `Sign as ${roleDisplayLabel(roles, signRole)}` : 'Sign section'}
        statement={
          signRole
            ? `I confirm that I have reviewed and signed section "${stage.title}" as ${roleDisplayLabel(roles, signRole)} and its entries are accurate.`
            : ''
        }
        confirmLabel={signRole ? `Sign as ${roleDisplayLabel(roles, signRole)}` : 'Sign'}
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

