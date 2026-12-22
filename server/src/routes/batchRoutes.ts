import { Router } from 'express';
import * as batchController from '../controllers/batchController.js';
import * as lifecycle from '../controllers/batchLifecycleController.js';
import * as attachmentController from '../controllers/attachmentController.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { createBatchSchema, updateBatchDraftSchema } from '../validators/index.js';
import stageRoutes from './stageRoutes.js';
import * as templateStageController from '../controllers/templateStageController.js';

const router = Router();

router.use(requireAuth);

router.get('/', requirePermission('batches:view_all'), batchController.listBatches);
router.post(
  '/',
  requirePermission('batches:create'),
  validateBody(createBatchSchema),
  batchController.createBatch,
);
router.get('/:batchId', requirePermission('batches:view_all'), batchController.getBatch);
router.patch(
  '/:batchId',
  requirePermission('batches:edit_production'),
  validateBody(updateBatchDraftSchema),
  batchController.updateBatchDraft,
);
router.post(
  '/:batchId/start',
  requirePermission('batches:submit_production'),
  batchController.startBatch,
);
router.post('/:batchId/hold', lifecycle.holdBatch);
router.post('/:batchId/resume', lifecycle.resumeBatch);
router.post('/:batchId/cancel', lifecycle.cancelBatch);
router.post('/:batchId/archive', lifecycle.archiveBatch);
router.get('/:batchId/corrections', lifecycle.listBatchCorrections);
router.post(
  '/:batchId/corrections',
  requirePermission('batch:request_correction'),
  lifecycle.createCorrection,
);
router.post('/:batchId/corrections/:correctionId/resolve', lifecycle.resolveCorrectionHandler);
router.get(
  '/:batchId/timeline',
  requirePermission('batches:view_all'),
  batchController.getBatchTimeline,
);
router.get(
  '/:batchId/audit',
  requirePermission('batches:view_all'),
  batchController.getBatchAudit,
);
router.get(
  '/:batchId/pdf',
  requirePermission('pdf:generate'),
  batchController.getBatchPdf,
);
router.put(
  '/:batchId/bmr-data',
  requirePermission('batches:edit_production', 'products:manage'),
  batchController.saveBatchBmrData,
);
router.put(
  '/:batchId/custom-sections',
  requirePermission('batches:edit_production'),
  batchController.saveCustomSections,
);
router.get(
  '/:batchId/attachments',
  requirePermission('batches:view_all'),
  attachmentController.listBatchAttachments,
);
router.post(
  '/:batchId/attachments',
  requirePermission('batches:view_all'),
  attachmentController.upload.single('file'),
  attachmentController.uploadBatchAttachment,
);

router.get(
  '/:batchId/template-stages/:sectionId',
  requirePermission('batches:view_all'),
  templateStageController.getTemplateStage,
);
router.put(
  '/:batchId/template-stages/:sectionId',
  // Assigned section signers may also complete/save their stage; the controller
  // enforces the per-section authorization (admin, production editor or assignee).
  requirePermission('batches:view_all'),
  templateStageController.updateTemplateStage,
);
router.put(
  '/:batchId/template-stages/:sectionId/assign',
  requirePermission('products:manage'),
  templateStageController.assignTemplateStage,
);
router.post(
  '/:batchId/template-stages/:sectionId/sign',
  requirePermission('batches:view_all'),
  templateStageController.signTemplateStage,
);
router.post(
  '/:batchId/template-stages/:sectionId/throwback',
  requirePermission('batches:view_all'),
  templateStageController.throwbackTemplateStage,
);
router.post(
  '/:batchId/template-stages/:sectionId/images/:elementId',
  requirePermission('batches:view_all'),
  templateStageController.uploadStageImage.single('file'),
  templateStageController.uploadTemplateStageImage,
);

router.use('/:batchId', stageRoutes);

export default router;
