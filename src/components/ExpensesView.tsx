import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  Edit3,
  Plus,
  Printer,
  Receipt,
  Search,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile, BranchRecord } from '../types/phase1.ts';
import type { ExpenseRecord, ExpensesListResponse } from '../types/erp.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface ExpensesViewProps {
  user: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

const EXPENSE_CATEGORIES = [
  'Airport & Customs Handling',
  'Cargo Dispatch & Transport',
  'Fuel & Fleet Operations',
  'Warehouse & Packaging',
  'Staff & Daily Operations',
  'Utilities & Communications',
  'Branch Rent & Maintenance',
  'General Expense',
];

const STAFF_PRESETS = ['Khaliil', 'Dawlad', 'Cabdiraxman'];

export const ExpensesView: React.FC<ExpensesViewProps> = ({ user, onToast }) => {
  const qc = useQueryClient();
  const rbacSubject = {
    roleSlug: user.roleSlug,
    status: user.status,
    branchId: user.branchId,
    hasAllBranches: user.hasAllBranches,
    permissions: user.permissions,
  };
  const canCreate = hasPermission(rbacSubject, 'expenses.create');
  const canDelete = hasPermission(rbacSubject, 'expenses.approve');

  const [search, setSearch] = useState('');
  const [staffFilter, setStaffFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ExpenseRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRecord | null>(null);

  const [form, setForm] = useState({
    expenseDate: new Date().toISOString().slice(0, 10),
    recordedByName: user.fullName || 'Khaliil',
    category: EXPENSE_CATEGORIES[0],
    description: '',
    branchId: '',
    routeLabel: '',
    paymentMethod: 'CASH' as 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD',
    amount: '',
    receiptRef: '',
    notes: '',
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'expense-options'],
    queryFn: () => authFetch<{ items: BranchRecord[] }>('/api/branches?pageSize=50'),
  });

  const expensesQuery = useQuery({
    queryKey: ['expenses', search, staffFilter, categoryFilter, branchFilter, dateFrom, dateTo],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (staffFilter !== 'ALL') qs.set('recordedByName', staffFilter);
      if (categoryFilter !== 'ALL') qs.set('category', categoryFilter);
      if (branchFilter !== 'ALL') qs.set('branchId', branchFilter);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      return authFetch<ExpensesListResponse>(`/api/expenses?${qs.toString()}`);
    },
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        expenseDate: form.expenseDate,
        recordedByName: form.recordedByName,
        category: form.category,
        description: form.description,
        branchId: form.branchId ? Number(form.branchId) : undefined,
        routeLabel: form.routeLabel,
        paymentMethod: form.paymentMethod,
        amount: Number(form.amount) || 0,
        receiptRef: form.receiptRef,
        notes: form.notes,
      };
      if (editing) {
        return authFetch<{ expense: ExpenseRecord }>(`/api/expenses/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ ...payload, version: editing.version }),
        });
      }
      return authFetch<{ expense: ExpenseRecord }>('/api/expenses', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res) => {
      onToast(
        editing
          ? `Updated expense ${res.expense.expenseNumber}`
          : `Recorded expense ${res.expense.expenseNumber} ($${Number(res.expense.amount).toFixed(2)})`
      );
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['branches-performance'] });
      setShowForm(false);
      setEditing(null);
      setForm({
        ...form,
        description: '',
        amount: '',
        receiptRef: '',
        notes: '',
      });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to save expense', true),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/expenses/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('Expense record archived');
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['branches-performance'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Delete failed', true),
  });

  const items = expensesQuery.data?.items || [];
  const summary = expensesQuery.data?.summary;

  const startEdit = (e: ExpenseRecord) => {
    setEditing(e);
    setForm({
      expenseDate: String(e.expenseDate).slice(0, 10),
      recordedByName: e.recordedByName,
      category: e.category,
      description: e.description,
      branchId: String(e.branchId),
      routeLabel: e.routeLabel || '',
      paymentMethod: (e.paymentMethod as typeof form.paymentMethod) || 'CASH',
      amount: String(Number(e.amount)),
      receiptRef: e.receiptRef || '',
      notes: e.notes || '',
    });
    setShowForm(true);
  };

  const handleExportCsv = () => {
    const headers = [
      'EXPENSE NO',
      'DATE',
      'DAY',
      'RECORDED BY',
      'CATEGORY',
      'DESCRIPTION',
      'BRANCH',
      'ROUTE',
      'METHOD',
      'AMOUNT (USD)',
      'RECEIPT REF',
      'NOTES',
    ];
    const lines = [
      headers.join(','),
      ...items.map((r) =>
        [
          r.expenseNumber,
          String(r.expenseDate).slice(0, 10),
          r.expenseDay,
          r.recordedByName,
          r.category,
          r.description,
          r.branchName || '',
          r.routeLabel,
          r.paymentMethod,
          Number(r.amount).toFixed(2),
          r.receiptRef,
          r.notes,
        ]
          .map((v) => `"${String(v || '').replace(/"/g, '""')}"`)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GALEYR-EXPENSES-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="no-print bg-[#0F294A] text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-sm sm:text-base font-extrabold tracking-wide uppercase flex items-center gap-2">
            <Receipt className="w-4 h-4 text-amber-400" />
            <span>DAY TO DAY EXPENSES — Daily Ledger &amp; Staff Accountability</span>
          </h1>
          <p className="text-[11px] text-amber-300 mt-0.5">
            Automatic weekday capture, staff subtotals (Khaliil · Dawlad · Cabdiraxman), branch allocation &amp; printable ledger
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setShowForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0F294A] text-xs font-extrabold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showForm ? 'Close Form' : 'Record Expense'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Report</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Records</div>
          <div className="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1">
            {summary?.totalRecords ?? 0}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Expenses</div>
          <div className="text-xl font-extrabold font-mono text-rose-600 dark:text-rose-400 mt-1">
            ${(summary?.totalExpenses ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Khaliil Total</div>
          <div className="text-xl font-extrabold font-mono text-[#0F294A] dark:text-amber-300 mt-1">
            ${(summary?.khaliilTotal ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Dawlad Total</div>
          <div className="text-xl font-extrabold font-mono text-[#0B6E5B] dark:text-emerald-400 mt-1">
            ${(summary?.dawladTotal ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Cabdiraxman Total</div>
          <div className="text-xl font-extrabold font-mono text-sky-700 dark:text-sky-400 mt-1">
            ${(summary?.cabdiraxmanTotal ?? 0).toFixed(2)}
          </div>
        </div>
      </div>

      {/* Add / Edit Expense Form */}
      {showForm && canCreate && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
        >
          <div className="text-xs font-bold text-[#0F294A] dark:text-white uppercase">
            {editing ? `Edit Expense (${editing.expenseNumber})` : 'Log New Daily Operating Expense'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">Expense Date *</label>
              <input
                type="date"
                required
                value={form.expenseDate}
                onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Recorded By (Staff) *</label>
              <input
                required
                list="staff-presets"
                value={form.recordedByName}
                onChange={(e) => setForm({ ...form, recordedByName: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <datalist id="staff-presets">
                {STAFF_PRESETS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block font-semibold mb-1">Category *</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Amount (USD) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="45.00"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block font-semibold mb-1">Expense Description *</label>
              <input
                required
                placeholder="Airport customs clearance fee for evening flight..."
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Branch / Office</label>
              <select
                value={form.branchId}
                onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Default User Branch</option>
                {(branchesQuery.data?.items || []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.city})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Payment Method</label>
              <select
                value={form.paymentMethod}
                onChange={(e) =>
                  setForm({ ...form, paymentMethod: e.target.value as typeof form.paymentMethod })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="CASH">CASH</option>
                <option value="ZAAD">ZAAD</option>
                <option value="EDAHAB">eDahab</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="CHEQUE">Cheque</option>
                <option value="CARD">Card</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Route / Corridor</label>
              <input
                placeholder="HARGEISA -> NAIROBI"
                value={form.routeLabel}
                onChange={(e) => setForm({ ...form, routeLabel: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Voucher / Receipt Ref</label>
              <input
                placeholder="VCH-104"
                value={form.receiptRef}
                onChange={(e) => setForm({ ...form, receiptRef: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block font-semibold mb-1">Notes</label>
              <input
                placeholder="Additional remarks..."
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="px-4 py-1.5 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-bold"
            >
              {saveMutation.isPending ? 'Saving...' : editing ? 'Update Expense' : 'Save Expense'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search EXP-, description, staff, or voucher..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <select
          aria-label="Filter by staff"
          value={staffFilter}
          onChange={(e) => setStaffFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">Staff: All</option>
          {STAFF_PRESETS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">Category: All</option>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by branch"
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">Branch: All</option>
          {(branchesQuery.data?.items || []).map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <input
          type="date"
          aria-label="Date from"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
        <input
          type="date"
          aria-label="Date to"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
      </div>

      {/* Expense Ledger Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-[#0F294A] text-white whitespace-nowrap uppercase">
              <tr className="text-left">
                <th className="px-2.5 py-2.5 border-r border-white/15">EXPENSE NO</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">DATE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">DAY</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">STAFF</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">CATEGORY</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">DESCRIPTION</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">BRANCH / ROUTE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">METHOD</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">AMOUNT ($)</th>
                <th className="no-print px-2.5 py-2.5 text-center">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 whitespace-nowrap">
              {expensesQuery.isLoading ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    Loading daily expenses ledger...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    No expenses match your filters.
                  </td>
                </tr>
              ) : (
                items.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 font-mono font-bold text-[#0F294A] dark:text-amber-400">
                      {e.expenseNumber}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 font-mono">
                      {String(e.expenseDate).slice(0, 10)}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800">
                      {e.expenseDay}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 font-semibold">
                      {e.recordedByName}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800">
                      {e.category}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 max-w-[260px] truncate">
                      {e.description}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800">
                      {e.branchName || 'HQ'}
                      {e.routeLabel ? ` · ${e.routeLabel}` : ''}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 font-mono">
                      {e.paymentMethod}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                      ${Number(e.amount).toFixed(2)}
                    </td>
                    <td className="no-print px-2.5 py-2 text-center">
                      <div className="inline-flex items-center gap-1">
                        {canCreate && (
                          <button
                            type="button"
                            onClick={() => startEdit(e)}
                            title="Edit Expense"
                            className="p-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(e)}
                            title="Delete Expense"
                            className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Period & Branch Breakdown */}
      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
            <h2 className="font-bold text-[#0F294A] dark:text-white uppercase">Daily Subtotals</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
              {summary.dailySubtotals.slice(0, 8).map((d) => (
                <div key={d.date} className="py-1.5 flex justify-between font-mono">
                  <span>{d.date} ({d.count})</span>
                  <strong className="tabular-nums">${d.total.toFixed(2)}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
            <h2 className="font-bold text-[#0F294A] dark:text-white uppercase">Monthly &amp; Yearly Totals</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
              {summary.monthlySubtotals.map((m) => (
                <div key={m.month} className="py-1.5 flex justify-between font-mono">
                  <span>Month {m.month} ({m.count})</span>
                  <strong className="tabular-nums">${m.total.toFixed(2)}</strong>
                </div>
              ))}
              {summary.yearlySubtotals.map((y) => (
                <div key={y.year} className="py-1.5 flex justify-between font-mono text-emerald-700 dark:text-emerald-400">
                  <span>Year {y.year} ({y.count})</span>
                  <strong className="tabular-nums">${y.total.toFixed(2)}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
            <h2 className="font-bold text-[#0F294A] dark:text-white uppercase">By Branch Office</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
              {summary.byBranch.map((b) => (
                <div key={b.branch} className="py-1.5 flex justify-between">
                  <span className="truncate pr-2">{b.branch} ({b.count})</span>
                  <strong className="font-mono tabular-nums">${b.total.toFixed(2)}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Expense Record"
        message={`Archive expense "${deleteTarget?.expenseNumber}" ($${Number(deleteTarget?.amount || 0).toFixed(2)})?`}
        confirmLabel="Archive Expense"
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  );
};
