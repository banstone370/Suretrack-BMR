import { Types } from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Product } from '../models/Product.js';
import { BMRProductAssignment } from '../models/BMRProductAssignment.js';
import { normalizeDocument, type DocumentLike } from './bmrDocument.js';
import { normalizeSignRoles } from './bmrSignRoles.js';
import type { IBMRTemplate } from '../models/BMRTemplate.js';
import { resolveRoleSignature } from '../workflow/templateStages.js';

/** Batch statuses whose templates must never change again. */
export const TERMINAL_BATCH_STATUSES = [
  'RELEASED',
  'DISPATCHED',
  'CANCELLED',
  'ARCHIVED',
  'REJECTED',
];

export interface TemplatePropagationMeta {
  version?: number;
  revisionNo?: number;
  issueNo?: string;
  docId?: string;
  effectiveDate?: string;
  templateName?: string;
}

function legacyAssignmentKey(roleId: string): 'doneByUserId' | 'checkedByUserId' | '' {
  if (roleId === 'DONE_BY') return 'doneByUserId';
  if (roleId === 'CHECKED_BY') return 'checkedByUserId';
  return '';
}

/**
 * Reflect the latest BMR template document on every non-terminal batch that
 * uses it. Existing batch entries (bmrData), signatures and per-batch signer
 * overrides are preserved; only the template snapshot document/metadata, any
 * newly added section stage records and unchanged template-default signers are
 * updated.
 */
export async function propagateBmrTemplateToActiveBatches(
  template: IBMRTemplate,
  rawDocument: unknown,
  meta: TemplatePropagationMeta = {},
  previousDocument?: unknown,
): Promise<number> {
  const document: DocumentLike = normalizeDocument(rawDocument ?? template.document, template.name);
  const previousSections = new Map<string, Record<string, any>>();
  const prevRaw = previousDocument as { sections?: Array<Record<string, any>> } | undefined;
  if (Array.isArray(prevRaw?.sections)) {
    prevRaw.sections.forEach((s, i) => {
      previousSections.set(String(s?.id || `sec_${i + 1}`), s);
    });
  }

  const productDocs = await Product.find({ bmrTemplateId: template._id }).select('_id').lean();
  const productIds = productDocs.map((p) => p._id as Types.ObjectId);
  const assignments = await BMRProductAssignment.find({ templateId: template._id })
    .select('productId')
    .lean();
  for (const a of assignments) {
    if (a.productId && !productIds.some((id) => String(id) === String(a.productId))) {
      productIds.push(a.productId as Types.ObjectId);
    }
  }

  const or: Array<Record<string, unknown>> = [
    { bmrTemplateId: template._id },
    { 'bmrTemplateSnapshot.templateId': String(template._id) },
  ];
  if (productIds.length > 0) or.push({ productId: { $in: productIds } });

  const batches = await Batch.find({
    status: { $nin: TERMINAL_BATCH_STATUSES },
    $or: or,
  });

  let updated = 0;
  for (const batch of batches) {
    const snap = { ...(((batch.bmrTemplateSnapshot ?? {}) as Record<string, any>) || {}) };
    // A product-specific override document intentionally differs from the master.
    if (snap.override === true) continue;

    batch.bmrTemplateSnapshot = {
      ...snap,
      ...(meta.templateName !== undefined ? { templateName: meta.templateName ?? '' } : {}),
      ...(meta.version !== undefined ? { version: meta.version } : {}),
      ...(meta.revisionNo !== undefined ? { revisionNo: meta.revisionNo } : {}),
      ...(meta.issueNo !== undefined ? { issueNo: meta.issueNo } : {}),
      ...(meta.docId !== undefined ? { docId: meta.docId } : {}),
      ...(meta.effectiveDate !== undefined ? { effectiveDate: meta.effectiveDate } : {}),
      capturedAt: new Date().toISOString(),
      templateId: String(template._id),
      override: false,
      document,
    } as typeof batch.bmrTemplateSnapshot;

    const stages = { ...(((batch.stages ?? {}) as Record<string, unknown>) || {}) };
    const templateStages = { ...(((stages.templateStages ?? {}) as Record<string, any>) || {}) };
    (document.sections ?? []).forEach((section, index) => {
      const sectionId = String(section?.id || `sec_${index + 1}`);
      const newRoles = normalizeSignRoles(section);
      const existing = templateStages[sectionId] as Record<string, any> | undefined;

      if (!existing) {
        const assignmentsMap: Record<string, string> = {};
        for (const role of newRoles) {
          if (role.userId) assignmentsMap[role.id] = role.userId;
        }
        const doneByUserId = newRoles.find((r) => r.id === 'DONE_BY')?.userId ?? '';
        const checkedByUserId = newRoles.find((r) => r.id === 'CHECKED_BY')?.userId ?? '';
        templateStages[sectionId] = {
          lockState: 'OPEN',
          ...(Object.keys(assignmentsMap).length > 0 ? { signerAssignments: assignmentsMap } : {}),
          ...(doneByUserId ? { doneByUserId } : {}),
          ...(checkedByUserId ? { checkedByUserId } : {}),
        };
        return;
      }

      const prev = previousSections.get(sectionId);
      const prevRoles = prev ? normalizeSignRoles(prev) : [];
      const existingAssignments: Record<string, string> =
        existing.signerAssignments && typeof existing.signerAssignments === 'object'
          ? { ...(existing.signerAssignments as Record<string, string>) }
          : {};

      for (const role of newRoles) {
        const prevRole = prevRoles.find((r) => r.id === role.id);
        const legacyKey = legacyAssignmentKey(role.id);
        const mapHas = Object.prototype.hasOwnProperty.call(existingAssignments, role.id);
        const legacyHas =
          Boolean(legacyKey) &&
          Object.prototype.hasOwnProperty.call(existing, legacyKey) &&
          existing[legacyKey] !== undefined &&
          existing[legacyKey] !== null;
        const explicitValue = mapHas
          ? existingAssignments[role.id]
          : legacyHas && legacyKey
            ? String(existing[legacyKey] ?? '')
            : undefined;
        const hasSig = Boolean(resolveRoleSignature(existing, role.id));
        if (hasSig) continue;

        if (prevRole) {
          const oldDefault = String(prevRole.userId ?? '');
          const newDefault = String(role.userId ?? '');
          if (oldDefault === newDefault) continue;
          const effective = explicitValue !== undefined ? explicitValue : oldDefault;
          if (effective === oldDefault) {
            existingAssignments[role.id] = newDefault;
          }
        } else if (explicitValue === undefined && role.userId) {
          // Newly added role on the template: seed its default signer unless
          // the batch already recorded an explicit assignment for that role.
          existingAssignments[role.id] = role.userId;
        }
      }

      if (Object.keys(existingAssignments).length > 0) {
        existing.signerAssignments = existingAssignments;
      }
      // Keep legacy fields mirrored for built-in roles so older readers and
      // already-open batches stay compatible.
      for (const roleId of ['DONE_BY', 'CHECKED_BY'] as const) {
        const role = newRoles.find((r) => r.id === roleId);
        const key = legacyAssignmentKey(roleId);
        if (!role || !key) continue;
        const hasMap = Object.prototype.hasOwnProperty.call(existingAssignments, roleId);
        const hasLegacy =
          existing[key] !== undefined && existing[key] !== null && existing[key] !== '';
        if (hasMap) {
          existing[key] = existingAssignments[roleId] ?? '';
        } else if (!hasLegacy && role.userId) {
          existing[key] = role.userId;
        }
      }
      templateStages[sectionId] = existing;
    });
    stages.templateStages = templateStages;
    batch.stages = stages;
    batch.markModified('bmrTemplateSnapshot');
    batch.markModified('stages');
    await batch.save();
    updated += 1;
  }
  return updated;
}
