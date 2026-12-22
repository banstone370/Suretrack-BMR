import type { IBatch } from '../models/Batch.js';
import { RecordLockState } from '../types/enums.js';

export type TemplateSignatureMode = 'DONE_BY' | 'CHECKED_BY' | 'BOTH';

export function normalizeSignatureMode(value: unknown): TemplateSignatureMode {
  return value === 'DONE_BY' || value === 'CHECKED_BY' || value === 'BOTH' ? value : 'BOTH';
}

export function requiredSignatureRoles(mode: TemplateSignatureMode): Array<'DONE_BY' | 'CHECKED_BY'> {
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
  defaultDoneByUserId?: string;
  defaultCheckedByUserId?: string;
}

export interface ProcessStageView extends TemplateStageInfo {
  label: string;
  state: 'complete' | 'current' | 'upcoming';
  lockState: string;
  requiredRoles: Array<'DONE_BY' | 'CHECKED_BY'>;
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
    sections?: Array<{
      id?: string;
      key?: string;
      title?: string;
      signatureMode?: string;
      doneByUserId?: string;
      checkedByUserId?: string;
    }>;
  };
}

/** Ordered sections of the snapshotted BMR document (one process stage per section). */
export function templateSectionsForBatch(batch: IBatch): TemplateStageInfo[] {
  const snap = batch.bmrTemplateSnapshot as TemplateSnapshotLike | undefined;
  const sections = snap?.document?.sections;
  if (!Array.isArray(sections) || sections.length === 0) return [];
  const seen = new Set<string>();
  const out: TemplateStageInfo[] = [];
  sections.forEach((raw, index) => {
    const id = String(raw?.id ?? '').trim() || `sec_${index + 1}`;
    const uniqueId = seen.has(id) ? `${id}_${index + 1}` : id;
    seen.add(uniqueId);
    const signatureMode = normalizeSignatureMode(raw?.signatureMode);
    out.push({
      sectionId: uniqueId,
      key: uniqueId,
      title: String(raw?.title ?? '').trim() || `Section ${index + 1}`,
      order: index,
      signatureMode,
      ...(raw?.doneByUserId ? { defaultDoneByUserId: String(raw.doneByUserId) } : {}),
      ...(raw?.checkedByUserId ? { defaultCheckedByUserId: String(raw.checkedByUserId) } : {}),
    });
  });
  return out;
}

export function templateStageRecord(batch: IBatch, sectionId: string): Record<string, unknown> {
  const stages = (batch.stages ?? {}) as Record<string, unknown>;
  const records = (stages.templateStages ?? {}) as Record<string, Record<string, unknown>>;
  return { ...(records[sectionId] ?? {}) };
}

/** Build the computed process-stage list + timeline + progress for a batch. */
export function templateWorkflow(batch: IBatch): {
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
    const doneBy = rec.doneBy && typeof rec.doneBy === 'object' ? (rec.doneBy as Record<string, unknown>) : undefined;
    const checkedBy =
      rec.checkedBy && typeof rec.checkedBy === 'object' ? (rec.checkedBy as Record<string, unknown>) : undefined;
    const resolveAssignee = (key: string, fallback?: string): string =>
      rec[key] !== undefined && rec[key] !== null ? String(rec[key] || '') : String(fallback ?? '');
    const requiredRoles = requiredSignatureRoles(section.signatureMode);
    const doneByUserId = requiredRoles.includes('DONE_BY')
      ? resolveAssignee('doneByUserId', section.defaultDoneByUserId)
      : '';
    const checkedByUserId = requiredRoles.includes('CHECKED_BY')
      ? resolveAssignee('checkedByUserId', section.defaultCheckedByUserId)
      : '';
    const thrownBy = rec.thrownBackBy && typeof rec.thrownBackBy === 'object'
      ? (rec.thrownBackBy as Record<string, unknown>)
      : undefined;
    return {
      ...section,
      label: section.title,
      state,
      lockState,
      requiredRoles,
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
export function initialTemplateStages(batch: Pick<IBatch, 'bmrTemplateSnapshot'>): Record<string, unknown> {
  const sections = templateSectionsForBatch(batch as IBatch);
  return Object.fromEntries(
    sections.map((s) => [
      s.sectionId,
      {
        lockState: RecordLockState.OPEN,
        ...(s.defaultDoneByUserId ? { doneByUserId: s.defaultDoneByUserId } : {}),
        ...(s.defaultCheckedByUserId ? { checkedByUserId: s.defaultCheckedByUserId } : {}),
      },
    ]),
  );
}
