import { Types } from 'mongoose';
import { BMRTemplate, type IBMRTemplate } from '../models/BMRTemplate.js';
import { BMRTemplateVersion, type IBMRTemplateVersion } from '../models/BMRTemplateVersion.js';
import { BMRProductAssignment } from '../models/BMRProductAssignment.js';
import { normalizeDocument, type DocumentLike } from './bmrDocument.js';

export interface ResolvedBmrTemplate {
  template: IBMRTemplate;
  version: IBMRTemplateVersion | null;
  document: DocumentLike;
  override: boolean;
  meta: {
    templateId: string;
    templateName: string;
    version: number;
    revisionNo: number;
    issueNo?: string;
    docId?: string;
    effectiveDate?: string;
  };
}

const STATUS_RANK: Record<string, number> = { PUBLISHED: 3, APPROVED: 2, IN_REVIEW: 1, DRAFT: 0, SUPERSEDED: -1 };

/**
 * Resolve the controlled BMR template that should be used for a new batch of
 * this product. Only PUBLISHED (preferred) or APPROVED snapshots are used,
 * never a working draft. A product-specific override document, when present,
 * replaces the document but keeps the master template's version metadata.
 */
export async function resolveBmrTemplateForProduct(product: {
  _id: Types.ObjectId | string;
  bmrTemplateId?: Types.ObjectId | string | null;
}): Promise<ResolvedBmrTemplate | null> {
  const assignment = await BMRProductAssignment.findOne({ productId: product._id }).lean();
  const templateId = product.bmrTemplateId ?? assignment?.templateId;
  if (!templateId || !Types.ObjectId.isValid(String(templateId))) return null;
  const template = await BMRTemplate.findById(templateId);
  if (!template || template.status === 'ARCHIVED') return null;

  const versions = await BMRTemplateVersion.find({ templateId: template._id })
    .sort({ version: -1 })
    .lean();
  const usable = versions
    .filter((v) => v.status === 'PUBLISHED' || v.status === 'APPROVED')
    .sort((a, b) => {
      const rank = (STATUS_RANK[b.status] ?? 0) - (STATUS_RANK[a.status] ?? 0);
      if (rank !== 0) return rank;
      const rev = (b.revisionNo ?? 0) - (a.revisionNo ?? 0);
      if (rev !== 0) return rev;
      return (b.version ?? 0) - (a.version ?? 0);
    });
  const chosen = usable[0] ?? null;

  // Prefer the in-force snapshot pointer when it is still usable.
  let version: IBMRTemplateVersion | null = null;
  if (template.publishedVersionId) {
    const pub = versions.find((v) => String(v._id) === String(template.publishedVersionId));
    if (pub && (pub.status === 'PUBLISHED' || pub.status === 'APPROVED')) version = pub as unknown as IBMRTemplateVersion;
  }
  if (!version && template.approvedVersionId) {
    const app = versions.find((v) => String(v._id) === String(template.approvedVersionId));
    if (app && (app.status === 'PUBLISHED' || app.status === 'APPROVED')) version = app as unknown as IBMRTemplateVersion;
  }
  if (!version && chosen) version = chosen as unknown as IBMRTemplateVersion;
  if (!version) return null;

  const override = assignment?.overrideDocument && typeof assignment.overrideDocument === 'object';
  const rawDoc = override ? assignment!.overrideDocument : version.document;
  const document = normalizeDocument(rawDoc, version.name || template.name);

  return {
    template,
    version,
    document,
    override: Boolean(override),
    meta: {
      templateId: template.id,
      templateName: template.name,
      version: version.version,
      revisionNo: version.revisionNo,
      issueNo: version.issueNo || template.issueNo,
      docId: version.docId ?? template.docId,
      effectiveDate: version.effectiveDate ?? template.effectiveDate,
    },
  };
}
