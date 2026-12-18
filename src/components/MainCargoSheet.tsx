import React, { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarPlus,
  Check,
  Columns,
  CreditCard,
  Download,
  Edit3,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile } from '../types/phase1.ts';
import {
  CALL_STATUS_STYLES,
  CARGO_CONDITION_STYLES,
  KNOWN_CITIES,
  KNOWN_PARTNERS,
  type SheetColumnRecord,
  type ShipmentRecord,
  type ShipmentsListResponse,
} from '../types/cargo.ts';
import {
  CALL_STATUS_OPTIONS,
  CARGO_CONDITION_OPTIONS,
  EXTENDED_GOODS_STATUSES,
  formatBannerDateDMY,
  formatDispatchTimestamp,
  getNextExcelRowKey,
} from '../utils/erpLogic.ts';
import { formatMoneyDisplay } from '../utils/cargoSheetParser.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface MainCargoSheetProps {
  user: AuthUserProfile;
  onOpenInvoice: (shipmentId: number) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

const EXCEL_CELL_CLASS =
  'w-full px-1.5 py-1 bg-transparent border border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:bg-white dark:focus:bg-slate-950 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 focus:outline-none rounded text-[11px] transition-colors';

export const MainCargoSheet: React.FC<MainCargoSheetProps> = ({
  user,
  onOpenInvoice,
  onToast,
}) => {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cellRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [search, setSearch] = useState('');
  const [goodsFilter, setGoodsFilter] = useState('ALL');
  const [callFilter, setCallFilter] = useState('ALL');
  const [conditionFilter, setConditionFilter] = useState('ALL');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [page, setPage] = useState(1);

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

  const [payModalShipment, setPayModalShipment] = useState<ShipmentRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<
    'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD'
  >('ZAAD');
  const [payRef, setPayRef] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ShipmentRecord | null>(null);

  const [newRow, setNewRow] = useState({
    cargoNumber: '',
    shipmentDate: todayIso,
    senderName: '',
    originCity: '',
    receiverName: '',
    receiverPhone: '',
    itemDescription: '',
    weightKg: '',
    balanceInput: '',
    dispatched: false,
    goodsStatus: 'Package in',
    destinationCity: '',
    callStatus: '',
    cargoCondition: '',
    receivedByName: '',
    releasedByName: '',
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
  const canManageColumns = canEdit || canCreate;

  const queryParams = new URLSearchParams({
    sheetType: 'MAIN_CARGO',
    page: String(page),
    pageSize: '100',
  });
  if (search.trim()) queryParams.set('search', search.trim());
  if (goodsFilter !== 'ALL') queryParams.set('goodsStatus', goodsFilter);
  if (callFilter !== 'ALL') queryParams.set('callStatus', callFilter);
  if (conditionFilter !== 'ALL') queryParams.set('cargoCondition', conditionFilter);
  if (cityFilter !== 'ALL') queryParams.set('destinationCity', cityFilter);

  const shipmentsQueryKey = [
    'shipments',
    'MAIN_CARGO',
    page,
    search,
    goodsFilter,
    callFilter,
    conditionFilter,
    cityFilter,
  ] as const;

  const cargoQuery = useQuery({
    queryKey: shipmentsQueryKey,
    queryFn: () => authFetch<ShipmentsListResponse>(`/api/shipments?${queryParams.toString()}`),
  });

  const columnsQuery = useQuery({
    queryKey: ['sheet-columns', 'MAIN_CARGO'],
    queryFn: () =>
      authFetch<{ items: SheetColumnRecord[] }>('/api/shipments/columns?sheetType=MAIN_CARGO'),
  });

  const customColumns = columnsQuery.data?.items || [];

  const invalidateCargo = () => {
    qc.invalidateQueries({ queryKey: ['shipments'] });
    qc.invalidateQueries({ queryKey: ['dashboard-analytics'] });
  };

  const createMutation = useMutation({
    mutationFn: (overridePayload?: Record<string, unknown>) =>
      authFetch<{ shipment: ShipmentRecord }>('/api/shipments/main-cargo', {
        method: 'POST',
        body: JSON.stringify(
          overridePayload || {
            cargoNumber: newRow.cargoNumber.trim() || undefined,
            shipmentDate: newRow.shipmentDate || activeDate,
            senderName: newRow.senderName,
            originCity: newRow.originCity,
            receiverName: newRow.receiverName,
            receiverPhone: newRow.receiverPhone,
            itemDescription: newRow.itemDescription,
            weightKg: Number(newRow.weightKg) || 0,
            balanceInput: newRow.balanceInput,
            dispatched: newRow.dispatched,
            goodsStatus: newRow.goodsStatus,
            destinationCity: newRow.destinationCity,
            callStatus: newRow.callStatus,
            cargoCondition: newRow.cargoCondition,
            receivedByName: newRow.receivedByName,
            releasedByName: newRow.releasedByName,
            customFields: newRow.customFields,
          }
        ),
      }),
    onSuccess: (res, overridePayload) => {
      onToast(`Cargo ${res.shipment.cargoNumber} saved (${res.shipment.shipmentDate})`);
      if (!overridePayload) {
        setNewRow((prev) => ({
          ...prev,
          cargoNumber: '',
          shipmentDate: activeDate,
          senderName: '',
          originCity: '',
          receiverName: '',
          receiverPhone: '',
          itemDescription: '',
          weightKg: '',
          balanceInput: '',
          dispatched: false,
          goodsStatus: 'Package in',
          destinationCity: '',
          callStatus: '',
          cargoCondition: '',
          receivedByName: '',
          releasedByName: '',
          customFields: {},
        }));
      }
      invalidateCargo();
      if (overridePayload) {
        setTimeout(() => {
          const el = cellRefs.current[`${res.shipment.id}:senderName`];
          el?.focus();
        }, 120);
      }
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to create cargo row', true),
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
      invalidateCargo();
    },
    onError: (e, _vars, ctx) => {
      if (ctx?.prev) {
        qc.setQueryData(shipmentsQueryKey, ctx.prev);
      }
      onToast(e instanceof Error ? e.message : 'Update failed', true);
    },
  });

  const bulkDateMutation = useMutation({
    mutationFn: (payload: { fromDate: string; toDate: string }) =>
      authFetch<{ updatedCount: number; fromDate: string; toDate: string }>(
        '/api/shipments/bulk-date',
        {
          method: 'PATCH',
          body: JSON.stringify({
            sheetType: 'MAIN_CARGO',
            fromDate: payload.fromDate,
            toDate: payload.toDate,
          }),
        }
      ),
    onSuccess: (res) => {
      onToast(
        `Changed section date ${formatBannerDateDMY(res.fromDate)} → ${formatBannerDateDMY(
          res.toDate
        )} (${res.updatedCount} rows)`
      );
      setEditingBannerDate(null);
      setBannerDateDraft('');
      invalidateCargo();
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Date update failed', true),
  });

  const createColumnMutation = useMutation({
    mutationFn: () =>
      authFetch<{ column: SheetColumnRecord }>('/api/shipments/columns', {
        method: 'POST',
        body: JSON.stringify({
          sheetType: 'MAIN_CARGO',
          label: newColLabel.trim(),
          dataType: newColType,
        }),
      }),
    onSuccess: (res) => {
      onToast(`Column "${res.column.label}" added to Main Cargo`);
      setNewColLabel('');
      setNewColType('TEXT');
      setShowAddColBar(false);
      qc.invalidateQueries({ queryKey: ['sheet-columns', 'MAIN_CARGO'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to add column', true),
  });

  const renameColumnMutation = useMutation({
    mutationFn: (payload: { id: number; label: string }) =>
      authFetch<{ column: SheetColumnRecord }>(`/api/shipments/columns/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ label: payload.label }),
      }),
    onSuccess: (res) => {
      onToast(`Column renamed to "${res.column.label}"`);
      setRenamingCol(null);
      setRenameColLabel('');
      qc.invalidateQueries({ queryKey: ['sheet-columns', 'MAIN_CARGO'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to rename column', true),
  });

  const deleteColumnMutation = useMutation({
    mutationFn: (id: number) =>
      authFetch(`/api/shipments/columns/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('Custom column removed from Main Cargo');
      setDeleteColTarget(null);
      qc.invalidateQueries({ queryKey: ['sheet-columns', 'MAIN_CARGO'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to remove column', true),
  });

  const paymentMutation = useMutation({
    mutationFn: (payload: {
      id: number;
      amount: number;
      method: string;
      referenceNo?: string;
    }) =>
      authFetch<{ receipt: { receiptNumber: string } }>(`/api/shipments/${payload.id}/payments`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      onToast(`Payment recorded · Receipt ${res.receipt.receiptNumber} issued`);
      setPayModalShipment(null);
      setPayAmount('');
      setPayRef('');
      invalidateCargo();
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Payment failed', true),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/shipments/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('Cargo row moved to deleted archive');
      setDeleteTarget(null);
      invalidateCargo();
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Delete failed', true),
  });

  const importMutation = useMutation({
    mutationFn: (csvText: string) =>
      authFetch<{ totalParsed: number; imported: number; skipped: number }>(
        '/api/shipments/import-csv',
        {
          method: 'POST',
          body: JSON.stringify({ csvText }),
        }
      ),
    onSuccess: (res) => {
      onToast(`CSV processed: ${res.imported} imported, ${res.skipped} already existed`);
      invalidateCargo();
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'CSV import failed', true),
  });

  const items = cargoQuery.data?.items || [];
  const summary = cargoQuery.data?.summary;

  const uniqueDestinations = useMemo(() => {
    const set = new Set<string>(KNOWN_CITIES);
    items.forEach((i) => {
      if (i.destinationCity) set.add(i.destinationCity.toUpperCase());
    });
    return Array.from(set).sort();
  }, [items]);

  const groupedDateSections = useMemo(() => {
    const map = new Map<string, ShipmentRecord[]>();
    for (const row of items) {
      const key = (row.shipmentDate || todayIso).slice(0, 10);
      const list = map.get(key) || [];
      list.push(row);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, rows]) => ({ date, rows }));
  }, [items, todayIso]);

  const orderedRows = useMemo(
    () => groupedDateSections.flatMap((g) => g.rows),
    [groupedDateSections]
  );

  const rowKeys = useMemo(
    () => [...(canCreate ? ['new'] : []), ...orderedRows.map((r) => String(r.id))],
    [canCreate, orderedRows]
  );

  const registerCellRef =
    (rowKey: string, colKey: string) =>
    (el: HTMLInputElement | HTMLSelectElement | null) => {
      cellRefs.current[`${rowKey}:${colKey}`] = el;
    };

  const focusCell = (rowKey: string | null, colKey: string) => {
    if (!rowKey) return;
    const el = cellRefs.current[`${rowKey}:${colKey}`];
    if (el) {
      el.focus();
      if (el instanceof HTMLInputElement && el.type !== 'date' && el.type !== 'checkbox') {
        el.select();
      }
    }
  };

  const getSavedFieldValue = (row: ShipmentRecord, colKey: string): string => {
    switch (colKey) {
      case 'shipmentDate':
        return row.shipmentDate || '';
      case 'senderName':
        return row.senderName || '';
      case 'originCity':
        return row.originCity || '';
      case 'receiverName':
        return row.receiverName || '';
      case 'receiverPhone':
        return row.receiverPhone || '';
      case 'itemDescription':
        return row.itemDescription || '';
      case 'weightKg':
        return Number(row.totalWeight) > 0
          ? String(Number(row.totalWeight).toFixed(2).replace(/\.00$/, ''))
          : '';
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
      case 'destinationCity':
        return row.destinationCity || '';
      case 'receivedByName':
        return row.receivedByName || '';
      case 'releasedByName':
        return row.releasedByName || '';
      default:
        if (colKey.startsWith('custom:')) {
          const customKey = colKey.slice('custom:'.length);
          return row.customFields?.[customKey] ?? '';
        }
        return '';
    }
  };

  const getDraftValue = (row: ShipmentRecord, colKey: string): string => {
    const k = `${row.id}:${colKey}`;
    return Object.prototype.hasOwnProperty.call(cellDrafts, k)
      ? cellDrafts[k]
      : getSavedFieldValue(row, colKey);
  };

  const setDraftValue = (rowId: number, colKey: string, val: string) => {
    setCellDrafts((prev) => ({ ...prev, [`${rowId}:${colKey}`]: val }));
  };

  const clearDraftValue = (rowId: number, colKey: string) => {
    setCellDrafts((prev) => {
      const k = `${rowId}:${colKey}`;
      if (!Object.prototype.hasOwnProperty.call(prev, k)) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  const commitCellEdit = (row: ShipmentRecord, colKey: string) => {
    const k = `${row.id}:${colKey}`;
    if (!Object.prototype.hasOwnProperty.call(cellDrafts, k)) return;
    const draftVal = cellDrafts[k];
    const savedVal = getSavedFieldValue(row, colKey);
    clearDraftValue(row.id, colKey);

    if (draftVal === savedVal) return;

    const body: Record<string, unknown> = {};
    if (colKey === 'weightKg') {
      body.weightKg = Number(draftVal) || 0;
    } else if (colKey === 'balanceInput') {
      body.balanceInput = draftVal.trim() === 'PAID' ? '0' : draftVal;
    } else if (colKey.startsWith('custom:')) {
      const customKey = colKey.slice('custom:'.length);
      body.customFields = { [customKey]: draftVal };
    } else {
      body[colKey] = draftVal;
    }

    inlineMutation.mutate({ id: row.id, body, silent: true });
  };

  const handleExistingCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    row: ShipmentRecord,
    colKey: string
  ) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitCellEdit(row, colKey);
      const nextKey = getNextExcelRowKey({
        rowKeys,
        currentRowKey: String(row.id),
        direction: e.shiftKey ? 'up' : 'down',
      });
      focusCell(nextKey, colKey);
    } else if (e.key === 'Escape') {
      clearDraftValue(row.id, colKey);
      e.currentTarget.blur();
    } else if (
      (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
      e.currentTarget instanceof HTMLInputElement &&
      e.currentTarget.type !== 'date' &&
      !e.currentTarget.getAttribute('list')
    ) {
      e.preventDefault();
      commitCellEdit(row, colKey);
      const nextKey = getNextExcelRowKey({
        rowKeys,
        currentRowKey: String(row.id),
        direction: e.key === 'ArrowUp' ? 'up' : 'down',
      });
      focusCell(nextKey, colKey);
    }
  };

  const hasNewRowInput = Boolean(
    newRow.cargoNumber.trim() ||
      newRow.senderName.trim() ||
      newRow.receiverName.trim() ||
      newRow.receiverPhone.trim() ||
      newRow.itemDescription.trim() ||
      newRow.weightKg.trim() ||
      newRow.balanceInput.trim() ||
      Object.values(newRow.customFields).some((v) => v.trim() !== '')
  );

  const handleNewRowKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    colKey: string
  ) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (hasNewRowInput && !createMutation.isPending) {
        createMutation.mutate(undefined);
      }
      const nextKey = getNextExcelRowKey({
        rowKeys,
        currentRowKey: 'new',
        direction: e.shiftKey ? 'up' : 'down',
      });
      focusCell(nextKey, colKey);
    }
  };

  const handleAddBlankRowWithDate = (dateToUse: string) => {
    if (!canCreate || createMutation.isPending) return;
    setActiveDate(dateToUse);
    setNewRow((prev) => ({ ...prev, shipmentDate: dateToUse }));
    createMutation.mutate({
      shipmentDate: dateToUse,
      senderName: '',
      originCity: '',
      receiverName: '',
      receiverPhone: '',
      itemDescription: '',
      weightKg: 0,
      balanceInput: '',
      dispatched: false,
      goodsStatus: 'Package in',
      destinationCity: '',
      callStatus: '',
      cargoCondition: '',
      receivedByName: '',
      releasedByName: '',
    });
  };

  const handleExportCsv = () => {
    const headers = [
      'TRACKING ID',
      'DATE',
      'SENDER NAME',
      'ORIGIN CITY',
      'RECEIVER NAME',
      'RECEIVER PHONE',
      'ITEM DESCRIPTION',
      'WEIGHT (KGS)',
      'BALANCE DUE',
      'DISPATCH CHECK',
      'GOODS STATUS',
      'DESTINATION',
      'TIME',
      'CALL STATUS',
      'CARGO CONDITION',
      'RECEIVED BY',
      'RELEASED BY',
      ...customColumns.map((c) => c.label.toUpperCase()),
    ];
    const lines = [
      headers.join(','),
      ...items.map((r) =>
        [
          r.cargoNumber,
          r.shipmentDate,
          r.senderName,
          r.originCity,
          r.receiverName,
          r.receiverPhone,
          r.itemDescription,
          Number(r.totalWeight).toFixed(2),
          formatMoneyDisplay(Number(r.balanceDue), r.isFree, r.balanceNote),
          r.dispatched ? 'TRUE' : 'FALSE',
          r.goodsStatus,
          r.destinationCity,
          r.dispatchedAt ? formatDispatchTimestamp(r.dispatchedAt) : '',
          r.callStatus,
          r.cargoCondition,
          r.receivedByName || '',
          r.releasedByName || '',
          ...customColumns.map((c) => r.customFields?.[c.columnKey] || ''),
        ]
          .map((v) => `"${String(v || '').replace(/"/g, '""')}"`)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GALEYR-MAIN-CARGO-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        importMutation.mutate(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const totalColSpan = 18 + customColumns.length;

  return (
    <div className="space-y-3">
      {/* Operational Header & Live PostgreSQL Counters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <h1 className="text-sm font-extrabold tracking-tight text-[#0F294A] dark:text-white uppercase">
              MAIN CARGO — Excel-Style Operations Sheet
            </h1>
            <p className="text-[11px] text-slate-500">
              Click any cell to write · Press <kbd className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">Enter</kbd> to save &amp; jump down · Check Dispatch to stamp time &amp; set OUT
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
              Total: <span className="font-mono">{summary?.totalCount ?? 0}</span>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 font-semibold">
              Package in: <span className="font-mono">{summary?.packageInCount ?? 0}</span>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 font-semibold">
              OUT: <span className="font-mono">{summary?.outCount ?? 0}</span>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">
              Weight: <span className="font-mono">{(summary?.totalWeightKg ?? 0).toFixed(1)} KG</span>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-300 font-semibold">
              Balance Due: <span className="font-mono">${(summary?.totalBalanceDue ?? 0).toFixed(2)}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleCsvFileUpload}
            className="hidden"
          />
          {canCreate && (
            <div className="inline-flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700">
              <label
                htmlFor="main-cargo-new-date"
                className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-300"
              >
                New Date:
              </label>
              <input
                id="main-cargo-new-date"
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
                disabled={createMutation.isPending}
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
                  createMutation.mutate(undefined);
                } else {
                  handleAddBlankRowWithDate(activeDate);
                }
              }}
              disabled={createMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ New Row</span>
            </button>
          )}
          {canManageColumns && (
            <button
              type="button"
              onClick={() => setShowAddColBar((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-bold shadow-xs"
            >
              <Columns className="w-3.5 h-3.5" />
              <span>+ New Column</span>
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={importMutation.isPending}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{importMutation.isPending ? 'Importing...' : 'Import CSV'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Add Custom Column Bar */}
      {showAddColBar && canManageColumns && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newColLabel.trim()) createColumnMutation.mutate();
          }}
          className="bg-sky-50/80 dark:bg-slate-900 border border-sky-300 dark:border-sky-800 rounded-xl p-3 flex flex-wrap items-end gap-3 text-xs"
        >
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[10px] font-bold uppercase text-sky-900 dark:text-sky-300 mb-1">
              New Column Name (e.g. FLIGHT NO, DRIVER, BOX COUNT, NOTES)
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

      {/* Search & Filter Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search Tracking ID (CRG-1001), Phone (634...), Sender, Receiver, Item, Custom Columns..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <select
          aria-label="Filter Goods Status"
          value={goodsFilter}
          onChange={(e) => {
            setGoodsFilter(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">Goods Status: All</option>
          {EXTENDED_GOODS_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter Call Status"
          value={callFilter}
          onChange={(e) => {
            setCallFilter(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">Call Status: All</option>
          {CALL_STATUS_OPTIONS.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter Cargo Condition"
          value={conditionFilter}
          onChange={(e) => {
            setConditionFilter(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">Cargo Condition: All</option>
          {CARGO_CONDITION_OPTIONS.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter Destination City"
          value={cityFilter}
          onChange={(e) => {
            setCityFilter(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">Destination: All</option>
          {uniqueDestinations.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <datalist id="galeyr-partners">
        {KNOWN_PARTNERS.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <datalist id="galeyr-cities">
        {KNOWN_CITIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      {/* Spreadsheet-Grade Main Cargo Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto max-h-[68vh]">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-[#0B3B46] text-white sticky top-0 z-10">
              <tr className="text-left uppercase tracking-wide whitespace-nowrap">
                <th className="px-2.5 py-2.5 border-r border-white/15">TRACKING ID</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">DATE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">SENDER NAME</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">ORIGIN CITY</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">RECEIVER NAME</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">RECEIVER PHONE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">ITEM DESCRIPTION</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">WEIGHT (KGS)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">BALANCE DUE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">DISPATCH CHECK</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">GOODS STATUS</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">DESTINATION</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">TIME</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">INVOICE / PRINT</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">CALL STATUS</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">CARGO CONDITION</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">STAFF (REC / REL)</th>
                {customColumns.map((col) => (
                  <th
                    key={col.id}
                    className="px-2.5 py-2.5 border-r border-white/15 bg-[#0F294A]"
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
                <th className="px-2 py-2.5 text-center">
                  <div className="inline-flex items-center gap-1">
                    <span>ACTIONS</span>
                    {canManageColumns && (
                      <button
                        type="button"
                        aria-label="Quick add column"
                        title="Add New Column"
                        onClick={() => setShowAddColBar(true)}
                        className="p-0.5 rounded bg-white/15 hover:bg-white/25"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {/* Inline Excel Quick-Entry Row */}
              {canCreate && (
                <tr className="bg-emerald-50/70 dark:bg-emerald-950/20 whitespace-nowrap border-b-2 border-emerald-300 dark:border-emerald-800">
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'cargoNumber')}
                      value={newRow.cargoNumber}
                      onChange={(e) => setNewRow({ ...newRow, cargoNumber: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'cargoNumber')}
                      placeholder="Auto (CRG-...)"
                      aria-label="New Row Tracking ID"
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
                      aria-label="New Row Date"
                      className={`${EXCEL_CELL_CLASS} font-mono w-32`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'senderName')}
                      list="galeyr-partners"
                      value={newRow.senderName}
                      onChange={(e) => setNewRow({ ...newRow, senderName: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'senderName')}
                      placeholder="Sender Name"
                      aria-label="New Row Sender Name"
                      className={`${EXCEL_CELL_CLASS} w-32`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'originCity')}
                      list="galeyr-cities"
                      value={newRow.originCity}
                      onChange={(e) => setNewRow({ ...newRow, originCity: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'originCity')}
                      placeholder="Origin City"
                      aria-label="New Row Origin City"
                      className={`${EXCEL_CELL_CLASS} uppercase w-28`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'receiverName')}
                      value={newRow.receiverName}
                      onChange={(e) => setNewRow({ ...newRow, receiverName: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'receiverName')}
                      placeholder="Receiver Name..."
                      aria-label="New Row Receiver Name"
                      className={`${EXCEL_CELL_CLASS} font-medium w-36`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'receiverPhone')}
                      value={newRow.receiverPhone}
                      onChange={(e) => setNewRow({ ...newRow, receiverPhone: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'receiverPhone')}
                      placeholder="634..."
                      aria-label="New Row Receiver Phone"
                      className={`${EXCEL_CELL_CLASS} font-mono w-28`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'itemDescription')}
                      value={newRow.itemDescription}
                      onChange={(e) => setNewRow({ ...newRow, itemDescription: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'itemDescription')}
                      placeholder="Item description..."
                      aria-label="New Row Item Description"
                      className={`${EXCEL_CELL_CLASS} w-44`}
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
                      aria-label="New Row Weight"
                      className={`${EXCEL_CELL_CLASS} text-right font-mono w-20`}
                    />
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'balanceInput')}
                      value={newRow.balanceInput}
                      onChange={(e) => setNewRow({ ...newRow, balanceInput: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'balanceInput')}
                      placeholder="FREE / $15"
                      aria-label="New Row Balance Due"
                      className={`${EXCEL_CELL_CLASS} text-center font-mono w-24`}
                    />
                  </td>
                  <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                    <input
                      type="checkbox"
                      aria-label="New Row Dispatch Check"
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
                      aria-label="New Row Goods Status"
                      value={newRow.goodsStatus}
                      onChange={(e) =>
                        setNewRow({
                          ...newRow,
                          goodsStatus: e.target.value,
                          dispatched:
                            e.target.value === 'OUT' || e.target.value === 'Delivered'
                              ? true
                              : e.target.value === 'Package in' || e.target.value === 'Processing'
                              ? false
                              : newRow.dispatched,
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
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <input
                      ref={registerCellRef('new', 'destinationCity')}
                      list="galeyr-cities"
                      value={newRow.destinationCity}
                      onChange={(e) => setNewRow({ ...newRow, destinationCity: e.target.value })}
                      onKeyDown={(e) => handleNewRowKeyDown(e, 'destinationCity')}
                      placeholder="HARGEISA"
                      aria-label="New Row Destination"
                      className={`${EXCEL_CELL_CLASS} uppercase w-28`}
                    />
                  </td>
                  <td className="px-2.5 py-1 border-r border-slate-200 dark:border-slate-800 text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
                    {newRow.dispatched ? 'Auto on save' : 'NEW ROW'}
                  </td>
                  <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                    <button
                      type="button"
                      disabled={createMutation.isPending}
                      onClick={() => createMutation.mutate(undefined)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0F294A] hover:bg-[#173b69] text-white font-bold text-[10px]"
                    >
                      <Check className="w-3 h-3" />
                      <span>{createMutation.isPending ? 'Saving...' : 'Save Row'}</span>
                    </button>
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <select
                      aria-label="New Row Call Status"
                      value={newRow.callStatus}
                      onChange={(e) => setNewRow({ ...newRow, callStatus: e.target.value })}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                    >
                      <option value="">— Select —</option>
                      {CALL_STATUS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <select
                      aria-label="New Row Cargo Condition"
                      value={newRow.cargoCondition}
                      onChange={(e) => setNewRow({ ...newRow, cargoCondition: e.target.value })}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                    >
                      <option value="">— Select —</option>
                      {CARGO_CONDITION_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                    <div className="flex gap-1">
                      <input
                        ref={registerCellRef('new', 'receivedByName')}
                        placeholder="Rec"
                        value={newRow.receivedByName}
                        onChange={(e) => setNewRow({ ...newRow, receivedByName: e.target.value })}
                        onKeyDown={(e) => handleNewRowKeyDown(e, 'receivedByName')}
                        aria-label="New Row Received By"
                        className={`${EXCEL_CELL_CLASS} w-20`}
                      />
                      <input
                        ref={registerCellRef('new', 'releasedByName')}
                        placeholder="Rel"
                        value={newRow.releasedByName}
                        onChange={(e) => setNewRow({ ...newRow, releasedByName: e.target.value })}
                        onKeyDown={(e) => handleNewRowKeyDown(e, 'releasedByName')}
                        aria-label="New Row Released By"
                        className={`${EXCEL_CELL_CLASS} w-20`}
                      />
                    </div>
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
                          aria-label={`New Row ${col.label}`}
                          className={`${EXCEL_CELL_CLASS} w-28`}
                        />
                      </td>
                    );
                  })}
                  <td className="px-2 py-1 text-center text-[10px] text-slate-500">Enter ↵</td>
                </tr>
              )}

              {cargoQuery.isLoading ? (
                <tr>
                  <td colSpan={totalColSpan} className="px-4 py-10 text-center text-slate-500">
                    Loading live cargo ledger from PostgreSQL...
                  </td>
                </tr>
              ) : groupedDateSections.length === 0 ? (
                <tr>
                  <td colSpan={totalColSpan} className="px-4 py-10 text-center text-slate-500">
                    No cargo shipments match your current search or filters.
                  </td>
                </tr>
              ) : (
                groupedDateSections.map((group) => (
                  <React.Fragment key={group.date}>
                    {/* Red Daily Date Divider Banner matching GALEYR Excel Sheet (Click Date to Edit) */}
                    <tr className="bg-[#FF0000] text-white whitespace-nowrap">
                      <td colSpan={totalColSpan} className="px-3 py-1.5 border-y border-red-800">
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex items-center gap-3">
                            {canEdit && editingBannerDate === group.date ? (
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
                            ) : canEdit ? (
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
                              {group.rows.length} {group.rows.length === 1 ? 'row' : 'rows'}
                            </span>
                          </div>
                          {canCreate && (
                            <button
                              type="button"
                              onClick={() => handleAddBlankRowWithDate(group.date)}
                              disabled={createMutation.isPending}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-white text-[#CC0000] hover:bg-red-50 text-[10px] font-extrabold shadow-xs"
                            >
                              <Plus className="w-3 h-3" />
                              <span>+ Add Empty Row to {formatBannerDateDMY(group.date)}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {/* Red Section Column Strip matching GALEYR Excel Sheet */}
                    <tr className="bg-[#E60000] text-white text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap">
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">TRACKING ID</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">DATE</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">SENDER NAME</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">ORIGIN CITY</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">RECEIVER NAME</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">RECEIVER PHONE</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">ITEM DESCRIPTION</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-right">WEIGHT (KGS)</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-center">BALANCE DUE</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-center">DISPATCH</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-center">GOODS STATUS</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">DESTINATION</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">TIME</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-center">INVOICE</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">CALL STATUS</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">CARGO CONDITION</th>
                      <th className="px-2.5 py-1 border-r border-red-700 text-left">STAFF (REC/REL)</th>
                      {customColumns.map((col) => (
                        <th key={col.id} className="px-2.5 py-1 border-r border-red-700 text-left">
                          {col.label}
                        </th>
                      ))}
                      <th className="px-2 py-1 text-center">DEL</th>
                    </tr>

                    {group.rows.map((row) => {
                      const balanceNum = Number(row.balanceDue);
                      const isPaidOrFree = row.isFree || balanceNum <= 0;
                      const rowKey = String(row.id);
                      const senderUpper = (row.senderName || '').toUpperCase();
                      const originUpper = (row.originCity || '').toUpperCase();
                      const destUpper = (row.destinationCity || '').toUpperCase();

                      const originTone =
                        originUpper.includes('NBO') || originUpper.includes('NAIROBI')
                          ? 'bg-[#B91C1C] text-white font-bold'
                          : originUpper.includes('MGQ') || originUpper.includes('MOGADISHU')
                          ? 'bg-[#0F766E] text-white font-bold'
                          : '';

                      const destTone =
                        destUpper.includes('MOOTO')
                          ? 'bg-[#5B21B6] text-white font-bold'
                          : destUpper.includes('BORAMA')
                          ? 'bg-[#0E7490] text-white font-bold'
                          : '';

                      const senderTone =
                        senderUpper.includes('CASHUUR')
                          ? 'bg-purple-100 text-purple-900 dark:bg-purple-950/60 dark:text-purple-200 font-bold'
                          : senderUpper.includes('GAA')
                          ? 'bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200 font-bold'
                          : '';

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
                                aria-label={`Date for ${row.cargoNumber}`}
                                value={getDraftValue(row, 'shipmentDate')}
                                onChange={(e) => setDraftValue(row.id, 'shipmentDate', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'shipmentDate')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'shipmentDate')}
                                className={`${EXCEL_CELL_CLASS} font-mono w-32`}
                              />
                            ) : (
                              row.shipmentDate || '-'
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'senderName')}
                                list="galeyr-partners"
                                aria-label={`Sender for ${row.cargoNumber}`}
                                value={getDraftValue(row, 'senderName')}
                                onChange={(e) => setDraftValue(row.id, 'senderName', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'senderName')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'senderName')}
                                className={`${EXCEL_CELL_CLASS} w-32 ${senderTone}`}
                              />
                            ) : (
                              row.senderName || '-'
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'originCity')}
                                list="galeyr-cities"
                                aria-label={`Origin city for ${row.cargoNumber}`}
                                value={getDraftValue(row, 'originCity')}
                                onChange={(e) => setDraftValue(row.id, 'originCity', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'originCity')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'originCity')}
                                className={`${EXCEL_CELL_CLASS} uppercase w-28 ${originTone}`}
                              />
                            ) : (
                              row.originCity || '-'
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 font-medium text-slate-900 dark:text-white">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'receiverName')}
                                aria-label={`Receiver for ${row.cargoNumber}`}
                                value={getDraftValue(row, 'receiverName')}
                                onChange={(e) => setDraftValue(row.id, 'receiverName', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'receiverName')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'receiverName')}
                                className={`${EXCEL_CELL_CLASS} font-medium w-36`}
                              />
                            ) : (
                              row.receiverName || '-'
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 font-mono">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'receiverPhone')}
                                aria-label={`Receiver phone for ${row.cargoNumber}`}
                                value={getDraftValue(row, 'receiverPhone')}
                                onChange={(e) => setDraftValue(row.id, 'receiverPhone', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'receiverPhone')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'receiverPhone')}
                                className={`${EXCEL_CELL_CLASS} font-mono w-28`}
                              />
                            ) : (
                              row.receiverPhone || '-'
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'itemDescription')}
                                aria-label={`Description for ${row.cargoNumber}`}
                                value={getDraftValue(row, 'itemDescription')}
                                onChange={(e) =>
                                  setDraftValue(row.id, 'itemDescription', e.target.value)
                                }
                                onBlur={() => commitCellEdit(row, 'itemDescription')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'itemDescription')}
                                className={`${EXCEL_CELL_CLASS} w-44`}
                              />
                            ) : (
                              row.itemDescription || '-'
                            )}
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-right font-mono">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'weightKg')}
                                type="number"
                                step="0.01"
                                min="0"
                                aria-label={`Weight for ${row.cargoNumber}`}
                                value={getDraftValue(row, 'weightKg')}
                                onChange={(e) => setDraftValue(row.id, 'weightKg', e.target.value)}
                                onBlur={() => commitCellEdit(row, 'weightKg')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'weightKg')}
                                className={`${EXCEL_CELL_CLASS} text-right font-mono w-20`}
                              />
                            ) : Number(row.totalWeight) > 0 ? (
                              `${Number(row.totalWeight).toFixed(2).replace(/\.00$/, '')}`
                            ) : (
                              '-'
                            )}
                          </td>
                          <td
                            className={`px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-center ${
                              !isPaidOrFree ? 'bg-[#FF0000] text-white' : ''
                            }`}
                          >
                            <div className="inline-flex items-center gap-1">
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
                                  className={`px-2 py-0.5 rounded font-bold font-mono text-[11px] w-24 text-center border border-transparent focus:bg-white focus:text-slate-900 focus:border-blue-600 focus:outline-none ${
                                    row.isFree || Number(row.totalAmount) > 0 && balanceNum <= 0
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : balanceNum > 0
                                      ? 'bg-[#FF0000] text-white placeholder-white/70'
                                      : 'bg-transparent text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                  }`}
                                />
                              ) : (
                                <span
                                  className={`px-2 py-0.5 rounded font-bold font-mono ${
                                    isPaidOrFree
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : 'bg-[#FF0000] text-white'
                                  }`}
                                >
                                  {row.isFree
                                    ? 'FREE'
                                    : balanceNum <= 0
                                    ? 'PAID'
                                    : formatMoneyDisplay(balanceNum, row.isFree, row.balanceNote)}
                                </span>
                              )}
                              {!isPaidOrFree && hasPermission(rbacSubject, 'payments.create') && (
                                <button
                                  type="button"
                                  title="Collect Payment & Issue Receipt"
                                  onClick={() => {
                                    setPayModalShipment(row);
                                    setPayAmount(String(balanceNum));
                                    setPayRef(row.cargoNumber);
                                  }}
                                  className="p-0.5 rounded bg-white text-rose-700 hover:bg-amber-100"
                                >
                                  <CreditCard className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-2.5 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                            <input
                              type="checkbox"
                              aria-label={`Dispatch ${row.cargoNumber}`}
                              checked={row.dispatched}
                              disabled={!canStatus && !canEdit}
                              onChange={(e) =>
                                inlineMutation.mutate({
                                  id: row.id,
                                  body: { dispatched: e.target.checked },
                                })
                              }
                              className="w-4 h-4 accent-[#0B6E5B] cursor-pointer"
                            />
                          </td>
                          <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                            <select
                              aria-label={`Goods status for ${row.cargoNumber}`}
                              value={row.goodsStatus || 'Package in'}
                              disabled={!canStatus && !canEdit}
                              onChange={(e) =>
                                inlineMutation.mutate({
                                  id: row.id,
                                  body: { goodsStatus: e.target.value },
                                })
                              }
                              className={`px-2 py-1 rounded border text-[11px] font-bold ${
                                row.goodsStatus === 'OUT' || row.goodsStatus === 'Delivered'
                                  ? 'bg-[#009E2C] text-white border-[#007A22]'
                                  : row.goodsStatus === 'Ready for Collection' ||
                                    row.goodsStatus === 'Arrived'
                                  ? 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800'
                                  : 'bg-[#F59E0B] text-slate-950 border-amber-600'
                              }`}
                            >
                              {EXTENDED_GOODS_STATUSES.map((st) => (
                                <option key={st} value={st} className="bg-white text-slate-900">
                                  {st}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800">
                            {canEdit ? (
                              <input
                                ref={registerCellRef(rowKey, 'destinationCity')}
                                list="galeyr-cities"
                                aria-label={`Destination for ${row.cargoNumber}`}
                                value={getDraftValue(row, 'destinationCity')}
                                onChange={(e) =>
                                  setDraftValue(row.id, 'destinationCity', e.target.value)
                                }
                                onBlur={() => commitCellEdit(row, 'destinationCity')}
                                onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'destinationCity')}
                                className={`${EXCEL_CELL_CLASS} uppercase w-28 ${destTone}`}
                              />
                            ) : (
                              row.destinationCity || '-'
                            )}
                          </td>
                          <td className="px-2.5 py-1 border-r border-slate-200 dark:border-slate-800 font-mono text-[10px] text-slate-700 dark:text-slate-300">
                            {formatDispatchTimestamp(row.dispatchedAt)}
                          </td>
                          <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800 text-center">
                            <button
                              type="button"
                              onClick={() => onOpenInvoice(row.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0B6E5B] hover:bg-[#09594a] text-white font-bold text-[10px] shadow-xs"
                            >
                              <Printer className="w-3 h-3" />
                              <span>OPEN INVOICE ({row.cargoNumber})</span>
                            </button>
                          </td>
                          <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800">
                            <select
                              aria-label={`Call status for ${row.cargoNumber}`}
                              value={row.callStatus || ''}
                              disabled={!canStatus && !canEdit}
                              onChange={(e) =>
                                inlineMutation.mutate({
                                  id: row.id,
                                  body: { callStatus: e.target.value },
                                })
                              }
                              className={`px-2 py-1 rounded border text-[11px] font-semibold ${
                                CALL_STATUS_STYLES[row.callStatus] ||
                                'bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              <option value="">— Select —</option>
                              {CALL_STATUS_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800">
                            <select
                              aria-label={`Cargo condition for ${row.cargoNumber}`}
                              value={row.cargoCondition || ''}
                              disabled={!canStatus && !canEdit}
                              onChange={(e) =>
                                inlineMutation.mutate({
                                  id: row.id,
                                  body: { cargoCondition: e.target.value },
                                })
                              }
                              className={`px-2 py-1 rounded border text-[11px] font-semibold ${
                                CARGO_CONDITION_STYLES[row.cargoCondition] ||
                                'bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              <option value="">— Select —</option>
                              {CARGO_CONDITION_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1.5 py-1 border-r border-slate-200 dark:border-slate-800 text-[10px]">
                            {canEdit || canStatus ? (
                              <div className="flex gap-1">
                                <input
                                  ref={registerCellRef(rowKey, 'receivedByName')}
                                  placeholder="Rec"
                                  aria-label={`Received by for ${row.cargoNumber}`}
                                  value={getDraftValue(row, 'receivedByName')}
                                  onChange={(e) =>
                                    setDraftValue(row.id, 'receivedByName', e.target.value)
                                  }
                                  onBlur={() => commitCellEdit(row, 'receivedByName')}
                                  onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'receivedByName')}
                                  className={`${EXCEL_CELL_CLASS} w-20`}
                                />
                                <input
                                  ref={registerCellRef(rowKey, 'releasedByName')}
                                  placeholder="Rel"
                                  aria-label={`Released by for ${row.cargoNumber}`}
                                  value={getDraftValue(row, 'releasedByName')}
                                  onChange={(e) =>
                                    setDraftValue(row.id, 'releasedByName', e.target.value)
                                  }
                                  onBlur={() => commitCellEdit(row, 'releasedByName')}
                                  onKeyDown={(e) => handleExistingCellKeyDown(e, row, 'releasedByName')}
                                  className={`${EXCEL_CELL_CLASS} w-20`}
                                />
                              </div>
                            ) : (
                              <div className="text-slate-600 dark:text-slate-400 px-1">
                                <span>R: {row.receivedByName || '—'}</span>
                                {row.releasedByName ? ` · D: ${row.releasedByName}` : ''}
                              </div>
                            )}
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
                                    aria-label={`${col.label} for ${row.cargoNumber}`}
                                    value={getDraftValue(row, colKey)}
                                    onChange={(e) => setDraftValue(row.id, colKey, e.target.value)}
                                    onBlur={() => commitCellEdit(row, colKey)}
                                    onKeyDown={(e) => handleExistingCellKeyDown(e, row, colKey)}
                                    className={`${EXCEL_CELL_CLASS} w-28`}
                                  />
                                ) : (
                                  row.customFields?.[col.columnKey] || '-'
                                )}
                              </td>
                            );
                          })}
                          <td className="px-2 py-1 text-center">
                            <div className="inline-flex items-center gap-1">
                              {canDelete && (
                                <button
                                  type="button"
                                  aria-label={`Delete ${row.cargoNumber}`}
                                  onClick={() => setDeleteTarget(row)}
                                  className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/30"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
          <span>
            Showing {items.length} of {cargoQuery.data?.total ?? 0} records
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              Prev
            </button>
            <span className="font-mono">Page {page}</span>
            <button
              type="button"
              disabled={items.length < 100}
              onClick={() => setPage((p) => p + 1)}
              className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Rename Column Modal */}
      {renamingCol && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (renameColLabel.trim()) {
                renameColumnMutation.mutate({ id: renamingCol.id, label: renameColLabel.trim() });
              }
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-sm w-full p-5 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Rename Custom Column
              </h2>
              <button type="button" onClick={() => setRenamingCol(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div>
              <label className="block font-medium mb-1">Column Header Name</label>
              <input
                required
                autoFocus
                value={renameColLabel}
                onChange={(e) => setRenameColLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenamingCol(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renameColumnMutation.isPending}
                className="px-4 py-2 rounded-lg bg-[#0F294A] text-white font-bold"
              >
                {renameColumnMutation.isPending ? 'Saving...' : 'Save Name'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Collect Payment Modal */}
      {payModalShipment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              paymentMutation.mutate({
                id: payModalShipment.id,
                amount: Number(payAmount),
                method: payMethod,
                referenceNo: payRef,
              });
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Collect Payment · {payModalShipment.cargoNumber}
              </h2>
              <button type="button" onClick={() => setPayModalShipment(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Receiver:{' '}
              <strong>{payModalShipment.receiverName || payModalShipment.senderName}</strong> ·
              Current Balance Due:{' '}
              <strong className="text-rose-600">
                ${Number(payModalShipment.balanceDue).toFixed(2)}
              </strong>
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
                <label className="block font-medium mb-1">Payment Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="ZAAD">ZAAD</option>
                  <option value="EDAHAB">eDahab</option>
                  <option value="CASH">CASH</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="CARD">Card</option>
                </select>
              </div>
            </div>
            <div className="text-xs">
              <label className="block font-medium mb-1">Reference / Transaction No.</label>
              <input
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="ZAAD/eDahab Ref"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayModalShipment(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={paymentMutation.isPending}
                className="px-4 py-2 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold"
              >
                {paymentMutation.isPending ? 'Recording...' : 'Record Payment & Issue Receipt'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Cargo Row"
        message={`Soft-delete cargo ${deleteTarget?.cargoNumber}? This record will remain archived in audit logs.`}
        confirmLabel="Delete Row"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteColTarget)}
        title="Remove Custom Column"
        message={`Remove column "${deleteColTarget?.label}" from the Main Cargo view? Existing shipment data remains safely archived in PostgreSQL.`}
        confirmLabel="Remove Column"
        destructive
        onCancel={() => setDeleteColTarget(null)}
        onConfirm={() => {
          if (deleteColTarget) deleteColumnMutation.mutate(deleteColTarget.id);
        }}
      />
    </div>
  );
};
