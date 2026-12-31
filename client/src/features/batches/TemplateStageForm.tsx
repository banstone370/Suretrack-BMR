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
  hasFixedDefault,
  imageUrlOf,
  isManualField,
  isManualTable,
  isRowsFromColumnMatch,
  isSectionInstructionElement,
  isSignatureTableColumn,
  isTemplateAssignedRole,
  resolveTableView,
  roleLabelOf,
  sectionElements,
  signatureRoleOf,
  type SignRole,
  type SnapEl,
} from './bmrSectionUtils';
import {
  buildBatchDataContext,
  buildEtoContext,
  resolveBmrText,
  stripHtmlToText,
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

const pad2 = (n: number) => String(n).padStart(2, '0');
const localDateStr = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const localTimeStr = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const localDateTimeStr = (d: Date) => `${localDateStr(d)}T${localTimeStr(d)}`;
const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function dateTimeAttrs(kind: 'date' | 'time' | 'datetime', bounds: DateBounds): { min?: string; max?: string } {
  const { lower, now } = bounds;
  if (kind === 'date') {
    return {
      ...(lower ? { min: localDateStr(lower) } : {}),
      max: localDateStr(now),
    };
  }
  if (kind === 'time') {
    return {
      ...(lower && sameLocalDay(lower, now) ? { min: localTimeStr(lower) } : {}),
      max: localTimeStr(now),
    };
  }
  return {
    ...(lower ? { min: localDateTimeStr(lower) } : {}),
    max: localDateTimeStr(now),
  };
}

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

function cellDisplayValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') {
    const obj = value as Record<string, any>;
    const label = obj.name ?? obj.label ?? obj.title ?? obj.value;
    if (label !== undefined && label !== null && typeof label !== 'object') return String(label);
    return '';
  }
  return String(value);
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
  const firstRoleLabel = firstRole ? roleLabelOf(roles, firstRole.id) : 'first signer';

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
  const instructionElements = useMemo(
    () => elements.filter((el) => isSectionInstructionElement(el)),
    [elements],
  );
  const manualFields = useMemo(() => elements.filter(isManualField), [elements]);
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

  const canSignRole = (roleId: string): boolean => {
    if (locked || !isCurrentStage || isComplete || !roles.some((r) => r.id === roleId)) return false;
    if (roleSig(roleId)?.name) return false;
    const idx = roles.findIndex((r) => r.id === roleId);
    if (idx < 0) return false;
    const earlierSigned = roles.slice(0, idx).every((r) => Boolean(roleSig(r.id)?.name));
    if (!earlierSigned) return false;
    if (roles.slice(idx + 1).some((r) => Boolean(roleSig(r.id)?.name))) return false;
    return isAdmin || roleAssignedId(roleId) === user?.id;
  };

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
                {roles.map((r) => roleLabelOf(roles, r.id)).join(' → ')}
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
            const label = roleLabelOf(roles, role.id);
            const sig = roleSig(role.id);
            const assignedId = roleAssignedId(role.id);
            const assignedUser = userMap.get(assignedId);
            const templateAssigned = isTemplateAssignedRole(role);
            const waitingForPrevious =
              roleIndex > 0 && !roles.slice(0, roleIndex).every((r) => Boolean(roleSig(r.id)?.name));
            const previousLabel = roleIndex > 0 ? roleLabelOf(roles, roles[roleIndex - 1].id) : '';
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
                {canSignRole(role.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      setErr('');
                      setSignRole(role.id);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-accent-600 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-accent-700 hover:bg-accent-50"
                  >
                    <UserCheck size={12} /> Sign as {label}
                  </button>
                )}
                {!canSignRole(role.id) && !sig?.name && !isComplete && (
                  <p className="text-[10px] text-muted">
                    {waitingForPrevious
                      ? `${previousLabel} must sign this section first. ${label} can then review, sign or throw it back.`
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

        {(sectionInstructions || instructionElements.length > 0) && (
          <div className="mt-3 space-y-1.5 rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-sky-800">Section instructions</p>
            {sectionInstructions && (
              <p className="whitespace-pre-wrap text-[11px] leading-5 text-slate-700">{sectionInstructions}</p>
            )}
            {instructionElements.map((el, idx) => {
              const p = el.props ?? {};
              const alignClass =
                p.align === 'center' ? 'text-center' : p.align === 'right' ? 'text-right' : '';
              if (el.type === 'bulletList' || el.type === 'numberedList') {
                const items = Array.isArray(p.items)
                  ? p.items
                      .map((item: unknown) => resolveBmrText(String(item ?? ''), liveCtx, sectionHint, p.sopSelection))
                      .filter(Boolean)
                  : [];
                if (items.length === 0) return null;
                const listClass = `space-y-0.5 pl-5 text-[11px] leading-5 text-slate-700 ${alignClass}`;
                return el.type === 'numberedList' ? (
                  <ol key={`${el.id}-${idx}`} className={`list-decimal ${listClass}`}>
                    {items.map((item: string, i: number) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ol>
                ) : (
                  <ul key={`${el.id}-${idx}`} className={`list-disc ${listClass}`}>
                    {items.map((item: string, i: number) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                );
              }
              const raw = resolveBmrText(String(p.text ?? p.html ?? ''), liveCtx, sectionHint, p.sopSelection);
              const text = raw.includes('<') ? stripHtmlToText(raw) : raw;
              if (!text.trim()) return null;
              const heading =
                el.type === 'heading' || el.type === 'subheading' || p.bold === true;
              return (
                <p
                  key={`${el.id}-${idx}`}
                  className={`whitespace-pre-wrap text-[11px] leading-5 ${
                    heading ? 'font-semibold text-slate-800' : 'text-slate-700'
                  } ${p.underline ? 'underline' : ''} ${alignClass}`}
                >
                  {text}
                </p>
              );
            })}
          </div>
        )}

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
                const requiredImage = p.required === true;
                return (
                  <div
                    key={el.id}
                    className={`space-y-2 rounded-xl border bg-surface/40 p-3 ${
                      requiredImage && !url ? 'border-rose-300' : 'border-line'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                        {String(p.label || p.alt || p.placeholder || el.type)}
                        {requiredImage ? <span className="text-rose-600"> *</span> : null}
                      </p>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        {requiredImage && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              url
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {url ? 'Required · added' : 'Required'}
                          </span>
                        )}
                        {uploaded && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            Uploaded
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex min-h-[110px] items-center justify-center overflow-hidden rounded-lg border border-dashed border-line bg-white p-2">
                      {url ? (
                        <img src={url} alt={String(p.label || 'Section image')} className="max-h-48 object-contain" />
                      ) : (
                        <span className={`text-[11px] ${requiredImage ? 'font-medium text-rose-600' : 'text-muted'}`}>
                          {requiredImage ? 'Required image not uploaded' : 'No image uploaded'}
                        </span>
                      )}
                    </div>
                    {requiredImage && !url && (
                      <p className="text-[10px] font-medium text-rose-600">
                        This image is mandatory. Upload it before signing or completing this section.
                      </p>
                    )}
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
                const label = resolveBmrText(String(p.label || el.type), liveCtx, sectionHint, p.sopSelection);
                const fixedDefault = hasFixedDefault(p);
                const rawFieldValue = fixedDefault ? p.defaultValue : fieldValue(el.id);
                const value = fixedDefault
                  ? resolveBmrText(String(rawFieldValue ?? ''), liveCtx, sectionHint, p.sopSelection)
                  : rawFieldValue;
                const type = el.type;
                const disabled = !editable || fixedDefault;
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
                  const attrs = dateTimeAttrs(type, dateBounds);
                  input = (
                    <input
                      type={type === 'date' ? 'date' : type === 'time' ? 'time' : 'datetime-local'}
                      min={attrs.min}
                      max={attrs.max}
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
                      {p.required === true && !fixedDefault ? <span className="text-rose-600"> *</span> : null}
                      {fixedDefault ? (
                        <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-500">
                          Template (locked)
                        </span>
                      ) : null}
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
              const view = resolveTableView(table, data[table.id], liveCtx);
              const templateView = resolveTableView(table, undefined, liveCtx);
              const rows = view.rows;
              const dataColumns = view.dataColumns;
              const rowsFromColumn = String(p.rowsFromColumn ?? '').trim();
              const rowLocked = p.lockRows === true || Boolean(rowsFromColumn);
              const canChangeRows = editable && !rowLocked;
              const setRows = (next: Array<Record<string, any>>) => setField(table.id, next);
              const findColumnDef = (c: { id?: string; key?: string }) =>
                (Array.isArray(p.columns) ? (p.columns as Array<Record<string, any>>) : []).find(
                  (pc) => String(pc.key) === String(c.key) || String(pc.id) === String(c.id),
                );
              return (
                <div key={table.id} className="overflow-hidden rounded-lg border border-line">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[#eef2f5] px-3 py-1.5">
                    <div>
                      <p className="text-[11px] font-bold text-[#0b4f6c]">
                        {p.title
                          ? resolveBmrText(p.title, liveCtx, sectionHint, p.sopSelection)
                          : `Table - ${dataColumns.length} columns`}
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
                          {view.columns.map((c) => {
                            if (c.isRowNumber) {
                              return (
                                <th
                                  key="__rownum"
                                  style={{ width: `${c.width}%` }}
                                  className="border-b border-line px-2 py-1.5 text-center font-semibold"
                                >
                                  {c.label}
                                </th>
                              );
                            }
                            const columnDef = findColumnDef({ id: c.id, key: c.key });
                            const columnMeta = {
                              ...(columnDef ?? {}),
                              id: columnDef?.id ?? c.id,
                              key: c.key,
                              label: columnDef?.label ?? c.label,
                              type: columnDef?.type ?? c.type,
                            };
                            const autoFilled = isSignatureTableColumn(columnMeta, roles);
                            const fixedColumn =
                              hasFixedDefault(columnDef) || isRowsFromColumnMatch(p, columnMeta);
                            return (
                              <th
                                key={c.id}
                                style={{ width: `${c.width}%` }}
                                className="border-b border-line px-2 py-1.5 font-semibold"
                              >
                                {c.label}
                                {columnDef?.required === true && !autoFilled && !fixedColumn ? (
                                  <span className="text-rose-600"> *</span>
                                ) : null}
                              </th>
                            );
                          })}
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
                              const columnDef = findColumnDef({ id: c.id, key });
                              const columnMeta = {
                                ...(columnDef ?? {}),
                                id: columnDef?.id ?? c.id,
                                key,
                                label: columnDef?.label ?? c.label,
                                type: columnDef?.type ?? c.type,
                              };
                              const autoFilled = isSignatureTableColumn(columnMeta, roles);
                              const generatedColumn = isRowsFromColumnMatch(p, columnMeta);
                              const fixedColumn =
                                generatedColumn || hasFixedDefault(columnDef);
                              const isFilledSignature =
                                val && typeof val === 'object' && ('name' in val || 'signedAt' in val);
                              if (autoFilled || isFilledSignature) {
                                return (
                                  <td key={c.id} className="px-1.5 py-1 align-middle">
                                    {isFilledSignature ? (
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
                                      <span
                                        title="Auto-filled when the assigned role signs off"
                                        className="block px-1.5 py-1 text-[10px] text-muted"
                                      >
                                        —
                                      </span>
                                    )}
                                  </td>
                                );
                              }
                              if (fixedColumn) {
                                const lockedValue = generatedColumn
                                  ? templateView.rows[ri]?.[key] ?? val ?? ''
                                  : columnDef?.defaultValue ?? '';
                                return (
                                  <td key={c.id} className="px-1.5 py-1 align-middle">
                                    <span
                                      title="Pre-filled by the BMR template and locked in batch filling"
                                      className="block min-h-[1.35rem] whitespace-pre-wrap rounded bg-slate-50 px-1.5 py-1 text-[10.5px] text-slate-600"
                                    >
                                      {resolveBmrText(cellDisplayValue(lockedValue), liveCtx, sectionHint) || '—'}
                                    </span>
                                  </td>
                                );
                              }
                              return (
                                <td key={c.id} className="px-1.5 py-1 align-middle">
                                  {ctype === 'checkbox' ? (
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
                                      min={
                                        ctype === 'date' || ctype === 'time' || ctype === 'datetime'
                                          ? dateTimeAttrs(ctype, dateBounds).min
                                          : undefined
                                      }
                                      max={
                                        ctype === 'date' || ctype === 'time' || ctype === 'datetime'
                                          ? dateTimeAttrs(ctype, dateBounds).max
                                          : undefined
                                      }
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

        {signatureElements.length > 0 && (
          <p className="mt-3 text-[10px] text-muted">
            Signature boxes in this section:{' '}
            {signatureElements
              .map((el) => {
                const roleId = signatureRoleOf(el, roles);
                return `${String(el.props?.label || 'Signature')} (${
                  roleId ? roleLabelOf(roles, roleId) : 'Unmapped role'
                })`;
              })
              .join(', ')}
          </p>
        )}

        {msg && <p className="mt-3 text-xs text-emerald-700">{msg}</p>}
        {err && <p className="mt-3 text-xs text-rose-600">{err}</p>}
      </section>

      <ElectronicSignature
        open={signRole !== null}
        title={signRole ? `Sign as ${roleLabelOf(roles, signRole)}` : 'Sign section'}
        statement={
          signRole
            ? `I confirm that I have reviewed and signed section "${stage.title}" as ${roleLabelOf(roles, signRole)} and its entries are accurate.`
            : ''
        }
        confirmLabel={signRole ? `Sign as ${roleLabelOf(roles, signRole)}` : 'Sign'}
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

