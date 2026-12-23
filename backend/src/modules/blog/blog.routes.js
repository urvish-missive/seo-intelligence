// backend/src/modules/blog/blog.routes.js
// Blog Studio: topics, outlines and blogs per website. AI steps cost money, so they
// need the same permission as editing the website.

import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { requireWorkspaceAccess } from '../../middleware/tenantIsolation.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { BadRequestError } from '../../middleware/errorHandler.js';
import { blogService } from './blog.service.js';

const router = Router();
const base = '/workspaces/:workspaceId/websites/:websiteId/blog';
const wrap = (fn, status = 200) => async (req, res, next) => {
  try {
    res.status(status).json({ success: true, data: (await fn(req)) ?? null });
  } catch (err) {
    next(err);
  }
};
const site = (req) => [req.params.workspaceId, req.params.websiteId];
const ids = (req) => [...site(req), req.params.postId];
const parse = (schema, body) => {
  const r = schema.safeParse(body || {});
  if (!r.success) throw new BadRequestError('Some of the details sent are not valid.');
  return r.data;
};
const EDIT = z.object({
  notes: z.string().nullable().optional(),
  title: z.string().optional(),
  metaTitle: z.string().optional(),
  metaDescription: z.string().optional(),
  slug: z.string().optional(),
  article: z.string().optional(),
  status: z.enum(['topic', 'outlined', 'draft', 'approved', 'rejected']).optional(),
});
const WRITE = z.object({ outline: z.number().int().min(0).max(3) });
const OUTLINE = z.object({ was: z.string(), outline: z.record(z.string(), z.any()).nullable() });
const INDEX = z.object({ index: z.coerce.number().int().min(0).max(3) });
const view = [authenticate, requireWorkspaceAccess, requirePermission('websites.view')];
const edit = [authenticate, requireWorkspaceAccess, requirePermission('websites.update')];

router.get(base, ...view, wrap((req) => blogService.list(...site(req))));
router.post(`${base}/topics`, ...edit, wrap((req) => blogService.findTopics(...site(req)), 202));
router.get(`${base}/:postId`, ...view, wrap((req) => blogService.get(...ids(req))));
router.patch(`${base}/:postId`, ...edit, wrap((req) => blogService.update(...ids(req), parse(EDIT, req.body))));
router.post(`${base}/:postId/outlines`, ...edit, wrap((req) => blogService.makeOutlines(...ids(req)), 202));
router.put(`${base}/:postId/outlines/:index`, ...edit, wrap((req) => blogService.changeOutline(...ids(req), parse(INDEX, req.params).index, parse(OUTLINE, req.body))));
router.delete(`${base}/:postId`, ...edit, wrap((req) => blogService.remove(...ids(req))));
router.post(`${base}/:postId/write`, ...edit, wrap((req) => blogService.write(...ids(req), parse(WRITE, req.body)), 202));
router.post(`${base}/:postId/google`, ...edit, wrap((req) => blogService.checkGoogle(...ids(req))));

export default router;
