import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.middleware.ts';
import {
  getDesktopBootstrapSnapshot,
  getDesktopDeltaChanges,
  pushDesktopMutations,
  subscribeDesktopSyncEvents,
} from '../services/desktopSync.service.ts';
import { AppError } from '../services/phase1.service.ts';
import type { SyncMutationEnvelope } from '../utils/syncLogic.ts';

export const desktopSyncRouter = Router();

const mutationSchema = z.object({
  clientMutationId: z.string().min(8).max(120),
  entityType: z.enum([
    'customer',
    'shipment',
    'expense',
    'pricing_rule',
    'manifest',
    'ticket',
    'invoice',
    'branch',
  ]),
  action: z.enum(['CREATE', 'UPDATE', 'DELETE']),
  recordId: z.number().int().positive().nullable().optional(),
  baseVersion: z.number().int().positive().nullable().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.string().min(1),
});

const pushBodySchema = z.object({
  mutations: z.array(mutationSchema).min(1).max(100),
});

desktopSyncRouter.get('/desktop/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'GALEYR Cargo & Travel ERP API',
    version: '1.0.0',
    realtime: 'sse',
    serverTime: new Date().toISOString(),
  });
});

desktopSyncRouter.get(
  '/desktop/sync/bootstrap',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const snapshot = await getDesktopBootstrapSnapshot(req.user!);
      res.json(snapshot);
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('Desktop bootstrap error:', err);
      res.status(500).json({ error: 'Unable to load synchronization snapshot.' });
    }
  }
);

desktopSyncRouter.get(
  '/desktop/sync/changes',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const since = typeof req.query.since === 'string' ? req.query.since : undefined;
      const changes = await getDesktopDeltaChanges(req.user!, since);
      res.json(changes);
    } catch (err) {
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('Desktop delta sync error:', err);
      res.status(500).json({ error: 'Unable to load incremental changes.' });
    }
  }
);

desktopSyncRouter.post(
  '/desktop/sync/push',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = pushBodySchema.parse(req.body);
      const outcome = await pushDesktopMutations(
        req.user!,
        parsed.mutations as SyncMutationEnvelope[],
        req
      );
      res.json(outcome);
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid sync mutation batch payload.' });
        return;
      }
      if (err instanceof AppError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('Desktop push sync error:', err);
      res.status(500).json({ error: 'Unable to process queued offline changes.' });
    }
  }
);

// Real-time Server-Sent Events stream for instant desktop/web refresh notifications
desktopSyncRouter.get(
  '/desktop/sync/events',
  requireAuth,
  (req: AuthenticatedRequest, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const userBranchId = req.user!.hasAllBranches ? null : req.user!.branchId;
    res.write(`data: ${JSON.stringify({ type: 'CONNECTED', timestamp: new Date().toISOString() })}\n\n`);

    const unsubscribe = subscribeDesktopSyncEvents((event) => {
      if (userBranchId !== null && event.branchId !== null && event.branchId !== userBranchId) {
        return;
      }
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    });

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  }
);
