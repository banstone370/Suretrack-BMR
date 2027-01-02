import { Router } from 'express';
import * as controller from '../controllers/bmrTemplateController.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import {
  approveBmrTemplateSchema,
  assignBmrTemplateSchema,
  bmrBlockSchema,
  createBmrTemplateSchema,
  duplicateBmrTemplateSchema,
  overrideBmrTemplateSchema,
  previewBmrTemplateSchema,
  publishBmrTemplateSchema,
  rejectBmrTemplateSchema,
  updateBmrBlockSchema,
  updateBmrTemplateSchema,
} from '../validators/bmrTemplateSchemas.js';

const router = Router();

// Public, unguessable template image assets (used by the canvas <img> tags and PDF engine).
router.get('/assets/:file', controller.serveBmrAsset);

router.use(requireAuth);

const canManage = requirePermission('products:manage');
const canApprove = requirePermission('products:manage', 'qa:review');

router.get('/', controller.listBmrTemplates);
router.post('/', canManage, validateBody(createBmrTemplateSchema), controller.createBmrTemplate);

// Reusable sections / content blocks
router.get('/blocks', controller.listBmrBlocks);
router.post('/blocks', canManage, validateBody(bmrBlockSchema), controller.createBmrBlock);
router.put('/blocks/:blockId', canManage, validateBody(updateBmrBlockSchema), controller.updateBmrBlock);
router.delete('/blocks/:blockId', canManage, controller.deleteBmrBlock);

// Assets
router.post('/assets', canManage, controller.uploadBmrAsset.single('file'), controller.uploadBmrAssetHandler);

router.get('/:id', controller.getBmrTemplate);
router.put('/:id', canManage, validateBody(updateBmrTemplateSchema), controller.updateBmrTemplate);
router.delete('/:id', canManage, controller.deleteBmrTemplate);
router.post('/:id/duplicate', canManage, validateBody(duplicateBmrTemplateSchema), controller.duplicateBmrTemplate);
router.post('/:id/archive', canManage, controller.archiveBmrTemplate);
router.post('/:id/restore', canManage, controller.restoreBmrTemplate);

// Controlled status flow
router.post('/:id/submit', canManage, controller.submitBmrTemplate);
router.post('/:id/approve', canApprove, validateBody(approveBmrTemplateSchema), controller.approveBmrTemplate);
router.post('/:id/reject', canApprove, validateBody(rejectBmrTemplateSchema), controller.rejectBmrTemplate);
router.post('/:id/publish', canManage, validateBody(publishBmrTemplateSchema), controller.publishBmrTemplate);

// Versions / audit / preview
router.get('/:id/versions', controller.listBmrTemplateVersions);
router.get('/:id/versions/:version', controller.getBmrTemplateVersion);
router.post('/:id/versions/:version/restore', canManage, controller.restoreBmrTemplateVersion);
router.get('/:id/activity', controller.getBmrTemplateActivity);
router.post('/:id/preview', validateBody(previewBmrTemplateSchema), controller.previewBmrTemplate);
router.get('/:id/components-sheet', controller.downloadBmrComponentSheet);
router.post('/:id/components-sheet', controller.downloadBmrComponentSheet);

// Assignment
router.post('/:id/assign', canManage, validateBody(assignBmrTemplateSchema), controller.assignBmrTemplate);
router.post('/:id/unassign', canManage, validateBody(assignBmrTemplateSchema), controller.unassignBmrTemplate);
router.put(
  '/:id/assignments/:productId',
  canManage,
  validateBody(overrideBmrTemplateSchema),
  controller.setBmrProductOverride,
);

export default router;
