import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Calculator,
  Edit3,
  History,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile } from '../types/phase1.ts';
import type {
  PricingQuoteResponse,
  PricingRuleHistoryRecord,
  PricingRuleRecord,
} from '../types/erp.ts';
import type { DbPricingUnit } from '../utils/erpLogic.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface PricingEngineViewProps {
  user: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

const PRICING_UNITS: Array<{ value: DbPricingUnit; label: string }> = [
  { value: 'PER_KG', label: 'Per KG' },
  { value: 'PER_PIECE', label: 'Per Piece / Box' },
  { value: 'FLAT_ENVELOPE', label: 'Flat Envelope' },
  { value: 'FLAT_PARCEL', label: 'Flat Parcel' },
];

export const PricingEngineView: React.FC<PricingEngineViewProps> = ({ user, onToast }) => {
  const qc = useQueryClient();
  const canManage = hasPermission(
    {
      roleSlug: user.roleSlug,
      status: user.status,
      branchId: user.branchId,
      hasAllBranches: user.hasAllBranches,
      permissions: user.permissions,
    },
    'settings.manage'
  );

  const [destination, setDestination] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingRule, setEditingRule] = useState<PricingRuleRecord | null>(null);
  const [historyRule, setHistoryRule] = useState<PricingRuleRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PricingRuleRecord | null>(null);

  const [form, setForm] = useState({
    itemCode: '',
    itemCategory: 'Textiles & Apparel',
    itemName: '',
    destination: 'NAIROBI',
    pricingUnit: 'PER_KG' as DbPricingUnit,
    unitRate: '4.50',
    minCharge: '15.00',
    handlingFee: '3.00',
    bulkDiscountPct: '5',
    handlingNotes: '',
    changeReason: '',
    active: true,
  });

  // Live Calculator State
  const [calcRuleId, setCalcRuleId] = useState<string>('');
  const [calcWeight, setCalcWeight] = useState('25');
  const [calcQty, setCalcQty] = useState('1');
  const [calcAdj, setCalcAdj] = useState('0');
  const [calcResult, setCalcResult] = useState<PricingQuoteResponse | null>(null);

  const rulesQuery = useQuery({
    queryKey: ['pricing-rules', destination, category, search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (destination !== 'ALL') qs.set('destination', destination);
      if (category !== 'ALL') qs.set('itemCategory', category);
      if (search.trim()) qs.set('search', search.trim());
      return authFetch<{
        items: PricingRuleRecord[];
        total: number;
        destinations: string[];
        categories: string[];
      }>(`/api/pricing-rules?${qs.toString()}`);
    },
  });

  const historyQuery = useQuery({
    queryKey: ['pricing-rule-history', historyRule?.id],
    queryFn: () =>
      authFetch<{ history: PricingRuleHistoryRecord[] }>(
        `/api/pricing-rules/${historyRule?.id}/history`
      ),
    enabled: Boolean(historyRule),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (editingRule) {
        return authFetch<{ rule: PricingRuleRecord }>(`/api/pricing-rules/${editingRule.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            itemCategory: form.itemCategory,
            itemName: form.itemName,
            destination: form.destination,
            pricingUnit: form.pricingUnit,
            unitRate: Number(form.unitRate) || 0,
            minCharge: Number(form.minCharge) || 0,
            handlingFee: Number(form.handlingFee) || 0,
            bulkDiscountPct: Number(form.bulkDiscountPct) || 0,
            handlingNotes: form.handlingNotes,
            active: form.active,
            changeReason: form.changeReason || 'Tariff updated via Cargo Price List',
            version: editingRule.version,
          }),
        });
      }
      return authFetch<{ rule: PricingRuleRecord }>('/api/pricing-rules', {
        method: 'POST',
        body: JSON.stringify({
          itemCode: form.itemCode,
          itemCategory: form.itemCategory,
          itemName: form.itemName,
          destination: form.destination,
          pricingUnit: form.pricingUnit,
          unitRate: Number(form.unitRate) || 0,
          minCharge: Number(form.minCharge) || 0,
          handlingFee: Number(form.handlingFee) || 0,
          bulkDiscountPct: Number(form.bulkDiscountPct) || 0,
          handlingNotes: form.handlingNotes,
          active: form.active,
        }),
      });
    },
    onSuccess: (res) => {
      onToast(
        editingRule
          ? `Updated tariff ${res.rule.itemCode} (v${res.rule.version})`
          : `Created pricing rule ${res.rule.itemCode}`
      );
      qc.invalidateQueries({ queryKey: ['pricing-rules'] });
      setShowForm(false);
      setEditingRule(null);
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to save pricing rule', true),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/pricing-rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('Pricing rule deactivated & archived');
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ['pricing-rules'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Delete failed', true),
  });

  const calcMutation = useMutation({
    mutationFn: () =>
      authFetch<PricingQuoteResponse>('/api/pricing-rules/calculate', {
        method: 'POST',
        body: JSON.stringify({
          ruleId: Number(calcRuleId),
          weightKg: Number(calcWeight) || 0,
          quantity: Number(calcQty) || 1,
          manualAdjustment: Number(calcAdj) || 0,
        }),
      }),
    onSuccess: (res) => setCalcResult(res),
    onError: (e) => onToast(e instanceof Error ? e.message : 'Quote calculation failed', true),
  });

  const items = rulesQuery.data?.items || [];
  const destinations = useMemo(
    () => rulesQuery.data?.destinations || ['NAIROBI', 'MOGADISHU', 'KAMPALA', 'DUBAI', 'ADDIS ABABA'],
    [rulesQuery.data?.destinations]
  );
  const categories = useMemo(
    () => rulesQuery.data?.categories || [],
    [rulesQuery.data?.categories]
  );

  const openCreate = () => {
    setEditingRule(null);
    setForm({
      itemCode: '',
      itemCategory: categories[0] || 'Textiles & Apparel',
      itemName: '',
      destination: destinations[0] || 'NAIROBI',
      pricingUnit: 'PER_KG',
      unitRate: '4.50',
      minCharge: '15.00',
      handlingFee: '3.00',
      bulkDiscountPct: '5',
      handlingNotes: '',
      changeReason: '',
      active: true,
    });
    setShowForm(true);
  };

  const startEdit = (r: PricingRuleRecord) => {
    setEditingRule(r);
    setForm({
      itemCode: r.itemCode,
      itemCategory: r.itemCategory,
      itemName: r.itemName,
      destination: r.destination,
      pricingUnit: r.pricingUnit,
      unitRate: String(Number(r.unitRate)),
      minCharge: String(Number(r.minCharge)),
      handlingFee: String(Number(r.handlingFee)),
      bulkDiscountPct: String(Number(r.bulkDiscountPct)),
      handlingNotes: r.handlingNotes || '',
      changeReason: '',
      active: r.active,
    });
    setShowForm(true);
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-[#0F294A] text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div>
          <h1 className="text-sm sm:text-base font-extrabold tracking-wide uppercase flex items-center gap-2">
            <Tag className="w-4 h-4 text-amber-400" />
            <span>CARGO PRICE LIST — Dynamic Route &amp; Category Tariff Engine</span>
          </h1>
          <p className="text-[11px] text-amber-300 mt-0.5">
            5 international hubs · 8 cargo categories · Minimum floor enforcement, handling fees, bulk discounts &amp; tariff version audit
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="font-mono text-slate-200">
            Active Tariffs: <strong>{items.filter((i) => i.active).length}</strong> / {items.length}
          </span>
          {canManage && (
            <button
              type="button"
              onClick={showForm ? () => setShowForm(false) : openCreate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0F294A] font-extrabold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showForm ? 'Close Form' : 'New Tariff Rule'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Interactive Rate Calculator Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 shadow-xs">
        <div className="flex items-center gap-2 text-xs font-bold text-[#0F294A] dark:text-amber-300 uppercase">
          <Calculator className="w-4 h-4" />
          <span>Live Cargo Rate Calculator (Database Quote)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs items-end">
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Select Destination &amp; Category Tariff
            </label>
            <select
              value={calcRuleId || (items[0]?.id ? String(items[0].id) : '')}
              onChange={(e) => setCalcRuleId(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {items.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.destination} · {r.itemCategory} (${Number(r.unitRate).toFixed(2)} {r.pricingUnit})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Weight (KG)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={calcWeight}
              onChange={(e) => setCalcWeight(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Packages / Qty
            </label>
            <input
              type="number"
              min="1"
              value={calcQty}
              onChange={(e) => setCalcQty(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Manual Adj ($)
            </label>
            <input
              type="number"
              step="0.01"
              value={calcAdj}
              onChange={(e) => setCalcAdj(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <button
              type="button"
              disabled={!items.length || calcMutation.isPending}
              onClick={() => {
                const chosen = calcRuleId || (items[0]?.id ? String(items[0].id) : '');
                if (!chosen) return;
                if (!calcRuleId) setCalcRuleId(chosen);
                authFetch<PricingQuoteResponse>('/api/pricing-rules/calculate', {
                  method: 'POST',
                  body: JSON.stringify({
                    ruleId: Number(chosen),
                    weightKg: Number(calcWeight) || 0,
                    quantity: Number(calcQty) || 1,
                    manualAdjustment: Number(calcAdj) || 0,
                  }),
                })
                  .then((res) => setCalcResult(res))
                  .catch((err) =>
                    onToast(err instanceof Error ? err.message : 'Quote calculation failed', true)
                  );
              }}
              className="w-full py-2 px-3 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white font-bold"
            >
              Calculate Quote
            </button>
          </div>
        </div>

        {calcResult && (
          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="text-slate-600 dark:text-slate-300">
              <strong>{calcResult.rule.itemCode}</strong> ({calcResult.rule.destination} · {calcResult.rule.itemCategory})
              {' · '}Base: <span className="font-mono font-semibold">${calcResult.quote.baseCharge.toFixed(2)}</span>
              {calcResult.quote.minChargeApplied && ' (Min Floor Applied)'}
              {' · '}Handling: <span className="font-mono font-semibold">${calcResult.quote.handlingFee.toFixed(2)}</span>
              {calcResult.quote.discountAmount > 0 && (
                <>
                  {' · '}Bulk Discount ({calcResult.quote.discountPct}%):{' '}
                  <span className="font-mono text-emerald-600">-${calcResult.quote.discountAmount.toFixed(2)}</span>
                </>
              )}
            </div>
            <div className="text-sm font-extrabold font-mono text-[#0F294A] dark:text-amber-300">
              Estimated Total: ${calcResult.quote.totalAmount.toFixed(2)}
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Rule Form */}
      {showForm && canManage && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
        >
          <div className="text-xs font-bold text-[#0F294A] dark:text-white uppercase">
            {editingRule ? `Edit Pricing Rule (${editingRule.itemCode})` : 'Create New Cargo Tariff Rule'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">Item Code *</label>
              <input
                required
                disabled={Boolean(editingRule)}
                placeholder="PRC-DXB-ELEC"
                value={form.itemCode}
                onChange={(e) => setForm({ ...form, itemCode: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono uppercase disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Destination *</label>
              <input
                required
                placeholder="NAIROBI"
                value={form.destination}
                onChange={(e) => setForm({ ...form, destination: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 uppercase"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Category *</label>
              <input
                required
                placeholder="Electronics & Tech"
                value={form.itemCategory}
                onChange={(e) => setForm({ ...form, itemCategory: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block font-semibold mb-1">Tariff Description *</label>
              <input
                required
                placeholder="Commercial Laptops, Phones & Solar Inverters"
                value={form.itemName}
                onChange={(e) => setForm({ ...form, itemName: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Pricing Unit</label>
              <select
                value={form.pricingUnit}
                onChange={(e) => setForm({ ...form, pricingUnit: e.target.value as DbPricingUnit })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {PRICING_UNITS.map((u) => (
                  <option key={u.value} value={u.value}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Unit Rate ($)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.unitRate}
                onChange={(e) => setForm({ ...form, unitRate: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Min Charge ($)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.minCharge}
                onChange={(e) => setForm({ ...form, minCharge: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Handling Fee ($)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.handlingFee}
                onChange={(e) => setForm({ ...form, handlingFee: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Bulk Discount % (&ge;50kg)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={form.bulkDiscountPct}
                onChange={(e) => setForm({ ...form, bulkDiscountPct: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            {editingRule && (
              <div className="lg:col-span-3">
                <label className="block font-semibold mb-1">Change Reason (Audit History)</label>
                <input
                  placeholder="Seasonal carrier surcharge adjustment..."
                  value={form.changeReason}
                  onChange={(e) => setForm({ ...form, changeReason: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}
            <div className="flex items-center gap-2 pt-5">
              <input
                id="prc-active"
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              <label htmlFor="prc-active" className="font-semibold cursor-pointer">
                Active Rule
              </label>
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
              {saveMutation.isPending ? 'Saving...' : editingRule ? 'Update Tariff' : 'Create Tariff'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tariff code, item category, or destination..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <select
          aria-label="Filter destination"
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Destinations (5 Hubs)</option>
          {destinations.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">All Categories (8 Types)</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Price Matrix Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-[#0F294A] text-white whitespace-nowrap uppercase">
              <tr className="text-left">
                <th className="px-3 py-2.5 border-r border-white/15">CODE</th>
                <th className="px-3 py-2.5 border-r border-white/15">DESTINATION</th>
                <th className="px-3 py-2.5 border-r border-white/15">CATEGORY</th>
                <th className="px-3 py-2.5 border-r border-white/15">TARIFF DESCRIPTION</th>
                <th className="px-3 py-2.5 border-r border-white/15">UNIT</th>
                <th className="px-3 py-2.5 border-r border-white/15 text-right">RATE ($)</th>
                <th className="px-3 py-2.5 border-r border-white/15 text-right">MIN ($)</th>
                <th className="px-3 py-2.5 border-r border-white/15 text-right">HANDLING ($)</th>
                <th className="px-3 py-2.5 border-r border-white/15 text-right">BULK DISC</th>
                <th className="px-3 py-2.5 text-center">HISTORY / ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 whitespace-nowrap">
              {rulesQuery.isLoading ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    Loading cargo tariff matrix from PostgreSQL...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    No pricing rules match your filters.
                  </td>
                </tr>
              ) : (
                items.map((r) => (
                  <tr
                    key={r.id}
                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                      !r.active ? 'opacity-60' : ''
                    }`}
                  >
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-mono font-bold text-[#0F294A] dark:text-amber-400">
                      {r.itemCode}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-semibold">
                      {r.destination}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800">
                      {r.itemCategory}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 max-w-[260px] truncate">
                      {r.itemName}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-mono">
                      {r.pricingUnit}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono font-bold tabular-nums">
                      ${Number(r.unitRate).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono tabular-nums">
                      ${Number(r.minCharge).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono tabular-nums">
                      ${Number(r.handlingFee).toFixed(2)}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono tabular-nums">
                      {Number(r.bulkDiscountPct).toFixed(0)}%
                    </td>
                    <td className="px-3 py-2 text-center">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setHistoryRule(r)}
                          title="View Version History"
                          className="p-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => startEdit(r)}
                              title="Edit Tariff"
                              className="p-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(r)}
                              title="Archive Tariff"
                              className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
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

      {/* Pricing History Modal */}
      {historyRule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">
                Tariff Version History · {historyRule.itemCode}
              </h2>
              <button type="button" onClick={() => setHistoryRule(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {historyQuery.isLoading ? (
                <div className="py-6 text-center text-slate-500">Loading version history...</div>
              ) : (historyQuery.data?.history || []).length === 0 ? (
                <div className="py-6 text-center text-slate-500">No historical changes recorded yet.</div>
              ) : (
                historyQuery.data?.history.map((h) => (
                  <div key={h.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold">
                        v{h.version} · ${Number(h.unitRate).toFixed(2)} ({h.pricingUnit})
                      </div>
                      <div className="text-[11px] text-slate-500">{h.changeReason}</div>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {h.createdAt.slice(0, 10)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Archive Pricing Rule"
        message={`Deactivate pricing rule "${deleteTarget?.itemCode}" (${deleteTarget?.destination} · ${deleteTarget?.itemCategory})? Existing shipments preserve their saved rate snapshot.`}
        confirmLabel="Archive Tariff"
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  );
};
