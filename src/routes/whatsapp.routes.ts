import { Router, type Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../middleware/auth.middleware.ts';
import { AppError } from '../services/phase1.service.ts';
import {
  createWhatsAppTemplateSubmission,
  fetchWhatsAppMediaBinary,
  getWhatsAppAdminSettingsAndStatus,
  getWhatsAppConversationDetail,
  getWhatsAppSummaryStats,
  listRecentWebhookEvents,
  listWhatsAppConversations,
  listWhatsAppTemplates,
  processMetaWebhookPayload,
  sendWhatsAppMessageFromDashboard,
  sendWhatsAppTemplateMessage,
  startOrOpenWhatsAppConversation,
  syncWhatsAppTemplatesFromMeta,
  updateWhatsAppAdminSettings,
  updateWhatsAppConversationMeta,
  uploadWhatsAppMediaToMeta,
  verifyMetaWebhookChallenge,
} from '../services/whatsapp.service.ts';
import { WHATSAPP_ALLOWED_UPLOAD_MIMES } from '../utils/whatsappLogic.ts';

export const whatsappWebhookRouter = Router();
export const whatsappApiRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (!WHATSAPP_ALLOWED_UPLOAD_MIMES.has(file.mimetype)) {
      cb(new AppError(400, `Unsupported file type for WhatsApp: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  },
});

function handleError(res: Parameters<Parameters<Router['get']>[1]>[1], err: unknown) {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof z.ZodError) {
    res
      .status(400)
      .json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return;
  }
  if (err instanceof multer.MulterError) {
    res.status(400).json({ error: `Media upload error: ${err.message}` });
    return;
  }
  console.error('WhatsApp API error:', err);
  res.status(500).json({ error: 'Internal server error' });
}

// ============================================================================
// META WHATSAPP CLOUD API WEBHOOK ENDPOINTS (PUBLIC, SIGNED / VERIFIED)
// ============================================================================

whatsappWebhookRouter.get('/webhook/whatsapp', async (req, res) => {
  try {
    const mode = typeof req.query['hub.mode'] === 'string' ? req.query['hub.mode'] : undefined;
    const token =
      typeof req.query['hub.verify_token'] === 'string' ? req.query['hub.verify_token'] : undefined;
    const challenge =
      typeof req.query['hub.challenge'] === 'string' ? req.query['hub.challenge'] : undefined;

    const outcome = await verifyMetaWebhookChallenge({ mode, token, challenge });
    res.status(outcome.statusCode).type('text/plain').send(outcome.body);
  } catch (err) {
    console.error('WhatsApp GET webhook error:', err);
    res.status(500).type('text/plain').send('Webhook verification error');
  }
});

whatsappWebhookRouter.post('/webhook/whatsapp', async (req, res) => {
  try {
    const reqWithRaw = req as Request & { rawBody?: Buffer };
    const rawBody = reqWithRaw.rawBody ?? Buffer.from(JSON.stringify(req.body || {}), 'utf8');
    const signatureHeader =
      typeof req.headers['x-hub-signature-256'] === 'string'
        ? req.headers['x-hub-signature-256']
        : undefined;

    const summary = await processMetaWebhookPayload({
      rawBody,
      signatureHeader,
      payload: (req.body || {}) as Record<string, unknown>,
      req,
    });

    res.status(200).json({
      received: true,
      ...summary,
    });
  } catch (err) {
    handleError(res, err);
  }
});

// ============================================================================
// AUTHENTICATED WHATSAPP CUSTOMER SERVICE DASHBOARD ROUTES (/api/whatsapp/*)
// ============================================================================

whatsappApiRouter.get(
  '/whatsapp/summary',
  requireAuth,
  requirePermission('whatsapp.view'),
  async (_req, res) => {
    try {
      const summary = await getWhatsAppSummaryStats();
      res.json(summary);
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.get(
  '/whatsapp/conversations',
  requireAuth,
  requirePermission('whatsapp.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const items = await listWhatsAppConversations(req.user!, { search, status });
      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.post(
  '/whatsapp/conversations',
  requireAuth,
  requirePermission('whatsapp.send'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = z
        .object({
          phoneNumber: z.string().min(7).max(30),
          customerName: z.string().max(160).optional(),
          customerId: z.coerce.number().int().positive().nullable().optional(),
        })
        .parse(req.body);
      const conversation = await startOrOpenWhatsAppConversation(req.user!, body, req);
      res.status(201).json({ conversation });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.get(
  '/whatsapp/conversations/:id',
  requireAuth,
  requirePermission('whatsapp.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const markRead = req.query.markRead !== 'false';
      const detail = await getWhatsAppConversationDetail(req.user!, id, markRead);
      res.json(detail);
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.patch(
  '/whatsapp/conversations/:id',
  requireAuth,
  requirePermission('whatsapp.send'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const body = z
        .object({
          status: z.enum(['OPEN', 'PENDING', 'RESOLVED']).optional(),
          customerName: z.string().min(1).max(160).optional(),
          notes: z.string().max(2000).optional(),
          tags: z.array(z.string().max(40)).max(20).optional(),
        })
        .parse(req.body);
      const conversation = await updateWhatsAppConversationMeta(req.user!, id, body, req);
      res.json({ conversation });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.post(
  '/whatsapp/conversations/:id/messages',
  requireAuth,
  requirePermission('whatsapp.send'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const conversationId = z.coerce.number().int().positive().parse(req.params.id);
      const body = z
        .object({
          messageType: z.enum(['text', 'image', 'document', 'audio', 'video']).default('text'),
          text: z.string().max(4096).optional(),
          mediaId: z.string().max(200).optional(),
          mediaUrl: z.string().max(1000).optional(),
          mediaMimeType: z.string().max(120).optional(),
          mediaFilename: z.string().max(200).optional(),
          caption: z.string().max(1024).optional(),
        })
        .parse(req.body);
      const message = await sendWhatsAppMessageFromDashboard(
        req.user!,
        { conversationId, ...body },
        req
      );
      res.status(201).json({ message });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.post(
  '/whatsapp/conversations/:id/template',
  requireAuth,
  requirePermission('whatsapp.send'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const conversationId = z.coerce.number().int().positive().parse(req.params.id);
      const body = z
        .object({
          templateId: z.coerce.number().int().positive(),
          bodyParameters: z.array(z.string().max(500)).max(10).optional(),
        })
        .parse(req.body);
      const message = await sendWhatsAppTemplateMessage(
        req.user!,
        { conversationId, ...body },
        req
      );
      res.status(201).json({ message });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.post(
  '/whatsapp/media/upload',
  requireAuth,
  requirePermission('whatsapp.send'),
  upload.single('file'),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.file) {
        throw new AppError(400, 'Please attach a file to upload.');
      }
      const uploaded = await uploadWhatsAppMediaToMeta({
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        filename: req.file.originalname,
      });
      res.status(201).json({
        mediaId: uploaded.mediaId,
        mimeType: req.file.mimetype,
        filename: req.file.originalname,
      });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.get(
  '/whatsapp/media/:mediaId',
  requireAuth,
  requirePermission('whatsapp.view'),
  async (req, res) => {
    try {
      const mediaId = String(req.params.mediaId || '');
      const { buffer, contentType } = await fetchWhatsAppMediaBinary(mediaId);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(buffer);
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.get(
  '/whatsapp/templates',
  requireAuth,
  requirePermission('whatsapp.view'),
  async (_req, res) => {
    try {
      const items = await listWhatsAppTemplates();
      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.post(
  '/whatsapp/templates/sync',
  requireAuth,
  requirePermission('whatsapp.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const result = await syncWhatsAppTemplatesFromMeta(req.user!, req);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.post(
  '/whatsapp/templates',
  requireAuth,
  requirePermission('whatsapp.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = z
        .object({
          name: z.string().min(2).max(120),
          language: z.string().min(2).max(20).default('en_US'),
          category: z.enum(['UTILITY', 'AUTHENTICATION', 'MARKETING']).default('UTILITY'),
          headerText: z.string().max(60).optional(),
          bodyText: z.string().min(3).max(1024),
          footerText: z.string().max(60).optional(),
          submitToMeta: z.boolean().default(false),
        })
        .parse(req.body);
      const template = await createWhatsAppTemplateSubmission(req.user!, body, req);
      res.status(201).json({ template });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.get(
  '/whatsapp/settings',
  requireAuth,
  requirePermission('whatsapp.view'),
  async (_req, res) => {
    try {
      const data = await getWhatsAppAdminSettingsAndStatus();
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.put(
  '/whatsapp/settings',
  requireAuth,
  requirePermission('whatsapp.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = z
        .object({
          businessName: z.string().min(2).max(160),
          businessPhoneNumber: z.string().min(6).max(40),
          defaultPhoneNumberId: z.string().min(4).max(60),
          graphApiVersion: z.string().min(3).max(12),
          autoReplyEnabled: z.boolean(),
          autoReplyCooldownMinutes: z.coerce.number().int().min(1).max(1440),
          autoSendReadReceipts: z.boolean(),
          greetingMessage: z.string().min(3).max(1500),
          cargoServicesReply: z.string().min(3).max(1500),
          travelTicketsReply: z.string().min(3).max(1500),
          flightInfoReply: z.string().min(3).max(1500),
          cargoTrackingReply: z.string().min(3).max(1500),
          customerSupportReply: z.string().min(3).max(1500),
          version: z.coerce.number().int().positive(),
        })
        .parse(req.body);
      const settings = await updateWhatsAppAdminSettings(req.user!, body, req);
      res.json({ settings });
    } catch (err) {
      handleError(res, err);
    }
  }
);

whatsappApiRouter.get(
  '/whatsapp/webhook-events',
  requireAuth,
  requirePermission('whatsapp.manage'),
  async (req, res) => {
    try {
      const limit = z.coerce.number().int().min(1).max(100).default(30).parse(req.query.limit ?? 30);
      const items = await listRecentWebhookEvents(limit);
      res.json({ items });
    } catch (err) {
      handleError(res, err);
    }
  }
);
