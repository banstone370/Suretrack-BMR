import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { connectDb } from '../config/db.js';
import { BMRTemplate } from '../models/BMRTemplate.js';
import { BMRTemplateVersion } from '../models/BMRTemplateVersion.js';
import { PRODUCT_BMR_SPECS } from '../services/productBmrTemplates.js';

/**
 * Safe, idempotent migration for the 37 seeded product BMR templates:
 *
 * - Adds `settings.etoStockEnabled = true`.
 * - Replaces literal SOP references in the known seeded text lines with the
 *   `{data_sop}` placeholder resolved at batch fill / PDF render time.
 * - Updates both the working `BMRTemplate.document` and its PUBLISHED
 *   `BMRTemplateVersion.document` snapshots (the published snapshot is what
 *   new batches resolve).
 * - Never touches Introducer Needle (SU/BMR/026); only matches names/docIds
 *   from PRODUCT_BMR_SPECS and explicitly guards the Introducer Needle name.
 * - Writes a JSON backup of every changed document before mutating the DB.
 *
 * Usage:
 *   npm run migrate:bmr-eto-sop -- [--dry-run]
 */

const INTRODUCER_NEEDLE_RE = /introducer\s+needle/i;
const INTRODUCER_NEEDLE_DOC_ID = 'SU/BMR/026';

interface DocChange {
  kind: 'template' | 'version';
  id: string;
  templateId: string;
  name: string;
  docId?: string;
  status?: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

function transformText(value: string): string {
  let next = value;
  next = next.replace(/(Operation done As Per )\S+/g, '$1{data_sop}');
  next = next.replace(/(OPERATION OF ETO MACHINE AS PER )\S+/g, '$1{data_sop}');
  next = next.replace(/(AS PER SOP NO\.\s*-?\s*)\S+/g, '$1{data_sop}');
  return next;
}

function transformValue(value: unknown): unknown {
  if (typeof value === 'string') return transformText(value);
  if (Array.isArray(value)) return value.map((item) => transformValue(item));
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = transformValue(val);
    }
    return out;
  }
  return value;
}

function transformDocument(document: unknown): Record<string, unknown> {
  const source = document && typeof document === 'object' ? (document as Record<string, unknown>) : {};
  const next = transformValue(source) as Record<string, unknown>;
  const existingSettings =
    next.settings && typeof next.settings === 'object' && !Array.isArray(next.settings)
      ? (next.settings as Record<string, unknown>)
      : {};
  next.settings = { ...existingSettings, etoStockEnabled: true };
  return next;
}

function countPlaceholders(document: unknown): number {
  const text = JSON.stringify(document ?? {});
  return (text.match(/\{\s*data_sop\s*\}/gi) ?? []).length;
}

function changed(before: unknown, after: unknown): boolean {
  return JSON.stringify(before ?? {}) !== JSON.stringify(after ?? {});
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  await connectDb();

  const changes: DocChange[] = [];
  const skippedMissing: string[] = [];
  const skippedUnchanged: string[] = [];
  const skippedIntroducer: string[] = [];

  for (const spec of PRODUCT_BMR_SPECS) {
    if (INTRODUCER_NEEDLE_RE.test(spec.templateName) || spec.docId === INTRODUCER_NEEDLE_DOC_ID) {
      skippedIntroducer.push(spec.key);
      continue;
    }
    const template = await BMRTemplate.findOne({
      name: spec.templateName,
      docId: spec.docId,
    }).lean();
    if (!template) {
      skippedMissing.push(`${spec.key} (${spec.templateName} / ${spec.docId})`);
      continue;
    }
    if (
      INTRODUCER_NEEDLE_RE.test(String(template.name ?? '')) ||
      String(template.docId ?? '') === INTRODUCER_NEEDLE_DOC_ID
    ) {
      skippedIntroducer.push(spec.key);
      continue;
    }

    const beforeDoc = (template.document ?? {}) as Record<string, unknown>;
    const afterDoc = transformDocument(beforeDoc);
    const templateChanged = changed(beforeDoc, afterDoc);
    if (templateChanged) {
      changes.push({
        kind: 'template',
        id: String(template._id),
        templateId: String(template._id),
        name: template.name,
        docId: template.docId,
        status: template.status,
        before: JSON.parse(JSON.stringify(beforeDoc)),
        after: JSON.parse(JSON.stringify(afterDoc)),
      });
    }

    const versions = await BMRTemplateVersion.find({
      templateId: template._id,
      status: 'PUBLISHED',
    }).lean();
    let anyVersionChanged = false;
    for (const version of versions) {
      const beforeVersionDoc = (version.document ?? {}) as Record<string, unknown>;
      const afterVersionDoc = transformDocument(beforeVersionDoc);
      if (!changed(beforeVersionDoc, afterVersionDoc)) continue;
      anyVersionChanged = true;
      changes.push({
        kind: 'version',
        id: String(version._id),
        templateId: String(template._id),
        name: template.name,
        docId: version.docId ?? template.docId,
        status: version.status,
        before: JSON.parse(JSON.stringify(beforeVersionDoc)),
        after: JSON.parse(JSON.stringify(afterVersionDoc)),
      });
    }

    if (!templateChanged && !anyVersionChanged) {
      skippedUnchanged.push(`${spec.key} (${spec.templateName})`);
    } else {
      console.log(
        `${dryRun ? '[dry-run] ' : ''}${spec.templateName} (${spec.docId}): ` +
          `placeholder count ${countPlaceholders(beforeDoc)} -> ${countPlaceholders(afterDoc)}, ` +
          `published versions changed: ${anyVersionChanged ? versions.length : 0}`,
      );
    }
  }

  let backupPath = '';
  if (changes.length > 0 && !dryRun) {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const backupDir = path.resolve(__dirname, '../../backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupPath = path.join(backupDir, `product-bmr-eto-sop-migration-${stamp}.json`);
    fs.writeFileSync(
      backupPath,
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          description: 'Backup before product BMR ETO stock + SOP placeholder migration',
          changes,
        },
        null,
        2,
      ),
      'utf8',
    );
    console.log(`Backup written: ${backupPath}`);

    for (const change of changes) {
      if (change.kind === 'template') {
        await BMRTemplate.updateOne({ _id: change.id }, { $set: { document: change.after } });
      } else {
        await BMRTemplateVersion.updateOne({ _id: change.id }, { $set: { document: change.after } });
      }
    }
  }

  // Safety verification: Introducer Needle must remain untouched.
  const introducer = await BMRTemplate.findOne({
    $or: [{ name: INTRODUCER_NEEDLE_RE }, { docId: INTRODUCER_NEEDLE_DOC_ID }],
  }).lean();
  if (introducer) {
    console.log(
      `Introducer Needle untouched: ${introducer.name} (${introducer.docId ?? '—'}) ` +
        `id=${String(introducer._id)} status=${introducer.status} version=${introducer.version}`,
    );
  }

  console.log('\nMigration summary:');
  console.log(
    JSON.stringify(
      {
        dryRun,
        specs: PRODUCT_BMR_SPECS.length,
        documentsChanged: changes.length,
        templatesChanged: changes.filter((c) => c.kind === 'template').length,
        publishedVersionsChanged: changes.filter((c) => c.kind === 'version').length,
        backupPath: backupPath || null,
        skippedMissing,
        skippedUnchanged,
        skippedIntroducer,
      },
      null,
      2,
    ),
  );

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('Product BMR ETO/SOP migration failed:', err);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore disconnect errors */
  }
  process.exit(1);
});
