import type { IBatch } from '../models/Batch.js';
import { RecordLockState } from '../types/enums.js';
import { normalizeSignRoles, type LegacySignatureMode, type SignRoleDef } from '../services/bmrSignRoles.js';

export type TemplateSignatureMode = LegacySignatureMode;
export interface TemplateSignRole extends SignRoleDef {}

export function normalizeSignatureMode(value: unknown): TemplateSignatureMode {
  return value === 'DONE_BY' || value === 'CHECKED_BY' || value === 'BOTH' ? value : 'BOTH';
}

/** Legacy helper retained for callers that still only know a signature mode. */
export function requiredSignatureRoles(mode: TemplateSignatureMode): string[] {
  if (mode === 'DONE_BY') return ['DONE_BY'];
  if (mode === 'CHECKED_BY') return ['CHECKED_BY'];
  return ['DONE_BY', 'CHECKED_BY'];
}

export interface TemplateStageInfo {
  sectionId: string;
  key: string;
  title: string;
  order: number;
  signatureMode: TemplateSignatureMode;
  signRoles: SignRoleDef[];
  requiredRoles: string[];
  defaultDoneByUserId?: string;
  defaultCheckedByUserId?: string;
}

export interface ProcessStageView extends Omit<TemplateStageInfo, 'signRoles'> {
  label: string;
  state: 'complete' | 'current' | 'upcoming';
  lockState: string;
  signRoles: Array<{ id: string; label: string; userId?: string }>;
  roleAssignments: Record<string, string>;
  roleSignatures: Record<string, Record<string, unknown>>;
  completedAt?: string;
  completedByName?: string;
  completedByRole?: string;
  signature?: Record<string, unknown>;
  doneByUserId?: string;
  checkedByUserId?: string;
  doneBy?: Record<string, unknown>;
  checkedBy?: Record<string, unknown>;
  throwbackReason?: string;
  thrownBackAt?: string;
  thrownBackByName?: string;
}

interface TemplateSnapshotLike {
  document?: {
    sections?: Array<Record<string, unknown>>;
  };
}

/** Ordered sections of the snapshotted BMR document (one process stage per section). */
export function templateSectionsForBatch(
  batch: { bmrTemplateSnapshot?: TemplateSnapshotLike },
): TemplateStageInfo[] {
  const snap = batch.bmrTemplateSnapshot as TemplateSnapshotLike | undefined;
  const sections = snap?.document?.sections;
  if (!Array.isArray(sections) || sections.length === 0) return [];
  const seen = new Set<string>();
  const out: TemplateStageInfo[] = [];
  sections.forEach((raw, index) => {
    const id = String(raw?.id ?? '').trim() || `sec_${index + 1}`;
    const uniqueId = seen.has(id) ? `${id}_${index + 1}` : id;
    seen.add(uniqueId);
    const signRoles = normalizeSignRoles(raw ?? {});
    const legacyMode =
      signRoles.length === 1 && signRoles[0].id === 'DONE_BY'
        ? 'DONE_BY'
        : signRoles.length === 1 && signRoles[0].id === 'CHECKED_BY'
          ? 'CHECKED_BY'
          : 'BOTH';
    const defaultDoneByUserId = signRoles.find((r) => r.id === 'DONE_BY')?.userId;
    const defaultCheckedByUserId = signRoles.find((r) => r.id === 'CHECKED_BY')?.userId;
    out.push({
      sectionId: uniqueId,
      key: uniqueId,
      title: String(raw?.title ?? '').trim() || `Section ${index + 1}`,
      order: index,
      signatureMode: legacyMode,
      signRoles,
      requiredRoles: signRoles.map((r) => r.id),
      ...(defaultDoneByUserId ? { defaultDoneByUserId } : {}),
      ...(defaultCheckedByUserId ? { defaultCheckedByUserId } : {}),
    });
  });
  return out;
}

export function templateStageRecord(batch: IBatch, sectionId: string): Record<string, unknown> {
  const stages = (batch.stages ?? {}) as Record<string, unknown>;
  const records = (stages.templateStages ?? {}) as Record<string, Record<string, unknown>>;
  return { ...(records[sectionId] ?? {}) };
}

function legacyAssignmentKey(roleId: string): 'doneByUserId' | 'checkedByUserId' | '' {
  if (roleId === 'DONE_BY') return 'doneByUserId';
  if (roleId === 'CHECKED_BY') return 'checkedByUserId';
  return '';
}

function legacySignatureKey(roleId: string): 'doneBy' | 'checkedBy' | '' {
  if (roleId === 'DONE_BY') return 'doneBy';
  if (roleId === 'CHECKED_BY') return 'checkedBy';
  return '';
}

export function resolveRoleAssignment(
  record: Record<string, any>,
  role: SignRoleDef,
): string {
  // A signer assigned on the BMR template section is controlled by the
  // template and cannot be overridden/reassigned while filling a batch.
  const templateAssigned = String(role.userId ?? '').trim();
  if (templateAssigned) return templateAssigned;
  const map =
    record?.signerAssignments && typeof record.signerAssignments === 'object'
      ? (record.signerAssignments as Record<string, unknown>)
      : {};
  if (Object.prototype.hasOwnProperty.call(map, role.id)) {
    return String(map[role.id] ?? '');
  }
  const legacyKey = legacyAssignmentKey(role.id);
  if (legacyKey && record?.[legacyKey] !== undefined && record?.[legacyKey] !== null) {
    return String(record[legacyKey] ?? '');
  }
  return '';
}

export function resolveRoleSignature(
  record: Record<string, any>,
  roleId: string,
): Record<string, unknown> | undefined {
  const sigs =
    record?.roleSignatures && typeof record.roleSignatures === 'object'
      ? (record.roleSignatures as Record<string, unknown>)
      : {};
  const direct = sigs[roleId];
  if (direct !== undefined && direct !== null) {
    return typeof direct === 'object' ? (direct as Record<string, unknown>) : undefined;
  }
  const legacyKey = legacySignatureKey(roleId);
  if (legacyKey && record?.[legacyKey] && typeof record[legacyKey] === 'object') {
    return record[legacyKey] as Record<string, unknown>;
  }
  return undefined;
}

/** Build the computed process-stage list + timeline + progress for a batch. */
export function templateWorkflow(batch: Pick<IBatch, 'bmrTemplateSnapshot' | 'stages'>): {
  templateStagesEnabled: boolean;
  processStages: ProcessStageView[];
  timeline: Array<{ key: string; label: string; state: 'complete' | 'current' | 'upcoming' }>;
  progressPercent: number | null;
} {
  const sections = templateSectionsForBatch(batch);
  if (sections.length === 0) {
    return { templateStagesEnabled: false, processStages: [], timeline: [], progressPercent: null };
  }
  const stages = (batch.stages ?? {}) as Record<string, unknown>;
  const records = (stages.templateStages ?? {}) as Record<string, Record<string, unknown>>;
  let currentAssigned = false;
  const processStages: ProcessStageView[] = sections.map((section) => {
    const rec = records[section.sectionId] ?? {};
    const lockState = String(rec.lockState ?? RecordLockState.OPEN);
    const complete = lockState === 'COMPLETE' || lockState === RecordLockState.APPROVED || lockState === RecordLockState.LOCKED;
    let state: ProcessStageView['state'];
    if (complete) state = 'complete';
    else if (!currentAssigned) {
      state = 'current';
      currentAssigned = true;
    } else state = 'upcoming';
    const sig = (rec.signature && typeof rec.signature === 'object'
      ? rec.signature
      : {}) as Record<string, unknown>;
    const thrownBy = rec.thrownBackBy && typeof rec.thrownBackBy === 'object'
      ? (rec.thrownBackBy as Record<string, unknown>)
      : undefined;

    const roleAssignments: Record<string, string> = {};
    const roleSignatures: Record<string, Record<string, unknown>> = {};
    for (const role of section.signRoles) {
      roleAssignments[role.id] = resolveRoleAssignment(rec, role);
      const roleSig = resolveRoleSignature(rec, role.id);
      if (roleSig) roleSignatures[role.id] = roleSig;
    }
    const doneBy = roleSignatures.DONE_BY;
    const checkedBy = roleSignatures.CHECKED_BY;
    const doneByUserId = roleAssignments.DONE_BY;
    const checkedByUserId = roleAssignments.CHECKED_BY;

    return {
      ...section,
      signRoles: section.signRoles.map(({ id, label, userId }) => ({
        id,
        label,
        ...(userId && String(userId).trim() ? { userId: String(userId).trim() } : {}),
      })),
      label: section.title,
      state,
      lockState,
      roleAssignments,
      roleSignatures,
      ...(rec.completedAt ? { completedAt: new Date(String(rec.completedAt)).toISOString() } : {}),
      ...(sig.name ? { completedByName: String(sig.name) } : {}),
      ...(sig.role ? { completedByRole: String(sig.role) } : {}),
      ...(rec.signature ? { signature: sig } : {}),
      ...(doneByUserId ? { doneByUserId } : {}),
      ...(checkedByUserId ? { checkedByUserId } : {}),
      ...(doneBy ? { doneBy } : {}),
      ...(checkedBy ? { checkedBy } : {}),
      ...(rec.throwbackReason ? { throwbackReason: String(rec.throwbackReason) } : {}),
      ...(rec.thrownBackAt ? { thrownBackAt: new Date(String(rec.thrownBackAt)).toISOString() } : {}),
      ...(thrownBy?.name ? { thrownBackByName: String(thrownBy.name) } : {}),
    };
  });
  const completed = processStages.filter((s) => s.state === 'complete').length;
  return {
    templateStagesEnabled: true,
    processStages,
    timeline: processStages.map((s) => ({ key: s.key, label: s.label, state: s.state })),
    progressPercent: Math.round((completed / processStages.length) * 100),
  };
}

/** Initial per-section stage records stored with the batch at creation. */
export function initialTemplateStages(
  batchOrSections:
    | { bmrTemplateSnapshot?: TemplateSnapshotLike }
    | { document?: { sections?: Array<Record<string, unknown>> } }
    | Array<Record<string, unknown>>,
): Record<string, unknown> {
  const sections = Array.isArray(batchOrSections)
    ? templateSectionsForBatch({ bmrTemplateSnapshot: { document: { sections: batchOrSections } } })
    : 'bmrTemplateSnapshot' in batchOrSections
      ? templateSectionsForBatch(batchOrSections)
      : templateSectionsForBatch({
          bmrTemplateSnapshot: batchOrSections as TemplateSnapshotLike,
        });
  return Object.fromEntries(
    sections.map((s) => {
      const assignments: Record<string, string> = {};
      for (const role of s.signRoles) {
        if (role.userId) assignments[role.id] = role.userId;
      }
      const doneByUserId = s.signRoles.find((r) => r.id === 'DONE_BY')?.userId ?? '';
      const checkedByUserId = s.signRoles.find((r) => r.id === 'CHECKED_BY')?.userId ?? '';
      return [
        s.sectionId,
        {
          lockState: RecordLockState.OPEN,
          ...(Object.keys(assignments).length > 0 ? { signerAssignments: assignments } : {}),
          ...(doneByUserId ? { doneByUserId } : {}),
          ...(checkedByUserId ? { checkedByUserId } : {}),
        },
      ];
    }),
  );
}
