import { Router } from 'express';
import { z } from 'zod';
import {
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../middleware/auth.middleware.ts';
import {
  bulkUpdateShipmentDate,
  createMainCargoRow,
  createRegistrationShipment,
  createSheetColumn,
  deleteSheetColumn,
  getDashboardAnalytics,
  getShipmentDetail,
  importMainCargoCsvBatch,
  listSheetColumns,
  listShipments,
  publicTrackShipment,
  publicVerifyDocument,
  recordShipmentPayment,
  softDeleteShipment,
  updateSheetColumn,
  updateShipmentInline,
} from '../services/cargo.service.ts';
import { AppError } from '../services/phase1.service.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import {
  generateDesktopInstaller,
  type DesktopInstallerPlatform,
  validateInstallerOrigin,
} from '../utils/desktopInstaller.ts';

export const cargoRouter = Router();

function handleError(res: Parameters<Parameters<Router['get']>[1]>[1], err: unknown) {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return;
  }
  console.error('Cargo API error:', err);
  res.status(500).json({ error: 'Internal server error' });
}

// Public Tracking & QR Verification (No login required)
cargoRouter.get('/public/track/:trackingNumber', async (req, res) => {
  try {
    const data = await publicTrackShipment(req.params.trackingNumber);
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

cargoRouter.get('/public/verify/:code', async (req, res) => {
  try {
    const data = await publicVerifyDocument(req.params.code);
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

// Downloadable Windows/Mac Online Desktop Launcher (strictly bound to this app's own origin)
cargoRouter.get('/public/desktop-installer/:platform', (req, res) => {
  try {
    const rawPlatform = String(req.params.platform || '').toLowerCase();
    const allowedPlatforms: DesktopInstallerPlatform[] = [
      'windows',
      'windows-url',
      'mac',
    ];
    if (!allowedPlatforms.includes(rawPlatform as DesktopInstallerPlatform)) {
      throw new AppError(400, 'Supported platforms are: windows, windows-url, mac.');
    }

    const host = req.get('host') || '';
    const proto = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https'
      ? 'https'
      : 'http';
    const candidateOrigin = process.env.APP_URL?.trim() || `${proto}://${host}`;
    const safeOrigin = validateInstallerOrigin(candidateOrigin);
    const file = generateDesktopInstaller(
      rawPlatform as DesktopInstallerPlatform,
      safeOrigin
    );

    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.content);
  } catch (err) {
    if (err instanceof AppError) {
      handleError(res, err);
      return;
    }
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to generate installer.',
    });
  }
});

// Dashboard Analytics
cargoRouter.get(
  '/dashboard',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await getDashboardAnalytics(
        req.user!,
        typeof req.query.branchId === 'string' ? req.query.branchId : undefined
      );
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Shipments List (MAIN_CARGO, REGISTRATION, or ALL)
cargoRouter.get(
  '/shipments',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await listShipments(req.user!, {
        sheetType: typeof req.query.sheetType === 'string' ? req.query.sheetType : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        goodsStatus: typeof req.query.goodsStatus === 'string' ? req.query.goodsStatus : undefined,
        paymentStatus: typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus : undefined,
        callStatus: typeof req.query.callStatus === 'string' ? req.query.callStatus : undefined,
        cargoCondition: typeof req.query.cargoCondition === 'string' ? req.query.cargoCondition : undefined,
        originCity: typeof req.query.originCity === 'string' ? req.query.originCity : undefined,
        destinationCity: typeof req.query.destinationCity === 'string' ? req.query.destinationCity : undefined,
        dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 100,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Custom Main Cargo Columns CRUD (registered before /shipments/:idOrCode)
cargoRouter.get(
  '/shipments/columns',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const sheetType =
        typeof req.query.sheetType === 'string' && req.query.sheetType.trim()
          ? req.query.sheetType.trim().toUpperCase()
          : 'MAIN_CARGO';
      const data = await listSheetColumns(sheetType);
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

cargoRouter.post('/shipments/columns', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    if (!hasPermission(user, 'shipments.edit') && !hasPermission(user, 'shipments.create')) {
      res.status(403).json({ error: 'Forbidden: Missing permission to add sheet columns' });
      return;
    }
    const parsed = z
      .object({
        sheetType: z.string().max(40).optional(),
        label: z.string().min(1).max(60),
        dataType: z.enum(['TEXT', 'NUMBER', 'DATE']).optional(),
      })
      .parse(req.body);
    const column = await createSheetColumn(user, parsed, req);
    res.status(201).json({ column });
  } catch (err) {
    handleError(res, err);
  }
});

cargoRouter.patch(
  '/shipments/columns/:id',
  requireAuth,
  requirePermission('shipments.edit'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = z
        .object({
          label: z.string().min(1).max(60).optional(),
          dataType: z.enum(['TEXT', 'NUMBER', 'DATE']).optional(),
        })
        .parse(req.body);
      const column = await updateSheetColumn(req.user!, id, parsed, req);
      res.json({ column });
    } catch (err) {
      handleError(res, err);
    }
  }
);

cargoRouter.delete(
  '/shipments/columns/:id',
  requireAuth,
  requirePermission('shipments.edit'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const deleted = await deleteSheetColumn(req.user!, id, req);
      res.json({ column: deleted });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Single Shipment + Invoice + Payments + Receipts + Timeline
cargoRouter.get(
  '/shipments/:idOrCode',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await getShipmentDetail(req.user!, String(req.params.idOrCode));
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Create Main Cargo Row (CRG-...)
const mainCargoSchema = z.object({
  cargoNumber: z.string().max(40).optional(),
  shipmentDate: z.string().max(20).optional(),
  senderName: z.string().max(120).optional(),
  originCity: z.string().max(80).optional(),
  receiverName: z.string().max(120).optional(),
  receiverPhone: z.string().max(40).optional(),
  itemDescription: z.string().max(240).optional(),
  weightKg: z.coerce.number().min(0).optional(),
  balanceInput: z.string().max(60).optional(),
  dispatched: z.boolean().optional(),
  destinationCity: z.string().max(80).optional(),
  callStatus: z.string().max(80).optional(),
  cargoCondition: z.string().max(80).optional(),
  goodsStatus: z
    .enum([
      'Package in',
      'Processing',
      'In Transit',
      'Arrived',
      'Ready for Collection',
      'OUT',
      'Delivered',
    ])
    .optional(),
  receivedByName: z.string().max(120).optional(),
  releasedByName: z.string().max(120).optional(),
  customFields: z.record(z.string(), z.string().max(500)).optional(),
  notes: z.string().max(400).optional(),
  branchId: z.coerce.number().int().positive().optional(),
});

cargoRouter.post(
  '/shipments/main-cargo',
  requireAuth,
  requirePermission('shipments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = mainCargoSchema.parse(req.body);
      const created = await createMainCargoRow(req.user!, parsed, req);
      res.status(201).json({ shipment: created });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Create Goods Shipment Registration (GTC-...)
const registrationSchema = z.object({
  cargoNumber: z.string().max(40).optional(),
  shipmentDate: z.string().max(20).optional(),
  senderName: z.string().max(120).default(''),
  senderPhone: z.string().max(40).optional(),
  receiverName: z.string().max(120).default(''),
  receiverPhone: z.string().max(40).default(''),
  originCity: z.string().max(80).default('HARGEISA'),
  destinationCity: z.string().max(80).default(''),
  itemDescription: z.string().max(240).default(''),
  packagesCount: z.coerce.number().int().min(1).default(1),
  weightKg: z.coerce.number().min(0).default(0),
  pricePerKg: z.coerce.number().min(0).default(0),
  additionalExpenses: z.coerce.number().min(0).optional(),
  discountAmount: z.coerce.number().min(0).optional(),
  amountPaid: z.coerce.number().min(0).optional(),
  paymentMethod: z
    .enum(['CASH', 'ZAAD', 'EDAHAB', 'CHEQUE', 'BANK_TRANSFER', 'CARD'])
    .optional(),
  cargoType: z.enum(['AIR', 'SEA', 'LAND']).optional(),
  pricingRuleId: z.coerce.number().int().positive().optional(),
  pricingSnapshot: z.record(z.string(), z.unknown()).optional(),
  balanceInput: z.string().max(60).optional(),
  dispatched: z.boolean().optional(),
  goodsStatus: z
    .enum([
      'Package in',
      'Processing',
      'In Transit',
      'Arrived',
      'Ready for Collection',
      'OUT',
      'Delivered',
    ])
    .optional(),
  callStatus: z.string().max(80).optional(),
  cargoCondition: z.string().max(80).optional(),
  customFields: z.record(z.string(), z.string().max(500)).optional(),
  notes: z.string().max(400).optional(),
  branchId: z.coerce.number().int().positive().optional(),
});

cargoRouter.post(
  '/shipments/registration',
  requireAuth,
  requirePermission('shipments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = registrationSchema.parse(req.body);
      const created = await createRegistrationShipment(req.user!, parsed, req);
      res.status(201).json({ shipment: created });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Inline update on any shipment (Dispatch checkbox, Call Status, Cargo Condition, Balance, Weight, etc.)
const inlineUpdateSchema = z.object({
  shipmentDate: z.string().max(20).optional(),
  senderName: z.string().max(120).optional(),
  senderPhone: z.string().max(40).optional(),
  receiverName: z.string().max(120).optional(),
  receiverPhone: z.string().max(40).optional(),
  originCity: z.string().max(80).optional(),
  destinationCity: z.string().max(80).optional(),
  itemDescription: z.string().max(240).optional(),
  packagesCount: z.coerce.number().int().min(1).optional(),
  weightKg: z.coerce.number().min(0).optional(),
  ratePerUnit: z.coerce.number().min(0).optional(),
  additionalExpenses: z.coerce.number().min(0).optional(),
  discountAmount: z.coerce.number().min(0).optional(),
  balanceInput: z.string().max(60).optional(),
  dispatched: z.boolean().optional(),
  goodsStatus: z
    .enum([
      'Package in',
      'Processing',
      'In Transit',
      'Arrived',
      'Ready for Collection',
      'OUT',
      'Delivered',
    ])
    .optional(),
  callStatus: z.string().max(80).optional(),
  cargoCondition: z.string().max(80).optional(),
  receivedByName: z.string().max(120).optional(),
  releasedByName: z.string().max(120).optional(),
  customFields: z.record(z.string(), z.string().max(500)).optional(),
  notes: z.string().max(400).optional(),
  version: z.number().int().positive().optional(),
});

cargoRouter.patch(
  '/shipments/bulk-date',
  requireAuth,
  requirePermission('shipments.edit'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = z
        .object({
          sheetType: z.enum(['MAIN_CARGO', 'REGISTRATION']),
          fromDate: z.string().min(8).max(20),
          toDate: z.string().min(8).max(20),
        })
        .parse(req.body);
      const result = await bulkUpdateShipmentDate(req.user!, parsed, req);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  }
);

cargoRouter.patch('/shipments/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const canEdit = hasPermission(user, 'shipments.edit');
    const canStatus = hasPermission(user, 'shipments.status');
    if (!canEdit && !canStatus) {
      res.status(403).json({ error: 'Forbidden: Missing shipment edit/status permission' });
      return;
    }

    const id = z.coerce.number().int().positive().parse(req.params.id);
    const parsed = inlineUpdateSchema.parse(req.body);

    // Status-only officers can only update dispatch/goodsStatus/callStatus/cargoCondition/staff signoff
    if (!canEdit) {
      const updated = await updateShipmentInline(
        user,
        id,
        {
          dispatched: parsed.dispatched,
          goodsStatus: parsed.goodsStatus,
          callStatus: parsed.callStatus,
          cargoCondition: parsed.cargoCondition,
          receivedByName: parsed.receivedByName,
          releasedByName: parsed.releasedByName,
          version: parsed.version,
        },
        req
      );
      res.json({ shipment: updated });
      return;
    }

    const updated = await updateShipmentInline(user, id, parsed, req);
    res.json({ shipment: updated });
  } catch (err) {
    handleError(res, err);
  }
});

// Record Payment & Generate Receipt
cargoRouter.post(
  '/shipments/:id/payments',
  requireAuth,
  requirePermission('payments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = z
        .object({
          amount: z.coerce.number().positive(),
          method: z.enum(['CASH', 'ZAAD', 'EDAHAB', 'CHEQUE', 'BANK_TRANSFER', 'CARD']),
          payerName: z.string().max(120).optional(),
          referenceNo: z.string().max(80).optional(),
          notes: z.string().max(240).optional(),
        })
        .parse(req.body);
      const result = await recordShipmentPayment(req.user!, id, parsed, req);
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// CSV Import Batch
cargoRouter.post(
  '/shipments/import-csv',
  requireAuth,
  requirePermission('shipments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { csvText } = z.object({ csvText: z.string().min(10).max(2_000_000) }).parse(req.body);
      const report = await importMainCargoCsvBatch(req.user!, csvText, req);
      res.json(report);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// Soft-delete shipment
cargoRouter.delete(
  '/shipments/:id',
  requireAuth,
  requirePermission('shipments.delete'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const deleted = await softDeleteShipment(req.user!, id, req);
      res.json({ shipment: deleted });
    } catch (err) {
      handleError(res, err);
    }
  }
);
