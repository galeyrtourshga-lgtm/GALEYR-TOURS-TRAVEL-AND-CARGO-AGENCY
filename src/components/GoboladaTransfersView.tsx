import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  MapPin,
  Plus,
  Search,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile } from '../types/phase1.ts';
import type {
  BranchPerformanceRecord,
  CargoTransferRecord,
} from '../types/erp.ts';
import type { ShipmentsListResponse } from '../types/cargo.ts';
import { hasPermission } from '../utils/phase1Logic.ts';

interface GoboladaTransfersViewProps {
  user: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

export const GoboladaTransfersView: React.FC<GoboladaTransfersViewProps> = ({
  user,
  onToast,
}) => {
  const qc = useQueryClient();
  const canTransfer = hasPermission(
    {
      roleSlug: user.roleSlug,
      status: user.status,
      branchId: user.branchId,
      hasAllBranches: user.hasAllBranches,
      permissions: user.permissions,
    },
    'shipments.status'
  );

  const [tab, setTab] = useState<'directory' | 'transfers' | 'performance'>('directory');
  const [search, setSearch] = useState('');
  const [showTransferForm, setShowTransferForm] = useState(false);

  const [transferForm, setTransferForm] = useState({
    shipmentId: '',
    fromBranchId: '',
    toBranchId: '',
    vehicleOrFlight: '',
    dispatchedBy: user.fullName || 'Khaliil',
    notes: '',
  });

  const performanceQuery = useQuery({
    queryKey: ['branches-performance'],
    queryFn: () => authFetch<{ items: BranchPerformanceRecord[] }>('/api/branches/performance'),
  });

  const transfersQuery = useQuery({
    queryKey: ['cargo-transfers', search],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      return authFetch<{ items: CargoTransferRecord[] }>(`/api/transfers?${qs.toString()}`);
    },
  });

  const shipmentsQuery = useQuery({
    queryKey: ['shipments', 'transfer-picker'],
    queryFn: () => authFetch<ShipmentsListResponse>('/api/shipments?sheetType=ALL&pageSize=100'),
    enabled: showTransferForm,
  });

  const createTransferMutation = useMutation({
    mutationFn: () =>
      authFetch<{ transfer: CargoTransferRecord }>('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({
          shipmentId: Number(transferForm.shipmentId),
          fromBranchId: transferForm.fromBranchId ? Number(transferForm.fromBranchId) : undefined,
          toBranchId: Number(transferForm.toBranchId),
          vehicleOrFlight: transferForm.vehicleOrFlight,
          dispatchedBy: transferForm.dispatchedBy,
          notes: transferForm.notes,
        }),
      }),
    onSuccess: (res) => {
      onToast(`Transfer ${res.transfer.transferNumber} dispatched`);
      qc.invalidateQueries({ queryKey: ['cargo-transfers'] });
      qc.invalidateQueries({ queryKey: ['shipments'] });
      setShowTransferForm(false);
      setTransferForm({
        ...transferForm,
        shipmentId: '',
        vehicleOrFlight: '',
        notes: '',
      });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Transfer dispatch failed', true),
  });

  const receiveTransferMutation = useMutation({
    mutationFn: (payload: { id: number; receivedBy: string }) =>
      authFetch<{ transfer: CargoTransferRecord }>(`/api/transfers/${payload.id}/receive`, {
        method: 'PATCH',
        body: JSON.stringify({ receivedBy: payload.receivedBy }),
      }),
    onSuccess: (res) => {
      onToast(`Transfer ${res.transfer.transferNumber} marked RECEIVED`);
      qc.invalidateQueries({ queryKey: ['cargo-transfers'] });
      qc.invalidateQueries({ queryKey: ['shipments'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Receive update failed', true),
  });

  const branches = performanceQuery.data?.items || [];
  const filteredBranches = branches.filter((b) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      b.code.toLowerCase().includes(q) ||
      b.name.toLowerCase().includes(q) ||
      b.city.toLowerCase().includes(q) ||
      b.region.toLowerCase().includes(q) ||
      b.managerName.toLowerCase().includes(q) ||
      b.phone.toLowerCase().includes(q)
    );
  });

  const transfers = transfersQuery.data?.items || [];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-[#0F294A] text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-sm sm:text-base font-extrabold tracking-wide uppercase flex items-center gap-2">
            <MapPin className="w-4 h-4 text-amber-400" />
            <span>GOBOLADA — Regional Offices, Inter-Branch Transfers &amp; Branch P&amp;L</span>
          </h1>
          <p className="text-[11px] text-amber-300 mt-0.5">
            20 connected offices (Hargeisa, Nairobi, Mogadishu, Kampala, Dubai, Addis Ababa + 14 Gobolada hubs)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#0B203A] p-1 text-xs">
            <button
              type="button"
              onClick={() => setTab('directory')}
              className={`px-3 py-1.5 rounded-md font-bold ${
                tab === 'directory' ? 'bg-amber-500 text-[#0F294A]' : 'text-slate-300 hover:text-white'
              }`}
            >
              Regional Directory ({branches.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('transfers')}
              className={`px-3 py-1.5 rounded-md font-bold ${
                tab === 'transfers' ? 'bg-amber-500 text-[#0F294A]' : 'text-slate-300 hover:text-white'
              }`}
            >
              Cargo Transfers ({transfers.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('performance')}
              className={`px-3 py-1.5 rounded-md font-bold ${
                tab === 'performance' ? 'bg-amber-500 text-[#0F294A]' : 'text-slate-300 hover:text-white'
              }`}
            >
              Branch Performance
            </button>
          </div>

          {canTransfer && (
            <button
              type="button"
              onClick={() => {
                setTab('transfers');
                setShowTransferForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Dispatch Transfer</span>
            </button>
          )}
        </div>
      </div>

      {/* Dispatch Transfer Form */}
      {showTransferForm && canTransfer && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createTransferMutation.mutate();
          }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
        >
          <div className="text-xs font-bold text-[#0F294A] dark:text-white uppercase flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4" />
            <span>Create Inter-Branch Cargo Transfer (Auto-assigns TRF- number)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div className="lg:col-span-2">
              <label className="block font-semibold mb-1">Shipment *</label>
              <select
                required
                value={transferForm.shipmentId}
                onChange={(e) => setTransferForm({ ...transferForm, shipmentId: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              >
                <option value="">Select shipment...</option>
                {(shipmentsQuery.data?.items || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.cargoNumber} — {s.receiverName || s.senderName} ({s.destinationCity})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">From Branch</label>
              <select
                value={transferForm.fromBranchId}
                onChange={(e) => setTransferForm({ ...transferForm, fromBranchId: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Shipment Origin Branch</option>
                {branches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.city} ({b.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">To Gobolada Branch *</label>
              <select
                required
                value={transferForm.toBranchId}
                onChange={(e) => setTransferForm({ ...transferForm, toBranchId: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Select destination office...</option>
                {branches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.city} — {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Vehicle / Flight</label>
              <input
                placeholder="Truck SL-402 / Daallo"
                value={transferForm.vehicleOrFlight}
                onChange={(e) => setTransferForm({ ...transferForm, vehicleOrFlight: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowTransferForm(false)}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createTransferMutation.isPending}
              className="px-4 py-1.5 rounded-lg bg-[#0F294A] text-white text-xs font-bold"
            >
              {createTransferMutation.isPending ? 'Dispatching...' : 'Dispatch Inter-Branch Transfer'}
            </button>
          </div>
        </form>
      )}

      {/* Search */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 flex items-center gap-3 text-xs">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search branch name, city (Gaalkacyo, Cadaado, Boosaaso...), manager, phone, or TRF-..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
      </div>

      {/* Tab 1: Regional Directory */}
      {tab === 'directory' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {filteredBranches.map((b) => (
            <div
              key={b.branchId}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 shadow-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-[#0F294A] dark:text-amber-400">
                  {b.code}
                </span>
                <span className="text-[11px] text-slate-500">
                  {b.region || b.country}
                </span>
              </div>
              <div className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-[#0B6E5B] shrink-0" />
                <span className="truncate">{b.name}</span>
              </div>
              <div className="text-slate-600 dark:text-slate-400 space-y-0.5">
                <div>
                  City: <strong>{b.city}</strong>, {b.country}
                </div>
                <div>
                  Manager: <strong>{b.managerName || 'Assigned Hub Lead'}</strong>
                </div>
                <div className="font-mono">Phone: {b.phone || '—'}</div>
              </div>
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] font-mono">
                <span>Shipments: {b.shipmentsCount}</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                  ${b.collectedRevenue.toFixed(0)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 2: Inter-Branch Transfers */}
      {tab === 'transfers' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead className="bg-[#0F294A] text-white whitespace-nowrap uppercase">
                <tr className="text-left">
                  <th className="px-3 py-2.5 border-r border-white/15">TRANSFER NO</th>
                  <th className="px-3 py-2.5 border-r border-white/15">SHIPMENT</th>
                  <th className="px-3 py-2.5 border-r border-white/15">ORIGIN BRANCH</th>
                  <th className="px-3 py-2.5 border-r border-white/15">DESTINATION BRANCH</th>
                  <th className="px-3 py-2.5 border-r border-white/15">CARRIER / VEHICLE</th>
                  <th className="px-3 py-2.5 border-r border-white/15">DISPATCHED BY</th>
                  <th className="px-3 py-2.5 border-r border-white/15">RECEIVED BY</th>
                  <th className="px-3 py-2.5 border-r border-white/15 text-center">STATUS</th>
                  <th className="px-3 py-2.5 text-center">ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 whitespace-nowrap">
                {transfers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                      No inter-branch cargo transfers dispatched yet.
                    </td>
                  </tr>
                ) : (
                  transfers.map((tr) => (
                    <tr key={tr.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-mono font-bold text-[#0F294A] dark:text-amber-400">
                        {tr.transferNumber}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-mono font-semibold">
                        {tr.cargoNumber} · {tr.receiverName || ''}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800">
                        {tr.fromBranchName || `Branch #${tr.fromBranchId}`}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-semibold">
                        {tr.toBranchName || `Branch #${tr.toBranchId}`}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800">
                        {tr.vehicleOrFlight || '—'}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800">
                        {tr.dispatchedBy || '—'}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800">
                        {tr.receivedBy || '—'}
                      </td>
                      <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded font-bold ${
                            tr.transferStatus === 'RECEIVED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {tr.transferStatus}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center">
                        {tr.transferStatus !== 'RECEIVED' && canTransfer ? (
                          <button
                            type="button"
                            onClick={() =>
                              receiveTransferMutation.mutate({
                                id: tr.id,
                                receivedBy: user.fullName,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0B6E5B] hover:bg-[#09594a] text-white font-bold text-[10px]"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Mark Received</span>
                          </button>
                        ) : (
                          <span className="font-mono text-[10px] text-slate-500">
                            {tr.receivedAt ? tr.receivedAt.slice(0, 10) : 'Completed'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Branch Performance Report */}
      {tab === 'performance' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead className="bg-[#0F294A] text-white whitespace-nowrap uppercase">
                <tr className="text-left">
                  <th className="px-3 py-2.5 border-r border-white/15">CODE</th>
                  <th className="px-3 py-2.5 border-r border-white/15">OFFICE / CITY</th>
                  <th className="px-3 py-2.5 border-r border-white/15">MANAGER</th>
                  <th className="px-3 py-2.5 border-r border-white/15 text-right">SHIPMENTS</th>
                  <th className="px-3 py-2.5 border-r border-white/15 text-right">WEIGHT (KG)</th>
                  <th className="px-3 py-2.5 border-r border-white/15 text-right">BILLED ($)</th>
                  <th className="px-3 py-2.5 border-r border-white/15 text-right">COLLECTED ($)</th>
                  <th className="px-3 py-2.5 border-r border-white/15 text-right">EXPENSES ($)</th>
                  <th className="px-3 py-2.5 text-right">NET CONTRIBUTION ($)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 whitespace-nowrap">
                {filteredBranches.map((b) => (
                  <tr key={b.branchId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-mono font-bold">
                      {b.code}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 font-semibold">
                      {b.name} ({b.city})
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800">
                      {b.managerName || '—'}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono tabular-nums">
                      {b.shipmentsCount}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono tabular-nums">
                      {b.totalWeightKg.toFixed(1)}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono tabular-nums">
                      ${b.billedRevenue.toFixed(2)}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                      ${b.collectedRevenue.toFixed(2)}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono text-rose-600 dark:text-rose-400 tabular-nums">
                      ${b.expensesTotal.toFixed(2)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono font-bold tabular-nums ${
                        b.netContribution >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      ${b.netContribution.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
