import type { IBatch } from '../models/Batch.js';
import { RecordLockState } from '../types/enums.js';

export interface TemplateStageInfo {
  sectionId: string;
  key: string;
  title: string;
  order: number;
}

export interface ProcessStageView extends TemplateStageInfo {
  label: string;
  state: 'complete' | 'current' | 'upcoming';
  lockState: string;
  completedAt?: string;
  completedByName?: string;
  completedByRole?: string;
  signature?: Record<string, unknown>;
  doneByUserId?: string;
  checkedByUserId?: string;
  doneBy?: Record<string, unknown>;
  checkedBy?: Record<string, unknown>;
}

interface TemplateSnapshotLike {
  document?: {
    sections?: Array<{ id?: string; key?: string; title?: string }>;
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
    out.push({
      sectionId: uniqueId,
      key: uniqueId,
      title: String(raw?.title ?? '').trim() || `Section ${index + 1}`,
      order: index,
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
    return {
      ...section,
      label: section.title,
      state,
      lockState,
      ...(rec.completedAt ? { completedAt: new Date(String(rec.completedAt)).toISOString() } : {}),
      ...(sig.name ? { completedByName: String(sig.name) } : {}),
      ...(sig.role ? { completedByRole: String(sig.role) } : {}),
      ...(rec.signature ? { signature: sig } : {}),
      ...(rec.doneByUserId ? { doneByUserId: String(rec.doneByUserId) } : {}),
      ...(rec.checkedByUserId ? { checkedByUserId: String(rec.checkedByUserId) } : {}),
      ...(doneBy ? { doneBy } : {}),
      ...(checkedBy ? { checkedBy } : {}),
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
    sections.map((s) => [s.sectionId, { lockState: RecordLockState.OPEN }]),
  );
}
