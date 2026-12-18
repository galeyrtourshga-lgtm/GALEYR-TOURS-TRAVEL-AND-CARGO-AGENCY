import { Router } from 'express';
import { z } from 'zod';
import {
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../middleware/auth.middleware.ts';
import {
  calculatePricingQuote,
  convertQuotationToShipment,
  createCargoManifest,
  createCargoTransfer,
  createExpense,
  createPassengerTicket,
  createPricingRule,
  createQuotation,
  getBranchPerformanceReport,
  getCargoManifestDetail,
  getPricingRuleHistory,
  listCargoManifests,
  listCargoTransfers,
  listExpenses,
  listPassengerTickets,
  listPricingRules,
  listQuotations,
  previewCargoManifest,
  receiveCargoTransfer,
  recordPassengerTicketPayment,
  softDeleteCargoManifest,
  softDeleteExpense,
  softDeletePassengerTicket,
  softDeletePricingRule,
  softDeleteQuotation,
  updateExpense,
  updatePricingRule,
  updateQuotation,
} from '../services/erpModules.service.ts';
import { AppError } from '../services/phase1.service.ts';

export const erpModulesRouter = Router();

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
  console.error('ERP Module API error:', err);
  res.status(500).json({ error: 'Internal server error' });
}

// ============================================================================
// 1. CARGO PRICE LIST & PRICING ENGINE
// ============================================================================

erpModulesRouter.get(
  '/pricing-rules',
  requireAuth,
  requirePermission('shipments.view'),
  async (req, res) => {
    try {
      const data = await listPricingRules({
        destination: typeof req.query.destination === 'string' ? req.query.destination : undefined,
        itemCategory:
          typeof req.query.itemCategory === 'string' ? req.query.itemCategory : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        activeOnly: req.query.activeOnly === 'true',
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.get(
  '/pricing-rules/:id/history',
  requireAuth,
  requirePermission('shipments.view'),
  async (req, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const history = await getPricingRuleHistory(id);
      res.json({ history });
    } catch (err) {
      handleError(res, err);
    }
  }
);

const pricingCreateSchema = z.object({
  itemCode: z.string().min(2).max(40),
  itemCategory: z.string().min(2).max(80),
  itemName: z.string().min(2).max(160),
  destination: z.string().min(2).max(80),
  pricingUnit: z.enum(['PER_KG', 'PER_PIECE', 'FLAT_ENVELOPE', 'FLAT_PARCEL']),
  unitRate: z.coerce.number().min(0),
  minCharge: z.coerce.number().min(0).optional(),
  handlingFee: z.coerce.number().min(0).optional(),
  bulkDiscountPct: z.coerce.number().min(0).max(100).optional(),
  handlingNotes: z.string().max(400).optional(),
  active: z.boolean().optional(),
});

erpModulesRouter.post(
  '/pricing-rules',
  requireAuth,
  requirePermission('settings.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = pricingCreateSchema.parse(req.body);
      const rule = await createPricingRule(req.user!, parsed, req);
      res.status(201).json({ rule });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.patch(
  '/pricing-rules/:id',
  requireAuth,
  requirePermission('settings.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = pricingCreateSchema
        .omit({ itemCode: true })
        .partial()
        .extend({
          changeReason: z.string().max(240).optional(),
          version: z.number().int().positive(),
        })
        .parse(req.body);
      const rule = await updatePricingRule(req.user!, id, parsed, req);
      res.json({ rule });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.delete(
  '/pricing-rules/:id',
  requireAuth,
  requirePermission('settings.manage'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const rule = await softDeletePricingRule(req.user!, id, req);
      res.json({ rule });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.post(
  '/pricing-rules/calculate',
  requireAuth,
  requirePermission('shipments.view'),
  async (req, res) => {
    try {
      const parsed = z
        .object({
          ruleId: z.coerce.number().int().positive().optional(),
          itemCategory: z.string().optional(),
          destination: z.string().optional(),
          weightKg: z.coerce.number().min(0).default(0),
          quantity: z.coerce.number().int().min(1).default(1),
          manualAdjustment: z.coerce.number().optional(),
          discountPct: z.coerce.number().min(0).max(100).optional(),
        })
        .parse(req.body);
      const result = await calculatePricingQuote(parsed);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// 2. DAY-TO-DAY EXPENSES
// ============================================================================

erpModulesRouter.get(
  '/expenses',
  requireAuth,
  requirePermission('expenses.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await listExpenses(req.user!, {
        dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
        recordedByName:
          typeof req.query.recordedByName === 'string' ? req.query.recordedByName : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
        paymentMethod:
          typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod : undefined,
        shipmentId: req.query.shipmentId ? Number(req.query.shipmentId) : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

const expenseSchema = z.object({
  branchId: z.coerce.number().int().positive().optional(),
  shipmentId: z.coerce.number().int().positive().nullable().optional(),
  category: z.string().min(2).max(80),
  description: z.string().min(2).max(240),
  amount: z.coerce.number().positive(),
  paymentMethod: z
    .enum(['CASH', 'ZAAD', 'EDAHAB', 'CHEQUE', 'BANK_TRANSFER', 'CARD'])
    .optional(),
  expenseDate: z.string().max(30).optional(),
  recordedByName: z.string().min(2).max(80),
  routeLabel: z.string().max(120).optional(),
  receiptRef: z.string().max(80).optional(),
  notes: z.string().max(400).optional(),
});

erpModulesRouter.post(
  '/expenses',
  requireAuth,
  requirePermission('expenses.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = expenseSchema.parse(req.body);
      const expense = await createExpense(req.user!, parsed, req);
      res.status(201).json({ expense });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.patch(
  '/expenses/:id',
  requireAuth,
  requirePermission('expenses.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = expenseSchema
        .partial()
        .extend({ version: z.number().int().positive() })
        .parse(req.body);
      const expense = await updateExpense(req.user!, id, parsed, req);
      res.json({ expense });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.delete(
  '/expenses/:id',
  requireAuth,
  requirePermission('expenses.approve'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const expense = await softDeleteExpense(req.user!, id, req);
      res.json({ expense });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// 3. GOBOLADA CARGO TRANSFERS & BRANCH PERFORMANCE
// ============================================================================

erpModulesRouter.get(
  '/transfers',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await listCargoTransfers(req.user!, {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.post(
  '/transfers',
  requireAuth,
  requirePermission('shipments.status'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = z
        .object({
          shipmentId: z.coerce.number().int().positive(),
          fromBranchId: z.coerce.number().int().positive().optional(),
          toBranchId: z.coerce.number().int().positive(),
          vehicleOrFlight: z.string().max(120).optional(),
          dispatchedBy: z.string().max(120).optional(),
          notes: z.string().max(400).optional(),
        })
        .parse(req.body);
      const transfer = await createCargoTransfer(req.user!, parsed, req);
      res.status(201).json({ transfer });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.patch(
  '/transfers/:id/receive',
  requireAuth,
  requirePermission('shipments.status'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = z
        .object({
          receivedBy: z.string().max(120).optional(),
          notes: z.string().max(300).optional(),
        })
        .parse(req.body || {});
      const transfer = await receiveCargoTransfer(req.user!, id, parsed, req);
      res.json({ transfer });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.get(
  '/branches/performance',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await getBranchPerformanceReport(req.user!);
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// 4. PASSENGER TICKET REGISTRATION (DIB U DIWAN GELIN)
// ============================================================================

erpModulesRouter.get(
  '/passenger-tickets',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await listPassengerTickets(req.user!, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        paymentStatus:
          typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus : undefined,
        flightDateFrom:
          typeof req.query.flightDateFrom === 'string' ? req.query.flightDateFrom : undefined,
        flightDateTo:
          typeof req.query.flightDateTo === 'string' ? req.query.flightDateTo : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.post(
  '/passenger-tickets',
  requireAuth,
  requirePermission('shipments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = z
        .object({
          branchId: z.coerce.number().int().positive().optional(),
          registrationDate: z.string().max(20).optional(),
          passengerName: z.string().min(2).max(120),
          telephone: z.string().max(40).optional(),
          departureCity: z.string().max(80).optional(),
          destination: z.string().min(2).max(80),
          airline: z.string().max(120).optional(),
          bookingReference: z.string().max(60).optional(),
          flightDate: z.string().max(20).optional(),
          ticketPrice: z.coerce.number().min(0),
          amountPaid: z.coerce.number().min(0).optional(),
          paymentMethod: z
            .enum(['CASH', 'ZAAD', 'EDAHAB', 'CHEQUE', 'BANK_TRANSFER', 'CARD'])
            .optional(),
          remarks: z.string().max(300).optional(),
          recordedByName: z.string().max(80).optional(),
        })
        .parse(req.body);
      const data = await createPassengerTicket(req.user!, parsed, req);
      res.status(201).json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.post(
  '/passenger-tickets/:id/payments',
  requireAuth,
  requirePermission('payments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = z
        .object({
          amount: z.coerce.number().positive(),
          method: z.enum(['CASH', 'ZAAD', 'EDAHAB', 'CHEQUE', 'BANK_TRANSFER', 'CARD']),
          remarks: z.string().max(240).optional(),
        })
        .parse(req.body);
      const result = await recordPassengerTicketPayment(req.user!, id, parsed, req);
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.delete(
  '/passenger-tickets/:id',
  requireAuth,
  requirePermission('shipments.delete'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const ticket = await softDeletePassengerTicket(req.user!, id, req);
      res.json({ ticket });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// 5. QUOTATIONS (QTN-...)
// ============================================================================

erpModulesRouter.get(
  '/quotations',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await listQuotations(req.user!, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

const quotationSchema = z.object({
  branchId: z.coerce.number().int().positive().optional(),
  shipmentId: z.coerce.number().int().positive().nullable().optional(),
  customerName: z.string().min(1).max(120),
  customerPhone: z.string().max(40).optional(),
  originCity: z.string().max(80).optional(),
  destinationCity: z.string().min(1).max(80),
  itemDescription: z.string().min(1).max(240),
  packagesCount: z.coerce.number().int().min(1).optional(),
  weightKg: z.coerce.number().min(0).optional(),
  ratePerKg: z.coerce.number().min(0).optional(),
  shippingFee: z.coerce.number().min(0).optional(),
  handlingFee: z.coerce.number().min(0).optional(),
  otherCharges: z.coerce.number().min(0).optional(),
  discountAmount: z.coerce.number().min(0).optional(),
  validUntil: z.string().max(30).optional(),
  status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'EXPIRED']).optional(),
  notes: z.string().max(400).optional(),
});

erpModulesRouter.post(
  '/quotations',
  requireAuth,
  requirePermission('shipments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = quotationSchema.parse(req.body);
      const quotation = await createQuotation(req.user!, parsed, req);
      res.status(201).json({ quotation });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.patch(
  '/quotations/:id',
  requireAuth,
  requirePermission('shipments.edit'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = quotationSchema
        .partial()
        .extend({
          status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'CONVERTED', 'EXPIRED']).optional(),
          version: z.number().int().positive(),
        })
        .parse(req.body);
      const quotation = await updateQuotation(req.user!, id, parsed, req);
      res.json({ quotation });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.post(
  '/quotations/:id/convert',
  requireAuth,
  requirePermission('shipments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const parsed = z
        .object({
          receiverName: z.string().max(120).optional(),
          receiverPhone: z.string().max(40).optional(),
          shipmentDate: z.string().max(20).optional(),
          amountPaid: z.coerce.number().min(0).optional(),
          paymentMethod: z
            .enum(['CASH', 'ZAAD', 'EDAHAB', 'CHEQUE', 'BANK_TRANSFER', 'CARD'])
            .optional(),
        })
        .parse(req.body || {});
      const data = await convertQuotationToShipment(req.user!, id, parsed, req);
      res.status(201).json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.delete(
  '/quotations/:id',
  requireAuth,
  requirePermission('shipments.delete'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const quotation = await softDeleteQuotation(req.user!, id, req);
      res.json({ quotation });
    } catch (err) {
      handleError(res, err);
    }
  }
);

// ============================================================================
// 6. DAILY CARGO MANIFESTS (STRICTLY ALAAB DIRIS / REGISTRATION ONLY)
// ============================================================================

erpModulesRouter.get(
  '/manifests/preview',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await previewCargoManifest(req.user!, {
        dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
        destination: typeof req.query.destination === 'string' ? req.query.destination : undefined,
        origin: typeof req.query.origin === 'string' ? req.query.origin : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.get(
  '/manifests',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const data = await listCargoManifests(req.user!, {
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.get(
  '/manifests/:id',
  requireAuth,
  requirePermission('shipments.view'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const data = await getCargoManifestDetail(req.user!, id);
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.post(
  '/manifests',
  requireAuth,
  requirePermission('shipments.create'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = z
        .object({
          branchId: z.coerce.number().int().positive().optional(),
          shipmentIds: z.array(z.coerce.number().int().positive()).min(1),
          originLabel: z.string().max(120).optional(),
          destinationFilter: z.string().max(80).optional(),
          routeLabel: z.string().max(200).optional(),
          periodStart: z.string().min(4).max(20),
          periodEnd: z.string().min(4).max(20),
          dateIssued: z.string().max(20).optional(),
          preparedBy: z.string().max(120).optional(),
          receivedByOffice: z.string().max(120).optional(),
          notes: z.string().max(400).optional(),
        })
        .parse(req.body);
      const manifest = await createCargoManifest(req.user!, parsed, req);
      res.status(201).json({ manifest });
    } catch (err) {
      handleError(res, err);
    }
  }
);

erpModulesRouter.delete(
  '/manifests/:id',
  requireAuth,
  requirePermission('shipments.delete'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const id = z.coerce.number().int().positive().parse(req.params.id);
      const manifest = await softDeleteCargoManifest(req.user!, id, req);
      res.json({ manifest });
    } catch (err) {
      handleError(res, err);
    }
  }
);

