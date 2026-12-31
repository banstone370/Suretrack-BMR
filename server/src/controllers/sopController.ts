import { NextFunction, Request, Response } from 'express';
import { writeAudit } from '../audit/auditLogger.js';
import { Sop } from '../models/Sop.js';
import { Attachment } from '../models/Attachment.js';
import { AppError, ok } from '../utils/errors.js';

export async function listSops(req: Request, res: Response, next: NextFunction) {
  try {
    const { status } = req.query;
    const filter: Record<string, unknown> = {};
    if (status) filter.status = status;
    const items = await Sop.find(filter).sort({ sopNo: 1, version: -1 });
    res.json(ok(items));
  } catch (err) {
    next(err);
  }
}

export async function createSop(req: Request, res: Response, next: NextFunction) {
  try {
    const body = req.body as {
      sopNo: string;
      title: string;
      version: string;
      effectiveDate: string;
      documentUrl?: string;
      description?: string;
      sections?: Array<{ title?: string; content?: string }>;
      status?: 'DRAFT' | 'APPROVED' | 'SUPERSEDED';
    };
    if (!body.sopNo?.trim() || !body.title?.trim() || !body.version?.trim()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'SOP no., title and version are required');
    }
    const sections = (Array.isArray(body.sections) ? body.sections : [])
      .map((s) => ({
        title: String(s?.title ?? '').trim(),
        content: String(s?.content ?? '').trim(),
      }))
      .filter((s) => s.title && s.content);
    const sop = await Sop.create({
      sopNo: body.sopNo.trim().toUpperCase(),
      title: body.title.trim(),
      version: body.version.trim(),
      effectiveDate: new Date(body.effectiveDate || Date.now()),
      documentUrl: body.documentUrl,
      description: body.description,
      sections,
      status: body.status ?? 'DRAFT',
      approvedBy: body.status === 'APPROVED' ? req.user!.id : undefined,
    });

    await writeAudit({
      actor: req.user,
      action: 'CREATE_SOP',
      entityType: 'Sop',
      entityId: sop.id,
      newValue: sop.toObject(),
      req,
    });

    res.status(201).json(ok(sop));
  } catch (err) {
    next(err);
  }
}

export async function updateSop(req: Request, res: Response, next: NextFunction) {
  try {
    const sop = await Sop.findById(req.params.id);
    if (!sop) throw new AppError(404, 'NOT_FOUND', 'SOP not found');

    const body = req.body as Partial<{
      sopNo: string;
      title: string;
      version: string;
      effectiveDate: string;
      documentUrl: string;
      description: string;
      sections: Array<{ title?: string; content?: string }>;
      status: 'DRAFT' | 'APPROVED' | 'SUPERSEDED';
    }>;

    const old = sop.toObject();
    if (body.sopNo !== undefined) {
      const nextNo = body.sopNo.trim().toUpperCase();
      if (!nextNo) throw new AppError(400, 'VALIDATION_ERROR', 'SOP no. is required');
      sop.sopNo = nextNo;
    }
    if (body.version !== undefined) {
      const nextVersion = body.version.trim();
      if (!nextVersion) throw new AppError(400, 'VALIDATION_ERROR', 'SOP version is required');
      sop.version = nextVersion;
    }
    if (body.sopNo !== undefined || body.version !== undefined) {
      const duplicate = await Sop.findOne({
        _id: { $ne: sop._id },
        sopNo: sop.sopNo,
        version: sop.version,
      });
      if (duplicate) {
        throw new AppError(409, 'CONFLICT', 'An SOP with this SOP no. and version already exists');
      }
    }
    if (body.title !== undefined) sop.title = body.title;
    if (body.effectiveDate) sop.effectiveDate = new Date(body.effectiveDate);
    if (body.documentUrl !== undefined) sop.documentUrl = body.documentUrl;
    if (body.description !== undefined) sop.description = body.description;
    if (body.sections !== undefined) {
      sop.sections = (Array.isArray(body.sections) ? body.sections : [])
        .map((s) => ({
          title: String(s?.title ?? '').trim(),
          content: String(s?.content ?? '').trim(),
        }))
        .filter((s) => s.title && s.content);
    }
    if (body.status) {
      sop.status = body.status;
      if (body.status === 'APPROVED') sop.approvedBy = req.user!.id as unknown as typeof sop.approvedBy;
    }
    await sop.save();

    await writeAudit({
      actor: req.user,
      action: 'UPDATE_SOP',
      entityType: 'Sop',
      entityId: sop.id,
      oldValue: old,
      newValue: sop.toObject(),
      req,
    });

    res.json(ok(sop));
  } catch (err) {
    next(err);
  }
}

export async function deleteSop(req: Request, res: Response, next: NextFunction) {
  try {
    const sop = await Sop.findById(req.params.id);
    if (!sop) throw new AppError(404, 'NOT_FOUND', 'SOP not found');

    const oldValue = sop.toObject();
    const attachments = await Attachment.find({ sopId: sop._id }).select('_id');
    await Attachment.deleteMany({ sopId: sop._id });
    await sop.deleteOne();

    await writeAudit({
      actor: req.user,
      action: 'DELETE_SOP',
      entityType: 'Sop',
      entityId: String(oldValue._id),
      oldValue,
      req,
    });

    res.json(
      ok({
        id: String(oldValue._id),
        deleted: true,
        removedAttachments: attachments.length,
      }),
    );
  } catch (err) {
    next(err);
  }
}
