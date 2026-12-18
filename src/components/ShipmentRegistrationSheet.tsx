import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calculator,
  CalendarPlus,
  Check,
  Columns,
  CreditCard,
  Edit3,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile } from '../types/phase1.ts';
import {
  KNOWN_CITIES,
  type SheetColumnRecord,
  type ShipmentRecord,
  type ShipmentsListResponse,
} from '../types/cargo.ts';
import type { PricingRuleRecord } from '../types/erp.ts';
import {
  calculateEnginePrice,
  computeInlineShipmentBilling,
  EXTENDED_GOODS_STATUSES,
  formatBannerDateDMY,
  formatDispatchTimestamp,
  getNextExcelRowKey,
} from '../utils/erpLogic.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface ShipmentRegistrationSheetProps {
  user: AuthUserProfile;
  onOpenInvoice: (shipmentId: number) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

const EXCEL_CELL_CLASS =
  'w-full px-1.5 py-1 bg-transparent border border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:bg-white dark:focus:bg-slate-950 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 focus:outline-none rounded text-[11px] transition-colors';

export const ShipmentRegistrationSheet: React.FC<ShipmentRegistrationSheetProps> = ({
  user,
  onOpenInvoice,
  onToast,
}) => {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const cellRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [activeDate, setActiveDate] = useState(todayIso);
  const [cellDrafts, setCellDrafts] = useState<Record<string, string>>({});
  const [editingBannerDate, setEditingBannerDate] = useState<string | null>(null);
  const [bannerDateDraft, setBannerDateDraft] = useState('');

  const [showAddColBar, setShowAddColBar] = useState(false);
  const [newColLabel, setNewColLabel] = useState('');
  const [newColType, setNewColType] = useState<'TEXT' | 'NUMBER' | 'DATE'>('TEXT');
  const [renamingCol, setRenamingCol] = useState<SheetColumnRecord | null>(null);
  const [renameColLabel, setRenameColLabel] = useState('');
  const [deleteColTarget, setDeleteColTarget] = useState<SheetColumnRecord | null>(null);

  const [payTarget, setPayTarget] = useState<ShipmentRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<
    'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD'
  >('CASH');
  const [deleteTarget, setDeleteTarget] = useState<ShipmentRecord | null>(null);

  const [form, setForm] = useState({
    shipmentDate: todayIso,
    senderName: '',
    senderPhone: '',
    receiverName: '',
    receiverPhone: '',
    originCity: 'HARGEISA',
    destinationCity: 'MOGADISHU',
    itemDescription: '',
    packagesCount: '1',
    weightKg: '',
    pricePerKg: '4.50',
    additionalExpenses: '0',
    discountAmount: '0',
    amountPaid: '0',
    paymentMethod: 'CASH' as 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD',
    pricingRuleId: '',
    dispatchExpenseAmount: '0',
    dispatchExpenseNote: '',
  });

  const [newRow, setNewRow] = useState({
    cargoNumber: '',
    shipmentDate: todayIso,
    senderName: '',
    senderPhone: '',
    receiverName: '',
    receiverPhone: '',
    originCity: '',
    destinationCity: '',
    itemDescription: '',
    packagesCount: '1',
    weightKg: '',
    pricePerKg: '',
    amountPaid: '',
    balanceInput: '',
    dispatched: false,
    goodsStatus: 'Package in',
    customFields: {} as Record<string, string>,
  });

  const rbacSubject = {
    roleSlug: user.roleSlug,
    status: user.status,
    branchId: user.branchId,
    hasAllBranches: user.hasAllBranches,
    permissions: user.permissions,
  };

  const canCreate = hasPermission(rbacSubject, 'shipments.create');
  const canEdit = hasPermission(rbacSubject, 'shipments.edit');
  const canStatus = hasPermission(rbacSubject, 'shipments.status');
  const canDelete = hasPermission(rbacSubject, 'shipments.delete');
  const canPay = hasPermission(rbacSubject, 'payments.create');
  const canManageColumns = canEdit || canCreate;

  const shipmentsQueryKey = ['shipments', 'REGISTRATION', search] as const;

  const regQuery = useQuery({
    queryKey: shipmentsQueryKey,
    queryFn: () => {
      const qs = new URLSearchParams({ sheetType: 'REGISTRATION', pageSize: '150' });
      if (search.trim()) qs.set('search', search.trim());
      return authFetch<ShipmentsListResponse>(`/api/shipments?${qs.toString()}`);
    },
  });

  const columnsQuery = useQuery({
    queryKey: ['sheet-columns', 'REGISTRATION'],
    queryFn: () =>
      authFetch<{ items: SheetColumnRecord[] }>('/api/shipments/columns?sheetType=REGISTRATION'),
  });

  const customColumns = columnsQuery.data?.items || [];

  const pricingQuery = useQuery({
    queryKey: ['pricing-rules', 'active-picker'],
    queryFn: () => authFetch<{ items: PricingRuleRecord[] }>('/api/pricing-rules?activeOnly=true'),
  });

  const pricingRules = useMemo(() => pricingQuery.data?.items || [], [pricingQuery.data?.items]);
  const selectedRule = useMemo(
    () => pricingRules.find((r) => String(r.id) === form.pricingRuleId) || null,
    [pricingRules, form.pricingRuleId]
  );

  const enginePreview = useMemo(() => {
    if (!selectedRule) return null;
    return calculateEnginePrice({
      rule: {
        id: selectedRule.id,
        pricingUnit: selectedRule.pricingUnit,
        unitRate: Number(selectedRule.unitRate),
        minCharge: Number(selectedRule.minCharge),
        handlingFee: Number(selectedRule.handlingFee),
        bulkDiscountPct: Number(selectedRule.bulkDiscountPct),
      },
      weightKg: Number(form.weightKg) || 0,
      quantity: Number(form.packagesCount) || 1,
    });
  }, [selectedRule, form.weightKg, form.packagesCount]);

  const applyPricingRule = (ruleIdStr: string) => {
    const rule = pricingRules.find((r) => String(r.id) === ruleIdStr);
    if (!rule) {
      setForm((prev) => ({ ...prev, pricingRuleId: '' }));
      return;
    }
    const calc = calculateEnginePrice({
      rule: {
        id: rule.id,
        pricingUnit: rule.pricingUnit,
        unitRate: Number(rule.unitRate),
        minCharge: Number(rule.minCharge),
        handlingFee: Number(rule.handlingFee),
        bulkDiscountPct: Number(rule.bulkDiscountPct),
      },
      weightKg: Number(form.weightKg) || 0,
      quantity: Number(form.packagesCount) || 1,
    });
    setForm((prev) => ({
      ...prev,
      pricingRuleId: ruleIdStr,
      destinationCity: rule.destination || prev.destinationCity,
      pricePerKg: String(Number(rule.unitRate)),
      additionalExpenses: String(calc.handlingFee),
      discountAmount: String(calc.discountAmount),
    }));
  };

  const liveBilling = computeInlineShipmentBilling({
    weightKg: Number(form.weightKg) || 0,
    pricePerKg: Number(form.pricePerKg) || 0,
    additionalExpenses: Number(form.additionalExpenses) || 0,
    discountAmount: Number(form.discountAmount) || 0,
    amountPaid: Number(form.amountPaid) || 0,
  });

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['shipments'] });
    qc.invalidateQueries({ queryKey: ['expenses'] });
    qc.invalidateQueries({ queryKey: ['dashboard-analytics'] });
    qc.invalidateQueries({ queryKey: ['manifests-preview'] });
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const created = await authFetch<{ shipment: ShipmentRecord }>('/api/shipments/registration', {
        method: 'POST',
        body: JSON.stringify({
          shipmentDate: form.shipmentDate,
          senderName: form.senderName,
          senderPhone: form.senderPhone,
          receiverName: form.receiverName,
          receiverPhone: form.receiverPhone,
          originCity: form.originCity,
          destinationCity: form.destinationCity,
          itemDescription: form.itemDescription,
          packagesCount: Number(form.packagesCount) || 1,
          weightKg: Number(form.weightKg) || 0,
          pricePerKg: Number(form.pricePerKg) || 0,
          additionalExpenses: Number(form.additionalExpenses) || 0,
          discountAmount: Number(form.discountAmount) || 0,
          amountPaid: Number(form.amountPaid) || 0,
          paymentMethod: form.paymentMethod,
          pricingRuleId: form.pricingRuleId ? Number(form.pricingRuleId) : undefined,
        }),
      });

      const dispExp = Number(form.dispatchExpenseAmount) || 0;
      if (dispExp > 0) {
        await authFetch('/api/expenses', {
          method: 'POST',
          body: JSON.stringify({
            shipmentId: created.shipment.id,
            category: 'Cargo Dispatch & Transport',
            description:
              form.dispatchExpenseNote.trim() ||
              `Dispatch expense for ${created.shipment.cargoNumber}`,
            amount: dispExp,
            paymentMethod: form.paymentMethod,
            expenseDate: form.shipmentDate,
            recordedByName: user.fullName || 'Khaliil',
            routeLabel: `${form.originCity} -> ${form.destinationCity}`,
          }),
        });
      }
      return created;
    },
    onSuccess: (res) => {
      onToast(`Registered shipment ${res.shipment.cargoNumber} with linked Invoice & Receipt`);
      setForm({
        ...form,
        senderName: '',
        senderPhone: '',
        receiverName: '',
        receiverPhone: '',
        itemDescription: '',
        packagesCount: '1',
        weightKg: '',
        amountPaid: '0',
        dispatchExpenseAmount: '0',
        dispatchExpenseNote: '',
      });
      invalidateAll();
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Registration failed', true),
  });

  const quickRowMutation = useMutation({
    mutationFn: (overridePayload?: Record<string, unknown>) =>
      authFetch<{ shipment: ShipmentRecord }>('/api/shipments/registration', {
        method: 'POST',
        body: JSON.stringify(
          overridePayload || {
            cargoNumber: newRow.cargoNumber.trim() || undefined,
            shipmentDate: newRow.shipmentDate || activeDate,
            senderName: newRow.senderName,
            senderPhone: newRow.senderPhone,
            receiverName: newRow.receiverName,
            receiverPhone: newRow.receiverPhone,
            originCity: newRow.originCity,
            destinationCity: newRow.destinationCity,
            itemDescription: newRow.itemDescription,
            packagesCount: Number(newRow.packagesCount) || 1,
            weightKg: Number(newRow.weightKg) || 0,
            pricePerKg: Number(newRow.pricePerKg) || 0,
            amountPaid: Number(newRow.amountPaid) || 0,
            balanceInput: newRow.balanceInput,
            dispatched: newRow.dispatched,
            goodsStatus: newRow.goodsStatus,
            customFields: newRow.customFields,
          }
        ),
      }),
    onSuccess: (res, overridePayload) => {
      onToast(`ALAAB DIRIS ${res.shipment.cargoNumber} saved (${res.shipment.shipmentDate})`);
      if (!overridePayload) {
        setNewRow((prev) => ({
          ...prev,
          cargoNumber: '',
          shipmentDate: activeDate,
          senderName: '',
          senderPhone: '',
          receiverName: '',
          receiverPhone: '',
          originCity: '',
          destinationCity: '',
          itemDescription: '',
          packagesCount: '1',
          weightKg: '',
          pricePerKg: '',
          amountPaid: '',
          balanceInput: '',
          dispatched: false,
          goodsStatus: 'Package in',
          customFields: {},
        }));
      }
      invalidateAll();
      if (overridePayload) {
        setTimeout(() => {
          cellRefs.current[`${res.shipment.id}:senderName`]?.focus();
        }, 120);
      }
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to create ALAAB DIRIS row', true),
  });

  const bulkDateMutation = useMutation({
    mutationFn: (payload: { fromDate: string; toDate: string }) =>
      authFetch<{ updatedCount: number; fromDate: string; toDate: string }>(
        '/api/shipments/bulk-date',
        {
          method: 'PATCH',
          body: JSON.stringify({
            sheetType: 'REGISTRATION',
            fromDate: payload.fromDate,
            toDate: payload.toDate,
          }),
        }
      ),
    onSuccess: (res) => {
      onToast(
        `Changed section date ${formatBannerDateDMY(res.fromDate)} → ${formatBannerDateDMY(
          res.toDate
        )} (${res.updatedCount} parcels)`
      );
      setEditingBannerDate(null);
      setBannerDateDraft('');
      invalidateAll();
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Date update failed', true),
  });

  const inlineMutation = useMutation({
    mutationFn: (payload: { id: number; body: Record<string, unknown>; silent?: boolean }) =>
      authFetch<{ shipment: ShipmentRecord }>(`/api/shipments/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload.body),
      }),
    onMutate: async (payload) => {
      await qc.cancelQueries({ queryKey: shipmentsQueryKey });
      const prev = qc.getQueryData<ShipmentsListResponse>(shipmentsQueryKey);
      if (prev && typeof payload.body.dispatched === 'boolean') {
        const checked = payload.body.dispatched;
        const nowIso = new Date().toISOString();
        qc.setQueryData<ShipmentsListResponse>(shipmentsQueryKey, {
          ...prev,
          items: prev.items.map((row) =>
            row.id === payload.id
              ? {
                  ...row,
                  dispatched: checked,
                  goodsStatus: checked ? 'OUT' : 'Package in',
                  dispatchedAt: checked ? nowIso : null,
                }
              : row
          ),
        });
      }
      return { prev };
    },
    onSuccess: (res, variables) => {
      if (!variables.silent) {
        onToast(
          `Updated ${res.shipment.cargoNumber} · ${res.shipment.goodsStatus}${
            res.shipment.dispatchedAt ? ` (${formatDispatchTimestamp(res.shipment.dispatchedAt)})` : ''
          }`
        );
      }
      invalidateAll();
    },
    onError: (e, _variables, context) => {
      if (context?.prev) {
        qc.setQueryData(shipmentsQueryKey, context.prev);
      }
      onToast(e instanceof Error ? e.message : 'Inline update failed', true);
    },
  });

  const payMutation = useMutation({
    mutationFn: (payload: { id: number; amount: number; method: string }) =>
      authFetch<{ receipt: { receiptNumber: string } }>(`/api/shipments/${payload.id}/payments`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      onToast(`Payment recorded · Official Receipt ${res.receipt.receiptNumber}`);
      setPayTarget(null);
      setPayAmount('');
      invalidateAll();
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Payment error', true),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/shipments/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('ALAAB DIRIS row archived');
      setDeleteTarget(null);
      invalidateAll();
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Delete failed', true),
  });

  const createColumnMutation = useMutation({
    mutationFn: () =>
      authFetch<{ column: SheetColumnRecord }>('/api/shipments/columns', {
        method: 'POST',
        body: JSON.stringify({
          sheetType: 'REGISTRATION',
          label: newColLabel.trim(),
          dataType: newColType,
        }),
      }),
    onSuccess: (res) => {
      onToast(`Column "${res.column.label}" added to ALAAB DIRIS`);
      setNewColLabel('');
      setShowAddColBar(false);
      qc.invalidateQueries({ queryKey: ['sheet-columns', 'REGISTRATION'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to add column', true),
  });

  const renameColumnMutation = useMutation({
    mutationFn: ({ id, label }: { id: number; label: string }) =>
      authFetch<{ column: SheetColumnRecord }>(`/api/shipments/columns/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ label }),
      }),
    onSuccess: (res) => {
      onToast(`Column renamed to "${res.column.label}"`);
      setRenamingCol(null);
      qc.invalidateQueries({ queryKey: ['sheet-columns', 'REGISTRATION'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to rename column', true),
  });

  const deleteColumnMutation = useMutation({
    mutationFn: (id: number) =>
      authFetch(`/api/shipments/columns/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('Column removed from ALAAB DIRIS');
      setDeleteColTarget(null);
      qc.invalidateQueries({ queryKey: ['sheet-columns', 'REGISTRATION'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to delete column', true),
  });

  const items = regQuery.data?.items || [];

  const groupedDateSections = useMemo(() => {
    const groups = new Map<string, ShipmentRecord[]>();
    for (const row of items) {
      const dateKey = (row.shipmentDate || '').trim() || 'UNSCHEDULED';
      const arr = groups.get(dateKey) || [];
      arr.push(row);
      groups.set(dateKey, arr);
    }
    return Array.from(groups.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, rows]) => ({ date, rows }));
  }, [items]);

  const orderedRows = useMemo(
    () => groupedDateSections.flatMap((g) => g.rows),
    [groupedDateSections]
  );

  const rowKeys = useMemo(() => {
    const existing = orderedRows.map((r) => String(r.id));
    return canCreate ? ['new', ...existing] : existing;
  }, [orderedRows, canCreate]);

  const registerCellRef =
    (rowKey: string, colKey: string) =>
    (el: HTMLInputElement | HTMLSelectElement | null) => {
      cellRefs.current[`${rowKey}:${colKey}`] = el;
    };

  const focusCell = (rowKey: string, colKey: string) => {
    const target = cellRefs.current[`${rowKey}:${colKey}`];
    if (target) {
      target.focus();
      if (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'date') {
        target.select?.();
      }
    }
  };

  const getServerValue = (row: ShipmentRecord, colKey: string): string => {
    if (colKey.startsWith('custom:')) {
      const customKey = colKey.slice('custom:'.length);
      return row.customFields?.[customKey] ?? '';
    }
    switch (colKey) {
      case 'shipmentDate':
        return row.shipmentDate || '';
      case 'senderName':
        return row.senderName || '';
      case 'senderPhone':
        return row.senderPhone || '';
      case 'receiverName':
        return row.receiverName || '';
      case 'receiverPhone':
        return row.receiverPhone || '';
      case 'originCity':
        return row.originCity || '';
      case 'destinationCity':
        return row.destinationCity || '';
      case 'itemDescription':
        return row.itemDescription || '';
      case 'packagesCount':
        return String(row.packagesCount ?? 1);
      case 'weightKg':
        return Number(row.totalWeight) > 0 ? String(Number(row.totalWeight)) : '';
      case 'ratePerUnit':
        return Number(row.ratePerUnit || 0) > 0 ? String(Number(row.ratePerUnit)) : '';
      case 'balanceInput':
        return row.isFree
          ? 'FREE'
          : row.balanceNote
          ? `${Number(row.balanceDue)} ${row.balanceNote}`
          : Number(row.balanceDue) > 0
          ? `$${Number(row.balanceDue)}`
          : Number(row.totalAmount) > 0
          ? 'PAID'
          : '';
      default:
        return '';
    }
  };

  const getDraftValue = (row: ShipmentRecord, colKey: string): string => {
    const key = `${row.id}:${colKey}`;
    if (Object.prototype.hasOwnProperty.call(cellDrafts, key)) {
      return cellDrafts[key];
    }
    return getServerValue(row, colKey);
  };

  const setDraftValue = (rowId: number, colKey: string, value: string) => {
    setCellDrafts((prev) => ({ ...prev, [`${rowId}:${colKey}`]: value }));
  };

  const clearDraftValue = (rowId: number, colKey: string) => {
    setCellDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, `${rowId}:${colKey}`)) return prev;
      const next = { ...prev };
      delete next[`${rowId}:${colKey}`];
      return next;
    });
  };

  const commitCellEdit = (row: ShipmentRecord, colKey: string) => {
    const draftKey = `${row.id}:${colKey}`;
    if (!Object.prototype.hasOwnProperty.call(cellDrafts, draftKey)) return;
    const raw = cellDrafts[draftKey];
    const current = getServerValue(row, colKey);
    clearDraftValue(row.id, colKey);

    if (raw === current) return;

    if (colKey.startsWith('custom:')) {
      const customKey = colKey.slice('custom:'.length);
      inlineMutation.mutate({
        id: row.id,
        body: { customFields: { ...(row.customFields || {}), [customKey]: raw } },
        silent: true,
      });
      return;
    }

    if (colKey === 'balanceInput') {
      inlineMutation.mutate({
        id: row.id,
        body: { balanceInput: raw.trim() === 'PAID' ? '0' : raw },
        silent: true,
      });
      return;
    }

    if (colKey === 'weightKg') {
      inlineMutation.mutate({
        id: row.id,
        body: { weightKg: Math.max(0, Number(raw) || 0) },
      });
      return;
    }
    if (colKey === 'ratePerUnit') {
      inlineMutation.mutate({
        id: row.id,
        body: { ratePerUnit: Math.max(0, Number(raw) || 0) },
      });
      return;
    }
    if (colKey === 'packagesCount') {
      inlineMutation.mutate({
        id: row.id,
        body: { packagesCount: Math.max(1, parseInt(raw, 10) || 1) },
        silent: true,
      });
      return;
    }

    inlineMutation.mutate({
      id: row.id,
      body: { [colKey]: raw },
      silent: true,
    });
  };

  const handleExistingCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    row: ShipmentRecord,
    colKey: string
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitCellEdit(row, colKey);
      const nextKey = getNextExcelRowKey({
        rowKeys,
        currentRowKey: String(row.id),
        direction: e.shiftKey ? 'up' : 'down',
      });
      if (nextKey) {
        setTimeout(() => focusCell(nextKey, colKey), 15);
      }
    } else if (e.key === 'ArrowDown' && e.currentTarget.type !== 'date') {
      e.preventDefault();
      commitCellEdit(row, colKey);
      const nextKey = getNextExcelRowKey({
        rowKeys,
        currentRowKey: String(row.id),
        direction: 'down',
      });
      if (nextKey) setTimeout(() => focusCell(nextKey, colKey), 15);
    } else if (e.key === 'ArrowUp' && e.currentTarget.type !== 'date') {
      e.preventDefault();
      commitCellEdit(row, colKey);
      const prevKey = getNextExcelRowKey({
        rowKeys,
        currentRowKey: String(row.id),
        direction: 'up',
      });
      if (prevKey) setTimeout(() => focusCell(prevKey, colKey), 15);
    } else if (e.key === 'Escape') {
      clearDraftValue(row.id, colKey);
      e.currentTarget.blur();
    }
  };

  const hasNewRowInput = Boolean(
    newRow.cargoNumber.trim() ||
      newRow.senderName.trim() ||
      newRow.receiverName.trim() ||
      newRow.receiverPhone.trim() ||
      newRow.originCity.trim() ||
      newRow.destinationCity.trim() ||
      newRow.itemDescription.trim() ||
      newRow.weightKg.trim() ||
      newRow.balanceInput.trim() ||
      Object.values(newRow.customFields).some((v) => v.trim() !== '')
  );

  const handleAddBlankRowWithDate = (dateStr: string) => {
    if (!canCreate || quickRowMutation.isPending) return;
    const resolvedDate = dateStr && dateStr !== 'UNSCHEDULED' ? dateStr : activeDate || todayIso;
    setActiveDate(resolvedDate);
    setNewRow((prev) => ({ ...prev, shipmentDate: resolvedDate }));
    quickRowMutation.mutate({
      shipmentDate: resolvedDate,
      senderName: '',
      senderPhone: '',
      receiverName: '',
      receiverPhone: '',
      originCity: '',
      destinationCity: '',
      itemDescription: '',
      packagesCount: 1,
      weightKg: 0,
      pricePerKg: 0,
      amountPaid: 0,
      balanceInput: '',
      dispatched: false,
      goodsStatus: 'Package in',
      cargoCondition: '',
    });
  };

  const handleNewRowKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, colKey: string) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (hasNewRowInput) {
        quickRowMutation.mutate(undefined);
      } else {
        const nextKey = getNextExcelRowKey({
          rowKeys,
          currentRowKey: 'new',
          direction: e.shiftKey ? 'up' : 'down',
        });
        if (nextKey && nextKey !== 'new') focusCell(nextKey, colKey);
      }
    } else if (e.key === 'ArrowDown' && e.currentTarget.type !== 'date') {
      e.preventDefault();
      const nextKey = getNextExcelRowKey({
        rowKeys,
        currentRowKey: 'new',
        direction: 'down',
      });
      if (nextKey && nextKey !== 'new') focusCell(nextKey, colKey);
    }
  };

  const totalColSpan = 20 + customColumns.length + (canDelete ? 1 : 0);

  return (
    <div className="space-y-4">
      {/* Corporate Banner with Official GALEYR Logo */}
      <div className="bg-[#0F294A] text-white rounded-xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/galeyr-logo.png"
              alt="GALEYR Official Logo"
              className="w-11 h-11 rounded-xl bg-white p-0.5 object-contain shrink-0"
            />
            <div>
              <h1 className="text-sm sm:text-base font-extrabold tracking-wide uppercase">
                ALAAB DIRIS — GALEYR GOODS SHIPMENT REGISTRATION
              </h1>
              <p className="text-[11px] text-amber-300 italic mt-0.5">
                Outgoing Daily Cargo Register · Excel Inline Grid · Press Enter to Jump Rows · Feeds Daily Manifest Only
              </p>
            </div>
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate(`/manifest?date=${encodeURIComponent(activeDate)}`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold shadow-xs"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Prepare Daily Manifest</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/invoice?mode=quotation')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Create Quotation</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Sheet</span>
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={() => setShowForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0F294A] text-xs font-extrabold"
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>{showForm ? 'Hide Intake Form' : 'Full Intake & Price Engine'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Full Intake & Live Billing Form */}
      {showForm && canCreate && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 shadow-xs"
        >
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-[#0F294A] dark:text-amber-300">
              <Calculator className="w-4 h-4" />
              <span>Cargo Price List Engine:</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <select
                aria-label="Apply Cargo Price List Tariff"
                value={form.pricingRuleId}
                onChange={(e) => applyPricingRule(e.target.value)}
                className="flex-1 min-w-[240px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="">Manual Rate / Custom Entry</option>
                {pricingRules.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.destination} · {r.itemCategory} (${Number(r.unitRate).toFixed(2)} {r.pricingUnit}, Min ${Number(r.minCharge).toFixed(2)})
                  </option>
                ))}
              </select>
              {enginePreview && (
                <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                  Engine Est: ${enginePreview.totalAmount.toFixed(2)}
                  {enginePreview.minChargeApplied ? ' (Min Floor)' : ''}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Date of Registration
              </label>
              <input
                type="date"
                required
                value={form.shipmentDate}
                onChange={(e) => setForm({ ...form, shipmentDate: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Sender Name *
              </label>
              <input
                required
                value={form.senderName}
                onChange={(e) => setForm({ ...form, senderName: e.target.value })}
                placeholder="Abdirahman Duale"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Sender Phone Number
              </label>
              <input
                value={form.senderPhone}
                onChange={(e) => setForm({ ...form, senderPhone: e.target.value })}
                placeholder="+252 63 ..."
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Origin / Departure *
              </label>
              <input
                required
                list="reg-cities"
                value={form.originCity}
                onChange={(e) => setForm({ ...form, originCity: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 uppercase"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Receiver Name *
              </label>
              <input
                required
                value={form.receiverName}
                onChange={(e) => setForm({ ...form, receiverName: e.target.value })}
                placeholder="Hodan Mohamud"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Receiver Phone Number *
              </label>
              <input
                required
                value={form.receiverPhone}
                onChange={(e) => setForm({ ...form, receiverPhone: e.target.value })}
                placeholder="+254 722 ..."
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Destination Location *
              </label>
              <input
                required
                list="reg-cities"
                value={form.destinationCity}
                onChange={(e) => setForm({ ...form, destinationCity: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 uppercase"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Goods Description *
              </label>
              <input
                required
                value={form.itemDescription}
                onChange={(e) => setForm({ ...form, itemDescription: e.target.value })}
                placeholder="Commercial Electronics & Laptops"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Number of Packages
              </label>
              <input
                type="number"
                min="1"
                required
                value={form.packagesCount}
                onChange={(e) => setForm({ ...form, packagesCount: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Weight (KG) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.weightKg}
                onChange={(e) => setForm({ ...form, weightKg: e.target.value })}
                placeholder="32.50"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Price per KG ($) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.pricePerKg}
                onChange={(e) => setForm({ ...form, pricePerKg: e.target.value })}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Amount Paid ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.amountPaid}
                  onChange={(e) => setForm({ ...form, amountPaid: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Method
                </label>
                <select
                  value={form.paymentMethod}
                  onChange={(e) =>
                    setForm({ ...form, paymentMethod: e.target.value as typeof form.paymentMethod })
                  }
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="CASH">CASH</option>
                  <option value="ZAAD">ZAAD</option>
                  <option value="EDAHAB">eDahab</option>
                  <option value="BANK_TRANSFER">Bank</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="CARD">Card</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Handling / Extra ($)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.additionalExpenses}
                onChange={(e) => setForm({ ...form, additionalExpenses: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Discount ($)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.discountAmount}
                onChange={(e) => setForm({ ...form, discountAmount: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Linked Dispatch Expense ($)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.dispatchExpenseAmount}
                onChange={(e) => setForm({ ...form, dispatchExpenseAmount: e.target.value })}
                placeholder="0.00"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Dispatch Expense Note
              </label>
              <input
                value={form.dispatchExpenseNote}
                onChange={(e) => setForm({ ...form, dispatchExpenseNote: e.target.value })}
                placeholder="Airport / Porter fee"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                Total Cargo Charges:{' '}
                <strong className="font-mono text-sm text-[#0F294A] dark:text-white">
                  ${liveBilling.totalAmount.toFixed(2)}
                </strong>
              </span>
              <span>
                Balance:{' '}
                <strong className="font-mono text-sm text-rose-600">
                  ${liveBilling.balanceDue.toFixed(2)}
                </strong>
              </span>
              <span
                className={`px-2 py-0.5 rounded font-bold ${
                  liveBilling.paymentStatus === 'Paid'
                    ? 'bg-emerald-100 text-emerald-800'
                    : liveBilling.paymentStatus === 'Partial'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-rose-100 text-rose-800'
                }`}
              >
                {liveBilling.paymentStatus.toUpperCase()}
              </span>
            </div>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white font-bold"
            >
              {createMutation.isPending
                ? 'Registering Shipment...'
                : 'Register Shipment & Generate Invoice'}
            </button>
          </div>
        </form>
      )}

      {/* Excel Action Toolbar */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search GTC-2001, Sender, Receiver, Phone, or Route..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="text-slate-500 font-medium px-2">
            Records: <strong className="font-mono text-slate-900 dark:text-white">{regQuery.data?.total ?? 0}</strong>
          </div>

          {canCreate && (
            <div className="inline-flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700">
              <label
                htmlFor="alaab-diris-new-date"
                className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-300"
              >
                New Date:
              </label>
              <input
                id="alaab-diris-new-date"
                type="date"
                value={activeDate}
                onChange={(e) => {
                  const val = e.target.value || todayIso;
                  setActiveDate(val);
                  setNewRow((prev) => ({ ...prev, shipmentDate: val }));
                }}
                className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => handleAddBlankRowWithDate(activeDate)}
                disabled={quickRowMutation.isPending}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-bold"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                <span>+ New Date Row</span>
              </button>
            </div>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={() => {
                if (hasNewRowInput) {
                  quickRowMutation.mutate(undefined);
                } else {
                  handleAddBlankRowWithDate(activeDate);
                }
              }}
              disabled={quickRowMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white font-bold shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ New Row</span>
            </button>
          )}

          {canManageColumns && (
            <button
              type="button"
              onClick={() => setShowAddColBar((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-bold shadow-xs"
            >
              <Columns className="w-3.5 h-3.5" />
              <span>+ New Column</span>
            </button>
          )}
        </div>
      </div>

      {/* Add Custom Column Bar */}
      {showAddColBar && canManageColumns && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newColLabel.trim()) createColumnMutation.mutate();
          }}
          className="no-print bg-sky-50/80 dark:bg-slate-900 border border-sky-300 dark:border-sky-800 rounded-xl p-3 flex flex-wrap items-end gap-3 text-xs"
        >
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[10px] font-bold uppercase text-sky-900 dark:text-sky-300 mb-1">
              New ALAAB DIRIS Column Name (e.g. WAYBILL NO, DRIVER, BOX TYPE)
            </label>
            <input
              required
              autoFocus
              value={newColLabel}
              onChange={(e) => setNewColLabel(e.target.value)}
              placeholder="Enter column header name..."
              className="w-full px-3 py-1.5 rounded-lg border border-sky-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="w-40">
            <label className="block text-[10px] font-bold uppercase text-sky-900 dark:text-sky-300 mb-1">
              Column Type
            </label>
            <select
              value={newColType}
              onChange={(e) => setNewColType(e.target.value as 'TEXT' | 'NUMBER' | 'DATE')}
              className="w-full px-2.5 py-1.5 rounded-lg border border-sky-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="TEXT">Text</option>
              <option value="NUMBER">Number</option>
              <option value="DATE">Date</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={createColumnMutation.isPending}
            className="px-4 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-bold"
          >
            {createColumnMutation.isPending ? 'Adding...' : 'Add Column to Sheet'}
          </button>
          <button
            type="button"
            onClick={() => setShowAddColBar(false)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
          >
            Cancel
          </button>
        </form>
      )}

      <datalist id="reg-cities">
        {KNOWN_CITIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      {/* Excel-Grade Registration Ledger with Red Daily Date Banners */}
      <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto max-h-[68vh]">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-[#0F294A] text-white sticky top-0 z-10 whitespace-nowrap">
              <tr className="text-left uppercase tracking-wide">
                <th className="px-2.5 py-2.5 border-r border-white/15">SHIPMENT ID</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">DATE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">SENDER NAME</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">SENDER PHONE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">RECEIVER NAME</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">RECEIVER PHONE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">ORIGIN</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">DESTINATION</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">GOODS DESCRIPTION</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">PCS</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">WEIGHT (KG)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">RATE/KG ($)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">TOTAL ($)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">PAYMENT</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">PAID ($)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">BALANCE ($)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">DISPATCH CHECK</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">GOODS STATUS</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">TIME</th>
                {customColumns.map((col) => (
                  <th
                    key={col.id}
                    className="px-2.5 py-2.5 border-r border-white/15 bg-[#0B3B46]"
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <span>{col.label}</span>
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            aria-label={`Rename column ${col.label}`}
                            onClick={() => {
                              setRenamingCol(col);
                              setRenameColLabel(col.label);
                            }}
                            className="opacity-70 hover:opacity-100 p-0.5 rounded hover:bg-white/10"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete column ${col.label}`}
                            onClick={() => setDeleteColTarget(col)}
                            className="opacity-70 hover:opacity-100 p-0.5 rounded hover:bg-rose-500/40"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </th>
                ))}
                <th className="px-2.5 py-2.5 text-center">INVOICE / PAY</th>
                {canDelete && <th className="px-2 py-2.5 text-center">DEL</th>}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 whitespace-nowrap">
              {/* Inline Quick-Entry Row */}
              {canCreate && (
                <tr className="bg-emerald-50/70 dark:bg-emerald-950/20 border-b-2 border-emerald-300 dark:border-emerald-800">
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'cargoNumber')}
                      value={newRow.cargoNumber}
                      onChange={(e) => setNewRow({ ...newRow, cargoNumber: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'cargoNumber')}
                      placeholder="Auto (GTC-...)"
                      aria-label="New Registration Tracking ID"
                      className={`${EXCEL_CELL_CLASS} font-mono font-bold w-28`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'shipmentDate')}
                      type="date"
                      value={newRow.shipmentDate}
                      onChange={(e) => setNewRow({ ...newRow, shipmentDate: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'shipmentDate')}
                      aria-label="New Registration Date"
                      className={`${EXCEL_CELL_CLASS} font-mono w-32`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'senderName')}
                      value={newRow.senderName}
                      onChange={(e) => setNewRow({ ...newRow, senderName: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'senderName')}
                      placeholder="Sender Name..."
                      aria-label="New Registration Sender Name"
                      className={`${EXCEL_CELL_CLASS} w-32`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'senderPhone')}
                      value={newRow.senderPhone}
                      onChange={(e) => setNewRow({ ...newRow, senderPhone: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'senderPhone')}
                      placeholder="Sender Phone"
                      aria-label="New Registration Sender Phone"
                      className={`${EXCEL_CELL_CLASS} font-mono w-28`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'receiverName')}
                      value={newRow.receiverName}
                      onChange={(e) => setNewRow({ ...newRow, receiverName: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'receiverName')}
                      placeholder="Receiver Name..."
                      aria-label="New Registration Receiver Name"
                      className={`${EXCEL_CELL_CLASS} w-32`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'receiverPhone')}
                      value={newRow.receiverPhone}
                      onChange={(e) => setNewRow({ ...newRow, receiverPhone: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'receiverPhone')}
                      placeholder="615..."
                      aria-label="New Registration Receiver Phone"
                      className={`${EXCEL_CELL_CLASS} font-mono w-28`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'originCity')}
                      list="reg-cities"
                      value={newRow.originCity}
                      onChange={(e) => setNewRow({ ...newRow, originCity: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'originCity')}
                      placeholder="Origin..."
                      aria-label="New Registration Origin"
                      className={`${EXCEL_CELL_CLASS} uppercase w-24`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'destinationCity')}
                      list="reg-cities"
                      value={newRow.destinationCity}
                      onChange={(e) => setNewRow({ ...newRow, destinationCity: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'destinationCity')}
                      placeholder="Dest..."
                      aria-label="New Registration Destination"
                      className={`${EXCEL_CELL_CLASS} uppercase w-24`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'itemDescription')}
                      value={newRow.itemDescription}
                      onChange={(e) => setNewRow({ ...newRow, itemDescription: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'itemDescription')}
                      placeholder="BAC / BIR / Carton..."
                      aria-label="New Registration Goods Description"
                      className={`${EXCEL_CELL_CLASS} w-36`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'packagesCount')}
                      type="number"
                      min="1"
                      value={newRow.packagesCount}
                      onChange={(e) => setNewRow({ ...newRow, packagesCount: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'packagesCount')}
                      aria-label="New Registration Packages"
                      className={`${EXCEL_CELL_CLASS} text-center font-mono w-14`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'weightKg')}
                      type="number"
                      step="0.01"
                      min="0"
                      value={newRow.weightKg}
                      onChange={(e) => setNewRow({ ...newRow, weightKg: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'weightKg')}
                      placeholder="0.0"
                      aria-label="New Registration Weight"
                      className={`${EXCEL_CELL_CLASS} text-right font-mono w-20`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'pricePerKg')}
                      type="number"
                      step="0.01"
                      min="0"
                      value={newRow.pricePerKg}
                      onChange={(e) => setNewRow({ ...newRow, pricePerKg: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'pricePerKg')}
                      placeholder="0.00"
                      aria-label="New Registration Rate Per KG"
                      className={`${EXCEL_CELL_CLASS} text-right font-mono w-20`}
                    />
                  </td>
                  <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-right font-mono font-bold text-slate-700 dark:text-slate-200">
                    $
                    {(
                      (Number(newRow.weightKg) || 0) * (Number(newRow.pricePerKg) || 0)
                    ).toFixed(2)}
                  </td>
                  <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-center text-[10px] font-bold text-emerald-700">
                    NEW ROW
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'amountPaid')}
                      type="number"
                      step="0.01"
                      min="0"
                      value={newRow.amountPaid}
                      onChange={(e) => setNewRow({ ...newRow, amountPaid: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'amountPaid')}
                      placeholder="0.00"
                      aria-label="New Registration Paid"
                      className={`${EXCEL_CELL_CLASS} text-right font-mono w-20`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'balanceInput')}
                      value={newRow.balanceInput}
                      onChange={(e) => setNewRow({ ...newRow, balanceInput: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'balanceInput')}
                      placeholder={
                        Number(newRow.weightKg) > 0 && Number(newRow.pricePerKg) > 0
                          ? `$${Math.max(
                              0,
                              (Number(newRow.weightKg) || 0) * (Number(newRow.pricePerKg) || 0) -
                                (Number(newRow.amountPaid) || 0)
                            ).toFixed(2)}`
                          : '$ / FREE'
                      }
                      aria-label="New Registration Balance Due"
                      className={`${EXCEL_CELL_CLASS} text-right font-mono font-bold w-24`}
                    />
                  </td>
                  <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                    <input
                      type="checkbox"
                      aria-label="New Registration Dispatch Check"
                      checked={newRow.dispatched}
                      onChange={(e) =>
                        setNewRow({
                          ...newRow,
                          dispatched: e.target.checked,
                          goodsStatus: e.target.checked ? 'OUT' : 'Package in',
                        })
                      }
                      className="w-4 h-4 accent-[#0B6E5B] cursor-pointer"
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                    <select
                      aria-label="New Registration Goods Status"
                      value={newRow.goodsStatus}
                      onChange={(e) =>
                        setNewRow({
                          ...newRow,
                          goodsStatus: e.target.value,
                          dispatched: e.target.value === 'OUT' || e.target.value === 'Delivered',
                        })
                      }
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] font-bold"
                    >
                      {EXTENDED_GOODS_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-[10px] text-emerald-700 font-semibold">
                    {newRow.dispatched ? 'Auto on save' : '—'}
                  </td>
                  {customColumns.map((col) => {
                    const colKey = `custom:${col.columnKey}`;
                    return (
                      <td
                        key={col.id}
                        className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800"
                      >
                        <input
                          ref={registerCellRef('new', colKey)}
                          type={
                            col.dataType === 'NUMBER'
                              ? 'number'
                              : col.dataType === 'DATE'
                              ? 'date'
                              : 'text'
                          }
                          value={newRow.customFields[col.columnKey] || ''}
                          onChange={(e) =>
                            setNewRow({
                              ...newRow,
                              customFields: {
                                ...newRow.customFields,
                                [col.columnKey]: e.target.value,
                              },
                            })
                          }
                          onKeyDown={(e) => handleNewRowKeyDown(e, colKey)}
                          placeholder={col.label}
                          className={`${EXCEL_CELL_CLASS} w-28`}
                        />
                      </td>
                    );
                  })}
                  <td className="px-2 py-1 text-center">
                    <button
                      type="button"
                      disabled={quickRowMutation.isPending}
                      onClick={() => quickRowMutation.mutate(undefined)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0F294A] hover:bg-[#173b69] text-white font-bold text-[10px]"
                    >
                      <Check className="w-3 h-3" />
                      <span>{quickRowMutation.isPending ? 'Saving...' : 'Save Row'}</span>
                    </button>
                  </td>
                  {canDelete && <td className="px-2 py-1 text-center text-[10px] text-slate-400">↵</td>}
                </tr>
              )}

              {regQuery.isLoading ? (
                <tr>
                  <td colSpan={totalColSpan} className="px-4 py-10 text-center text-slate-500">
                    Loading Goods Shipment Registration records...
                  </td>
                </tr>
              ) : groupedDateSections.length === 0 ? (
                <tr>
                  <td colSpan={totalColSpan} className="px-4 py-10 text-center text-slate-500">
                    No registered ALAAB DIRIS shipments found.
                  </td>
                </tr>
              ) : (
                groupedDateSections.map((group) => (
                  <React.Fragment key={group.date}>
                    {/* Red Daily Date Banner (Click Date to Edit Section Date) */}
                    <tr className="bg-[#FF0000] text-white whitespace-nowrap">
                      <td colSpan={totalColSpan} className="px-3 py-1.5 border-y border-red-800">
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3">
                            {canEdit &&
                            group.date !== 'UNSCHEDULED' &&
                            editingBannerDate === group.date ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (bannerDateDraft && bannerDateDraft !== group.date) {
                                    bulkDateMutation.mutate({
                                      fromDate: group.date,
                                      toDate: bannerDateDraft,
                                    });
                                  } else {
                                    setEditingBannerDate(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5"
                              >
                                <input
                                  type="date"
                                  autoFocus
                                  aria-label={`Edit section date ${formatBannerDateDMY(group.date)}`}
                                  value={bannerDateDraft}
                                  onChange={(e) => setBannerDateDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') setEditingBannerDate(null);
                                  }}
                                  className="px-2 py-0.5 rounded bg-white text-slate-900 font-mono text-xs font-bold border border-white focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={bulkDateMutation.isPending}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white text-[#CC0000] hover:bg-red-50 text-[10px] font-extrabold"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>{bulkDateMutation.isPending ? 'Saving...' : 'Save Date'}</span>
                                </button>
                                <button
                                  type="button"
                                  aria-label="Cancel banner date edit"
                                  onClick={() => setEditingBannerDate(null)}
                                  className="p-0.5 rounded bg-black/20 hover:bg-black/30 text-white"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </form>
                            ) : canEdit && group.date !== 'UNSCHEDULED' ? (
                              <button
                                type="button"
                                title="Click to edit date for this entire section"
                                onClick={() => {
                                  setEditingBannerDate(group.date);
                                  setBannerDateDraft(group.date);
                                }}
                                className="inline-flex items-center gap-1.5 px-1.5 py-0.5 -ml-1.5 rounded hover:bg-black/15 transition-colors group"
                              >
                                <span className="text-sm font-black tracking-wider font-mono">
                                  {formatBannerDateDMY(group.date)}
                                </span>
                                <Edit3 className="w-3.5 h-3.5 opacity-75 group-hover:opacity-100" />
                              </button>
                            ) : (
                              <span className="text-sm font-black tracking-wider font-mono">
                                {formatBannerDateDMY(group.date)}
                              </span>
                            )}
                            <span className="text-[10px] font-bold bg-black/20 px-2 py-0.5 rounded">
                              {group.rows.length} {group.rows.length === 1 ? 'parcel' : 'parcels'}
                            </span>
                          </div>
                          {canCreate && (
                            <button
                              type="button"
                              onClick={() => handleAddBlankRowWithDate(group.date)}
                              disabled={quickRowMutation.isPending}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-white text-[#CC0000] hover:bg-red-50 text-[10px] font-extrabold shadow-xs"
                            >
                              <Plus className="w-3 h-3" />
                              <span>+ Add Empty Row to {formatBannerDateDMY(group.date)}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {/* Red Section Column Strip */}
                    <tr className="bg-[#E60000] text-white text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap">
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">ID</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">DATE</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">SENDER NAME</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">SENDER TEL</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">RECEIVER NAME</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">RECEIVER TEL</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">ORIGIN</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">DESTINATION</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">TYPE / DESC</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-center">PCS</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-right">WEIGHT</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-right">RATE</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-right">TOTAL</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-center">STATUS</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-right">PAID</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-right">BALANCE</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-center">DISPATCH</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-center">GOODS STATUS</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">TIME</th>
                      {customColumns.map((col) => (
                        <th key={col.id} className="px-2.5 py-1 border-r border-red-700 text-left">
                          {col.label}
                        </th>
                      ))}
                      <th className="px-2.5 py-1 text-center">ACTIONS</th>
                      {canDelete && <th className="px-2 py-1 text-center">DEL</th>}
                    </tr>

                    {group.rows.map((row) => {
                      const balance = Number(row.balanceDue);
                      const statusUpper = String(row.paymentStatus).toUpperCase();
                      const rowKey = String(row.id);

                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 whitespace-nowrap"
                        >
                          <td className="px-2.5 py-1 border-r border-slate-200 dark:border-slate-800 font-mono font-bold text-[#0F294A] dark:text-amber-400">
                            {row.cargoNumber}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 font-mono">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'shipmentDate')}
                                type="date"
                                value={getDraftValue(row, 'shipmentDate')}
                                onChange={(e) => setDraftValue(row.id, 'shipmentDate', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'shipmentDate')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'shipmentDate')}
                                className={`${EXCEL_CELL_CLASS} font-mono w-32`}
                              />
                            ) : (
                              row.shipmentDate
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 font-medium">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'senderName')}
                                value={getDraftValue(row, 'senderName')}
                                onChange={(e) => setDraftValue(row.id, 'senderName', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'senderName')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'senderName')}
                                className={`${EXCEL_CELL_CLASS} w-32`}
                              />
                            ) : (
                              row.senderName
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 font-mono">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'senderPhone')}
                                value={getDraftValue(row, 'senderPhone')}
                                onChange={(e) => setDraftValue(row.id, 'senderPhone', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'senderPhone')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'senderPhone')}
                                className={`${EXCEL_CELL_CLASS} font-mono w-28`}
                              />
                            ) : (
                              row.senderPhone || '-'
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 font-medium">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'receiverName')}
                                value={getDraftValue(row, 'receiverName')}
                                onChange={(e) => setDraftValue(row.id, 'receiverName', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'receiverName')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'receiverName')}
                                className={`${EXCEL_CELL_CLASS} w-32`}
                              />
                            ) : (
                              row.receiverName
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 font-mono">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'receiverPhone')}
                                value={getDraftValue(row, 'receiverPhone')}
                                onChange={(e) => setDraftValue(row.id, 'receiverPhone', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'receiverPhone')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'receiverPhone')}
                                className={`${EXCEL_CELL_CLASS} font-mono w-28`}
                              />
                            ) : (
                              row.receiverPhone
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'originCity')}
                                list="reg-cities"
                                value={getDraftValue(row, 'originCity')}
                                onChange={(e) => setDraftValue(row.id, 'originCity', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'originCity')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'originCity')}
                                className={`${EXCEL_CELL_CLASS} uppercase w-24`}
                              />
                            ) : (
                              row.originCity
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'destinationCity')}
                                list="reg-cities"
                                value={getDraftValue(row, 'destinationCity')}
                                onChange={(e) => setDraftValue(row.id, 'destinationCity', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'destinationCity')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'destinationCity')}
                                className={`${EXCEL_CELL_CLASS} uppercase w-24`}
                              />
                            ) : (
                              row.destinationCity
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'itemDescription')}
                                value={getDraftValue(row, 'itemDescription')}
                                onChange={(e) => setDraftValue(row.id, 'itemDescription', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'itemDescription')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'itemDescription')}
                                className={`${EXCEL_CELL_CLASS} w-36`}
                              />
                            ) : (
                              row.itemDescription
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-center font-mono">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'packagesCount')}
                                type="number"
                                min="1"
                                value={getDraftValue(row, 'packagesCount')}
                                onChange={(e) => setDraftValue(row.id, 'packagesCount', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'packagesCount')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'packagesCount')}
                                className={`${EXCEL_CELL_CLASS} text-center font-mono w-14`}
                              />
                            ) : (
                              row.packagesCount
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-right font-mono">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'weightKg')}
                                type="number"
                                step="0.01"
                                min="0"
                                value={getDraftValue(row, 'weightKg')}
                                onChange={(e) => setDraftValue(row.id, 'weightKg', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'weightKg')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'weightKg')}
                                className={`${EXCEL_CELL_CLASS} text-right font-mono w-20`}
                              />
                            ) : (
                              Number(row.totalWeight).toFixed(2)
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-right font-mono">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'ratePerUnit')}
                                type="number"
                                step="0.01"
                                min="0"
                                value={getDraftValue(row, 'ratePerUnit')}
                                onChange={(e) => setDraftValue(row.id, 'ratePerUnit', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'ratePerUnit')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'ratePerUnit')}
                                className={`${EXCEL_CELL_CLASS} text-right font-mono w-20`}
                              />
                            ) : (
                              `$${Number(row.ratePerUnit).toFixed(2)}`
                            )}
                          </td>
                          <td className="px-2.5 py-1 border-r border-slate-200 dark:border-slate-800 text-right font-mono font-bold">
                            ${Number(row.totalAmount).toFixed(2)}
                          </td>
                          <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded font-bold ${
                                statusUpper === 'PAID' || statusUpper === 'FREE'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : statusUpper === 'PARTIAL'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                              }`}
                            >
                              {statusUpper}
                            </span>
                          </td>
                          <td className="px-2.5 py-1 border-r border-slate-200 dark:border-slate-800 text-right font-mono">
                            ${Number(row.amountPaid).toFixed(2)}
                          </td>
                          <td
                            className={`px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-right ${
                              balance > 0 && !row.isFree ? 'bg-[#FF0000] text-white' : ''
                            }`}
                          >
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'balanceInput')}
                                aria-label={`Balance for ${row.cargoNumber}`}
                                placeholder="$ / FREE"
                                value={getDraftValue(row, 'balanceInput')}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => setDraftValue(row.id, 'balanceInput', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'balanceInput')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'balanceInput')}
                                className={`px-2 py-0.5 rounded font-bold font-mono text-[11px] w-24 text-right border border-transparent focus:bg-white focus:text-slate-900 focus:border-blue-600 focus:outline-none ${
                                  row.isFree || (Number(row.totalAmount) > 0 && balance <= 0)
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : balance > 0
                                    ? 'bg-[#FF0000] text-white placeholder-white/70'
                                    : 'bg-transparent text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                }`}
                              />
                            ) : (
                              <span
                                className={`font-mono font-bold ${
                                  balance > 0 && !row.isFree
                                    ? 'text-white'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {row.isFree ? 'FREE' : `$${balance.toFixed(2)}`}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                            <input
                              type="checkbox"
                              aria-label={`Dispatch Check for ${row.cargoNumber}`}
                              disabled={!canStatus && !canEdit}
                              checked={row.dispatched}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                inlineMutation.mutate({
                                  id: row.id,
                                  body: {
                                    dispatched: checked,
                                    goodsStatus: checked ? 'OUT' : 'Package in',
                                  },
                                });
                              }}
                              className="w-4 h-4 accent-[#0B6E5B] cursor-pointer"
                            />
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                            {canStatus || canEdit ? (
                              <select
                                aria-label={`Goods Status for ${row.cargoNumber}`}
                                value={row.goodsStatus}
                                onChange={(e) =>
                                  inlineMutation.mutate({
                                    id: row.id,
                                    body: { goodsStatus: e.target.value },
                                  })
                                }
                                className={`px-2 py-0.5 rounded text-[11px] font-bold border border-transparent focus:outline-none ${
                                  row.goodsStatus === 'OUT' || row.goodsStatus === 'Delivered'
                                    ? 'bg-[#00B050] text-white'
                                    : 'bg-[#FFC000] text-slate-900'
                                }`}
                              >
                                {EXTENDED_GOODS_STATUSES.map((st) => (
                                  <option key={st} value={st} className="bg-white text-slate-900">
                                    {st}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="font-bold">{row.goodsStatus}</span>
                            )}
                          </td>
                          <td className="px-2.5 py-1 border-r border-slate-200 dark:border-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                            {formatDispatchTimestamp(row.dispatchedAt)}
                          </td>
                          {customColumns.map((col) => {
                            const colKey = `custom:${col.columnKey}`;
                            return (
                              <td
                                key={col.id}
                                className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800"
                              >
                                {canEdit ? (
                                  <input
                                    ref={registerCellRef(rowKey, colKey)}
                                    type={
                                      col.dataType === 'NUMBER'
                                        ? 'number'
                                        : col.dataType === 'DATE'
                                        ? 'date'
                                        : 'text'
                                    }
                                    value={getDraftValue(row, colKey)}
                                    onChange={(e) => setDraftValue(row.id, colKey, e.target.value)}
                                    onBlur={() => commitCellEdit(row, colKey)}
                                    onKeyDown={(e) => handleExistingCellKeyDown(e, row, colKey)}
                                    className={`${EXCEL_CELL_CLASS} w-28`}
                                  />
                                ) : (
                                  <span>{row.customFields?.[col.columnKey] || '-'}</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-2 py-1 text-center">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenInvoice(row.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0B6E5B] hover:bg-[#09594a] text-white font-bold text-[10px]"
                              >
                                <Printer className="w-3 h-3" />
                                <span>INVOICE</span>
                              </button>
                              {balance > 0 && canPay && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPayTarget(row);
                                    setPayAmount(String(balance));
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-[#0F294A] font-bold text-[10px]"
                                >
                                  <CreditCard className="w-3 h-3" />
                                  <span>PAY</span>
                                </button>
                              )}
                            </div>
                          </td>
                          {canDelete && (
                            <td className="px-2 py-1 text-center">
                              <button
                                type="button"
                                aria-label={`Archive ${row.cargoNumber}`}
                                onClick={() => setDeleteTarget(row)}
                                className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-950 text-rose-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Collect Payment Modal */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              payMutation.mutate({
                id: payTarget.id,
                amount: Number(payAmount),
                method: payMethod,
              });
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Record Payment · {payTarget.cargoNumber}</h2>
              <button type="button" onClick={() => setPayTarget(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Amount ($)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="CASH">CASH</option>
                  <option value="ZAAD">ZAAD</option>
                  <option value="EDAHAB">eDahab</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="CARD">Card</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={payMutation.isPending}
                className="px-4 py-2 rounded-lg bg-[#0B6E5B] text-white text-xs font-bold"
              >
                {payMutation.isPending ? 'Saving...' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Custom Column Dialog */}
      {renamingCol && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (renameColLabel.trim()) {
                renameColumnMutation.mutate({ id: renamingCol.id, label: renameColLabel.trim() });
              }
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-sm w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Rename Sheet Column</h2>
              <button type="button" onClick={() => setRenamingCol(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <input
              required
              autoFocus
              value={renameColLabel}
              onChange={(e) => setRenameColLabel(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenamingCol(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renameColumnMutation.isPending}
                className="px-4 py-1.5 rounded-lg bg-[#0F294A] text-white text-xs font-bold"
              >
                {renameColumnMutation.isPending ? 'Saving...' : 'Rename'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Archive shipment ${deleteTarget?.cargoNumber || ''}?`}
        message="This archives the ALAAB DIRIS shipment from active registers and daily manifests while retaining audit history."
        confirmLabel="Archive Row"
        destructive
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />

      <ConfirmDialog
        open={Boolean(deleteColTarget)}
        title={`Remove column "${deleteColTarget?.label || ''}"?`}
        message="This hides the custom column from the ALAAB DIRIS sheet header."
        confirmLabel="Remove Column"
        destructive
        busy={deleteColumnMutation.isPending}
        onCancel={() => setDeleteColTarget(null)}
        onConfirm={() => deleteColTarget && deleteColumnMutation.mutate(deleteColTarget.id)}
      />
    </div>
  );
};
