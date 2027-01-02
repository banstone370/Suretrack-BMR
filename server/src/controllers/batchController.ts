import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { Batch } from '../models/Batch.js';
import { Product } from '../models/Product.js';
import { ProcessTemplate } from '../models/ProcessTemplate.js';
import { User } from '../models/User.js';
import { writeAudit } from '../audit/auditLogger.js';
import { BatchStatus } from '../types/enums.js';
import { AppError, ok } from '../utils/errors.js';
import { computeExpiryDate } from '../utils/expiry.js';
import { verifyPassword } from '../utils/authTokens.js';
import type { AuthUser } from '../types/express.js';
import { streamBmrPdf } from '../pdf/bmrGenerator.js';
import { streamTemplateBmrPdf, DEFAULT_SECTION_ORDER } from '../pdf/bmrTemplateGenerator.js';
import { renderBmrDocumentPdf } from '../pdf/bmrDocumentEngine.js';
import { resolveBmrTemplateForProduct } from '../services/bmrTemplateService.js';
import { Attachment } from '../models/Attachment.js';
import {
  batchProgressPercent,
  buildTimeline,
} from '../workflow/batchStateMachine.js';
import * as auditController from './auditController.js';
import { initialTemplateStages, templateWorkflow } from '../workflow/templateStages.js';

const DEFAULT_SECTION_KEYS = new Set(DEFAULT_SECTION_ORDER);

/** Append the batch's size/spec to the product name, with a legacy product-size fallback. */
function nameWithSize(name: string, size?: string, legacySize?: string) {
  const spec = size?.trim() || legacySize?.trim();
  return spec ? `${name} ${spec}`.trim() : name;
}

/** Verify the signed-in user's password before recording an electronic signature. */
async function verifyESignature(user: AuthUser, password: string) {
  const dbUser = await User.findById(user.id);
  if (!dbUser || !dbUser.isActive) {
    throw new AppError(401, 'UNAUTHORIZED', 'User not found');
  }
  const valid = await verifyPassword(password, dbUser.passwordHash);
  if (!valid) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Electronic signature password is incorrect');
  }
}

function serializeBatch(batch: InstanceType<typeof Batch>, shelfLifeMonths?: number | null) {
  const obj = batch.toObject();
  const workflow = templateWorkflow(batch);
  const computedExpiry =
    shelfLifeMonths !== undefined ? computeExpiryDate(batch.manufacturingDate, shelfLifeMonths) : null;
  return {
    ...obj,
    expiryDate: computedExpiry ?? obj.expiryDate ?? null,
    id: batch.id,
    progressPercent:
      workflow.progressPercent !== null
        ? workflow.progressPercent
        : batchProgressPercent(batch.status),
    timeline: workflow.timeline.length > 0 ? workflow.timeline : buildTimeline(batch.status),
    processStages: workflow.processStages,
    templateStagesEnabled: workflow.templateStagesEnabled,
  };
}

export async function listBatches(req: Request, res: Response, next: NextFunction) {
  try {
    const {
      product,
      batchNo,
      status,
      from,
      to,
      page = '1',
      limit = '20',
    } = req.query;

    const filter: Record<string, unknown> = {};
    if (product) filter.productId = product;
    if (batchNo) filter.batchNo = new RegExp(String(batchNo), 'i');
    if (status) filter.status = status;
    if (from || to) {
      filter.manufacturingDate = {};
      if (from) (filter.manufacturingDate as Record<string, Date>).$gte = new Date(String(from));
      if (to) (filter.manufacturingDate as Record<string, Date>).$lte = new Date(String(to));
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const [items, total] = await Promise.all([
      Batch.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
      Batch.countDocuments(filter),
    ]);

    const listProducts = await Product.find({
      _id: { $in: items.map((b) => b.productId) },
    })
      .select('shelfLifeMonths')
      .lean();
    const shelfLifeByProduct = new Map(
      listProducts.map((p) => [String(p._id), p.shelfLifeMonths as number | undefined]),
    );

    res.json(
      ok(
        items.map((b) => ({
          id: b.id,
          batchNo: b.batchNo,
          productName: b.productName,
          catalogueNo: b.catalogueNo,
          batchSize: b.batchSize,
          manufacturingDate: b.manufacturingDate,
          sterilityDate: b.sterilityDate ?? null,
          expiryDate:
            computeExpiryDate(b.manufacturingDate, shelfLifeByProduct.get(String(b.productId))) ??
            b.expiryDate ??
            null,
          status: b.status,
          progressPercent: (() => { const w = templateWorkflow(b); return w.progressPercent !== null ? w.progressPercent : batchProgressPercent(b.status); })(),
          createdAt: b.createdAt,
        })),
        { page: pageNum, limit: limitNum, total },
      ),
    );
  } catch (err) {
    next(err);
  }
}

/** For batches created before a template snapshot existed, reflect the product's currently assigned template in memory. */
async function attachEffectiveTemplate(batch: InstanceType<typeof Batch>) {
  const existing = batch.bmrTemplateSnapshot as { document?: { sections?: unknown[] } } | undefined;
  if (Array.isArray(existing?.document?.sections) && existing!.document!.sections!.length > 0) return;
  const product = await Product.findById(batch.productId);
  if (!product) return;
  const resolved = await resolveBmrTemplateForProduct(product);
  if (!resolved || !Array.isArray(resolved.document?.sections) || resolved.document.sections.length === 0) return;
  batch.bmrTemplateSnapshot = {
    ...resolved.meta,
    capturedAt: new Date().toISOString(),
    override: resolved.override,
    document: resolved.document,
  } as InstanceType<typeof Batch>['bmrTemplateSnapshot'];
}

export async function getBatch(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await Batch.findById(req.params.batchId);
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
    await attachEffectiveTemplate(batch);
    const product = await Product.findById(batch.productId).select('shelfLifeMonths').lean();
    res.json(ok(serializeBatch(batch, product?.shelfLifeMonths)));
  } catch (err) {
    next(err);
  }
}

export async function createBatch(req: Request, res: Response, next: NextFunction) {
  try {
    const { productId, batchNo, batchSize, manufacturingDate, size, catalogueNo } = req.body as {
      productId: string;
      batchNo?: string;
      batchSize: number;
      manufacturingDate: string | Date;
      size?: string;
      catalogueNo?: string;
    };

    if (!batchNo?.trim()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Batch number is required');
    }
    if (!catalogueNo?.trim()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Catalogue number is required');
    }
    if (!size?.trim()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Size / spec is required');
    }

    if (!Types.ObjectId.isValid(productId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid productId');
    }

    const product = await Product.findById(productId);
    if (!product || !product.isActive) {
      throw new AppError(404, 'NOT_FOUND', 'Product not found');
    }
    if (!product.processTemplateId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Product has no process template');
    }

    const template = await ProcessTemplate.findById(product.processTemplateId);
    if (!template) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Process template missing');
    }

    const mfgDate = new Date(manufacturingDate);
    // Expiry is derived from manufacturing date + product shelf life - 1 day.
    // Sterility date is stamped when sterilization starts.

    const productCatalogues =
      Array.isArray(product.catalogueNos) && product.catalogueNos.length > 0
        ? product.catalogueNos
        : [product.catalogueNo];
    const requestedCatalogue = catalogueNo?.trim().toUpperCase();
    const chosenCatalogue = requestedCatalogue
      ? productCatalogues.find((c) => String(c).trim().toUpperCase() === requestedCatalogue)
      : productCatalogues[0];
    if (!chosenCatalogue) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Selected catalogue number is not configured for this product',
      );
    }

    const productSizes =
      Array.isArray(product.sizes) && product.sizes.length > 0 ? product.sizes : [];
    let chosenSize = size?.trim() || '';
    if (productSizes.length > 0) {
      if (!chosenSize) {
        chosenSize = productSizes[0];
      } else {
        const match = productSizes.find(
          (s) => String(s).trim().toLowerCase() === chosenSize.toLowerCase(),
        );
        if (!match) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Selected size/length option is not configured for this product',
          );
        }
        chosenSize = match;
      }
    } else if (!chosenSize && product.size) {
      chosenSize = product.size;
    }

    const resolvedBatchNo = batchNo.trim();

    // Batch numbers only need to be unique within the same product. Different
    // products may legitimately share the same batch number.
    const exists = await Batch.findOne({ productId: product.id, batchNo: resolvedBatchNo });
    if (exists) {
      throw new AppError(
        409,
        'CONFLICT',
        `Batch number ${resolvedBatchNo} already exists for ${product.name}`,
      );
    }

    const isV2 = Boolean(template.docId);
    const optionalStages = template.optionalStages ?? [];
    const skipPacking = optionalStages.includes('PACKING');
    const skipSealing = optionalStages.includes('SEALING');
    const rmQcConfig = (template.sections ?? []).find(
      (section) => section.key === 'RAW_MATERIAL_QC',
    );
    const defaultObservation = rmQcConfig?.labels?.defaultObservation;
    const defaultResult = rmQcConfig?.labels?.defaultResult;

    // Dynamic BMR template: pick the product's assigned approved/published template
    // and snapshot the full document so later template edits never change this batch.
    const resolvedBmr = await resolveBmrTemplateForProduct(product);

    const batch = await Batch.create({
      batchNo: resolvedBatchNo,
      productId: product.id,
      bmrTemplateId: resolvedBmr?.template._id,
      bmrTemplateVersion: resolvedBmr?.version?.version,
      bmrTemplateSnapshot: resolvedBmr
        ? {
            ...resolvedBmr.meta,
            capturedAt: new Date().toISOString(),
            override: resolvedBmr.override,
            document: resolvedBmr.document,
          }
        : undefined,
      bmrData: {},
      // Size/spec is captured per batch (not on the product master) and appended
      // to the product name, e.g. "PCN CATHETER WITH NEEDLE 10X22".
      productName: nameWithSize(
        product.name,
        chosenSize,
        productSizes.length > 0 ? undefined : product.size,
      ),
      catalogueNo: String(chosenCatalogue),
      size: chosenSize || product.size,
      batchSize,
      manufacturingDate: mfgDate,
      expiryDate: computeExpiryDate(mfgDate, product.shelfLifeMonths) ?? undefined,
      status: BatchStatus.DRAFT,
      statusHistory: [
        {
          status: BatchStatus.DRAFT,
          at: new Date(),
          by: req.user!.id,
          reason: 'Batch created',
        },
      ],
      templateVersion: template.version,
      processParamsSnapshot: {
        sealingParams: template.sealingParams,
        sealingModes: template.sealingModes ?? [],
        sterilizationParams: template.sterilizationParams,
        sterilitySop: template.sterilitySop,
        betSop: template.betSop,
        storageCondition: template.storageCondition,
        rmQcChecks: template.rmQcChecks,
        ipqcChecks: template.ipqcChecks,
        ...(isV2
          ? {
              docId: template.docId,
              bmrIssueNo: template.bmrIssueNo,
              bmrEffectiveDate: template.bmrEffectiveDate,
              manufacturingInstruction: template.manufacturingInstruction,
              rawMaterials: (template.rawMaterials ?? []).map((r) => r.name),
              manufacturingSteps: (template.manufacturingSteps ?? []).map((s) => s.step),
              packingType: template.packingType,
              extraSections: template.extraSections ?? [],
              optionalStages,
              // Mongoose defaults `sections` to [], so only snapshot a real list.
              ...(Array.isArray(template.sections) && template.sections.length > 0
                ? {
                    sections: template.sections.map((section) => ({
                      key: section.key,
                      title: section.title,
                      headings: section.headings ?? [],
                      instructionHeading: section.instructionHeading,
                      instructions: section.instructions ?? [],
                      tableHeading: section.tableHeading,
                      columns: section.columns ?? [],
                      fields: section.fields ?? [],
                      labels: section.labels ?? undefined,
                      enabled: section.enabled !== false,
                      instructionHeadingEnabled: section.instructionHeadingEnabled !== false,
                      instructionsEnabled: section.instructionsEnabled !== false,
                      tableEnabled: section.tableEnabled !== false,
                      layout: section.layout === 'keyValue' ? 'keyValue' : 'table',
                    })),
                  }
                : {}),
            }
          : {}),
      },
      stages: {
        ...(resolvedBmr?.document?.sections?.length
          ? { templateStages: initialTemplateStages(resolvedBmr.document.sections as Array<Record<string, unknown>>) }
          : {}),
        rawMaterialQc: {
          lockState: 'OPEN',
          checks: template.rmQcChecks.map((process) => ({
            process,
            result: defaultResult ?? null,
            observation: defaultObservation ?? null,
          })),
        },
        rawMaterialConsumption: {
          lockState: 'OPEN',
          lines: isV2
            ? (template.rawMaterials ?? []).map((r) => ({
                rawMaterialName: r.name,
                supplierBatchNo: null,
                quantityWithdrawn: null,
              }))
            : [],
        },
        manufacturing: isV2
          ? {
              lockState: 'OPEN',
              steps: (template.manufacturingSteps ?? []).map((s) => ({
                step: s.step,
              })),
              status: 'NOT_STARTED',
            }
          : {
              lockState: 'OPEN',
              process: 'The needles are made Ready for Sterilization.',
              status: 'NOT_STARTED',
            },
        inProcessQc: isV2
          ? {
              lockState: 'OPEN',
              checks: (template.ipqcChecks ?? []).map((check) => ({
                check,
                result: null,
              })),
            }
          : { lockState: 'OPEN' },
        visualInspection: { lockState: 'OPEN' },
        packing: skipPacking
          ? { lockState: 'SKIPPED', skipReason: 'Not applicable for this product' }
          : { lockState: 'OPEN' },
        sealing: skipSealing
          ? {
              lockState: 'SKIPPED',
              skipReason: 'Not applicable for this product',
            }
          : {
              lockState: 'OPEN',
              configuredTemperatureC: template.sealingParams.temperatureC,
              sopRef: template.sealingParams.sopRef,
              ...(isV2 && (template.sealingModes ?? []).length > 0
                ? {
                    modes: template.sealingModes!.map((m) => ({
                      mode: m.mode,
                      configuredTemperatureC: m.temperatureC,
                      sopRef: m.sopRef,
                    })),
                  }
                : {}),
            },
        sterilization: {
          lockState: 'OPEN',
          configuredTemperatureC: template.sterilizationParams.temperatureC,
          requiredDurationHours: template.sterilizationParams.durationHours,
          etoCartridgeGrams: template.sterilizationParams.etoCartridgeGrams,
          sopRef: template.sterilizationParams.sopRef,
          cycleStatus: 'NOT_STARTED',
        },
        labelling: { lockState: 'OPEN' },
        sterilityTest: {
          lockState: 'OPEN',
          sopRef: template.sterilitySop,
          result: 'PENDING',
        },
        betTest: {
          lockState: 'OPEN',
          sopRef: template.betSop,
          result: 'PENDING',
        },
        qaReview: { lockState: 'OPEN' },
        finishedGoods: {
          lockState: 'OPEN',
          storageCondition: template.storageCondition,
        },
        customSections: Object.fromEntries(
          (template.sections ?? [])
            .filter(
              (section) =>
                section.enabled !== false &&
                !DEFAULT_SECTION_KEYS.has(section.key) &&
                Array.isArray(section.fields) &&
                section.fields.length > 0,
            )
            .map((section) => [section.key, { rows: [] }]),
        ),
      },
      createdBy: req.user!.id,
    });

    await writeAudit({
      actor: req.user,
      action: 'CREATE_BATCH',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      newValue: { batchNo: batch.batchNo, status: batch.status },
      req,
    });

    res.status(201).json(ok(serializeBatch(batch, product.shelfLifeMonths)));
  } catch (err) {
    next(err);
  }
}

export async function updateBatchDraft(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await Batch.findById(req.params.batchId);
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
    if (batch.status !== BatchStatus.DRAFT) {
      throw new AppError(400, 'INVALID_STATE', 'Only DRAFT batches can be edited');
    }

    const old = {
      batchSize: batch.batchSize,
      manufacturingDate: batch.manufacturingDate,
      expiryDate: batch.expiryDate,
    };

    const body = req.body as {
      batchSize?: number;
      manufacturingDate?: string | Date;
      expiryDate?: string | Date;
    };

    if (body.batchSize !== undefined) batch.batchSize = body.batchSize;
    if (body.manufacturingDate) batch.manufacturingDate = new Date(body.manufacturingDate);
    const product = await Product.findById(batch.productId).select('shelfLifeMonths').lean();
    const computedExpiry = computeExpiryDate(batch.manufacturingDate, product?.shelfLifeMonths);
    if (computedExpiry) batch.expiryDate = computedExpiry;
    else if (body.expiryDate) batch.expiryDate = new Date(body.expiryDate);

    await batch.save();

    await writeAudit({
      actor: req.user,
      action: 'UPDATE_BATCH_DRAFT',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: old,
      newValue: {
        batchSize: batch.batchSize,
        manufacturingDate: batch.manufacturingDate,
        expiryDate: batch.expiryDate,
      },
      req,
    });

    res.json(ok(serializeBatch(batch, product?.shelfLifeMonths)));
  } catch (err) {
    next(err);
  }
}

export async function startBatch(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await Batch.findById(req.params.batchId);
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
    if (batch.status !== BatchStatus.DRAFT) {
      throw new AppError(400, 'INVALID_STATE', 'Batch must be DRAFT to start');
    }

    batch.status = BatchStatus.RAW_MATERIAL_QC;
    batch.statusHistory.push({
      status: BatchStatus.RAW_MATERIAL_QC,
      at: new Date(),
      by: new Types.ObjectId(req.user!.id),
      reason: 'Production started',
    });
    await batch.save();

    await writeAudit({
      actor: req.user,
      action: 'START_BATCH',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: { status: BatchStatus.DRAFT },
      newValue: { status: BatchStatus.RAW_MATERIAL_QC },
      req,
    });

    const { notifyStatusChange } = await import('../services/notificationService.js');
    await notifyStatusChange({
      batchId: batch.id,
      batchNo: batch.batchNo,
      status: BatchStatus.RAW_MATERIAL_QC,
    });

    res.json(ok(serializeBatch(batch)));
  } catch (err) {
    next(err);
  }
}

export async function getBatchTimeline(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await Batch.findById(req.params.batchId).select('status batchNo bmrTemplateSnapshot stages');
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
    const workflow = templateWorkflow(batch);
    res.json(
      ok({
        batchNo: batch.batchNo,
        status: batch.status,
        progressPercent:
          workflow.progressPercent !== null
            ? workflow.progressPercent
            : batchProgressPercent(batch.status),
        timeline: workflow.timeline.length > 0 ? workflow.timeline : buildTimeline(batch.status),
        processStages: workflow.processStages,
      }),
    );
  } catch (err) {
    next(err);
  }
}

export async function saveCustomSections(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await Batch.findById(req.params.batchId);
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
    const input = (req.body ?? {}).sections as
      | Record<
          string,
          {
            rows?: Array<Record<string, unknown>>;
            signature?: { password?: string; statement?: string };
          }
        >
      | undefined;
    if (!input || typeof input !== 'object') {
      throw new AppError(400, 'VALIDATION_ERROR', 'sections object is required');
    }
    const stages = { ...((batch.stages ?? {}) as Record<string, unknown>) };
    const current = (stages.customSections ?? {}) as Record<string, unknown>;
    const nextSections: Record<string, unknown> = { ...current };

    // Field definitions (incl. per-field authorization) live on the snapshot.
    const snapshot = (batch.processParamsSnapshot ?? {}) as Record<string, any>;
    const cfgByKey = new Map<string, any>();
    for (const section of Array.isArray(snapshot.sections) ? snapshot.sections : []) {
      if (section?.key) cfgByKey.set(String(section.key), section);
    }

    const user = req.user!;
    const fieldAllowed = (field: Record<string, any>): boolean => {
      const roles = Array.isArray(field.roles) ? field.roles : [];
      const users = Array.isArray(field.users) ? field.users : [];
      if (roles.length === 0 && users.length === 0) return true;
      if (user.role === 'ADMIN') return true;
      if (roles.includes(user.role)) return true;
      return users.includes(user.id);
    };

    /** Restricted fields: only authorized users may change them, and a select
     *  value must be one of the configured known values (authorized users). */
    let signerVerified = false;
    for (const [key, value] of Object.entries(input)) {
      const rows = Array.isArray(value?.rows) ? value.rows.slice(0, 200) : [];
      const cfg = cfgByKey.get(key);
      const fields: Array<Record<string, any>> = Array.isArray(cfg?.fields) ? cfg.fields : [];
      const storedRows: Array<Record<string, unknown>> = Array.isArray(
        (current[key] as any)?.rows,
      )
        ? ((current[key] as any).rows as Array<Record<string, unknown>>)
        : [];
      const storedSignature = (current[key] as any)?.signature as
        | Record<string, unknown>
        | undefined;

      const cleaned = rows.map((row, index) => {
        if (fields.length === 0) return row;
        const out: Record<string, unknown> = { ...row };
        const stored = storedRows[index];
        for (const field of fields) {
          const fieldKey = String(field?.key ?? '');
          if (!fieldKey) continue;
          const options: string[] = Array.isArray(field.options) ? field.options : [];
          const incoming = out[fieldKey];
          const hasValue =
            incoming !== undefined && incoming !== null && String(incoming).trim() !== '';
          const allowed =
            fieldAllowed(field) &&
            (!hasValue ||
              options.length === 0 ||
              (field.type === 'select' || field.type === 'radio'
                ? options.includes(String(incoming))
                : true));
          if (allowed) continue;
          if (stored && stored[fieldKey] !== undefined) out[fieldKey] = stored[fieldKey];
          else delete out[fieldKey];
        }
        return out;
      });

      // "User" fields (Done by / Checked by) need an electronic signature on save.
      const userFieldKeys = fields
        .filter((field) => field?.type === 'user' && field?.key)
        .map((field) => String(field.key));
      const userValues = (list: Array<Record<string, unknown>>) =>
        JSON.stringify(
          list.map((row) => userFieldKeys.map((fieldKey) => String(row?.[fieldKey] ?? ''))),
        );
      const signatureStale =
        userFieldKeys.length > 0 &&
        (!storedSignature || userValues(cleaned) !== userValues(storedRows));

      if (signatureStale) {
        const password = value?.signature?.password;
        if (!password) {
          throw new AppError(
            400,
            'SIGNATURE_REQUIRED',
            'An electronic signature is required to save this section',
          );
        }
        if (!signerVerified) {
          await verifyESignature(user, password);
          signerVerified = true;
        }
        nextSections[key] = {
          rows: cleaned,
          signature: {
            userId: user.id,
            name: user.name,
            employeeId: user.employeeId,
            role: user.role,
            signedAt: new Date().toISOString(),
            statement:
              value?.signature?.statement?.trim() ||
              'I confirm the selected users performed / checked the recorded step.',
          },
        };
      } else {
        nextSections[key] = {
          rows: cleaned,
          ...(storedSignature ? { signature: storedSignature } : {}),
        };
      }
    }
    stages.customSections = nextSections;
    batch.stages = stages;
    batch.markModified('stages');
    await batch.save();

    await writeAudit({
      actor: req.user,
      action: 'SAVE_CUSTOM_SECTIONS',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      newValue: nextSections,
      req,
    });
    res.json(ok(serializeBatch(batch)));
  } catch (err) {
    next(err);
  }
}

export async function getBatchPdf(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await Batch.findById(req.params.batchId);
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
    const pdfProduct = await Product.findById(batch.productId);
    const pdfExpiry = computeExpiryDate(batch.manufacturingDate, pdfProduct?.shelfLifeMonths);
    if (pdfExpiry) batch.expiryDate = pdfExpiry;

    await writeAudit({
      actor: req.user,
      action: 'GENERATE_BMR_PDF',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      req,
    });

    const bmrSnap = batch.bmrTemplateSnapshot as
      | {
          templateName?: string;
          docId?: string;
          issueNo?: string;
          revisionNo?: number;
          effectiveDate?: string;
          version?: number;
          document?: Record<string, unknown>;
        }
      | undefined;
    if (bmrSnap?.document) {
      const product = pdfProduct;
      const attachments = await Attachment.find({ batchId: batch._id }).sort({ createdAt: 1 }).lean();
      const result = await renderBmrDocumentPdf({
        document: bmrSnap.document,
        template: {
          name: bmrSnap.templateName ?? 'BMR Template',
          docId: bmrSnap.docId,
          issueNo: bmrSnap.issueNo,
          revisionNo: bmrSnap.revisionNo,
          effectiveDate: bmrSnap.effectiveDate,
          version: bmrSnap.version,
        },
        batch: batch.toObject() as unknown as Record<string, unknown>,
        product: product ? (product.toObject() as unknown as Record<string, unknown>) : null,
        data: (batch.bmrData ?? {}) as Record<string, unknown>,
        attachments: attachments as Array<Record<string, unknown>>,
        sample: false,
      });
      const safeBatch = String(batch.batchNo || 'BMR').replace(/[^a-zA-Z0-9._-]+/g, '-');
      const inline = req.query.inline === '1' || req.query.inline === 'true';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(result.buffer.length));
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="BMR-${safeBatch}.pdf"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.end(result.buffer);
      return;
    }

    const snap = (batch.processParamsSnapshot ?? {}) as Record<string, unknown>;
    if (snap.docId) {
      await streamTemplateBmrPdf(batch, res);
    } else {
      await streamBmrPdf(batch, res);
    }
  } catch (err) {
    next(err);
  }
}

/** Save manually entered dynamic BMR record data (fields / tables / signatures). */
export async function saveBatchBmrData(req: Request, res: Response, next: NextFunction) {
  try {
    const batch = await Batch.findById(req.params.batchId);
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Batch not found');
    const lockedStatuses = new Set([
      BatchStatus.RELEASED,
      BatchStatus.DISPATCHED,
      BatchStatus.CANCELLED,
      BatchStatus.ARCHIVED,
      BatchStatus.REJECTED,
    ]);
    if (lockedStatuses.has(batch.status)) {
      throw new AppError(
        400,
        'INVALID_STATE',
        `BMR record data cannot be edited while the batch is ${batch.status}`,
      );
    }
    const body = req.body as { data: Record<string, unknown>; reason?: string };
    if (!body?.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'data object is required');
    }
    const oldData = batch.bmrData ?? {};
    batch.bmrData = body.data;
    batch.markModified('bmrData');
    await batch.save();
    await writeAudit({
      actor: req.user,
      action: 'SAVE_BMR_DATA',
      entityType: 'Batch',
      entityId: batch.id,
      batchId: batch.id,
      oldValue: oldData,
      newValue: body.data,
      reason: body.reason?.trim() || undefined,
      req,
    });
    res.json(ok(serializeBatch(batch)));
  } catch (err) {
    next(err);
  }
}

export const getBatchAudit = auditController.listBatchAudit;
