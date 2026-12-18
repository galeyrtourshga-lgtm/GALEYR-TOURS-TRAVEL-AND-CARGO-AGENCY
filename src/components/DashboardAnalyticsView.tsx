import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  DollarSign,
  Package,
  Scale,
  Truck,
  Printer,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { DashboardAnalyticsResponse } from '../types/cargo.ts';
import { formatMoneyDisplay } from '../utils/cargoSheetParser.ts';

interface DashboardAnalyticsViewProps {
  onOpenInvoice: (shipmentId: number) => void;
}

export const DashboardAnalyticsView: React.FC<DashboardAnalyticsViewProps> = ({
  onOpenInvoice,
}) => {
  const dashQuery = useQuery({
    queryKey: ['dashboard-analytics'],
    queryFn: () => authFetch<DashboardAnalyticsResponse>('/api/dashboard'),
  });

  if (dashQuery.isLoading) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
        Computing real-time PostgreSQL cargo &amp; financial analytics...
      </div>
    );
  }

  const data = dashQuery.data;
  const kpis = data?.kpis;
  const maxDest = Math.max(1, ...(data?.byDestination.map((d) => d.count) || [1]));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-extrabold text-[#0F294A] dark:text-white">
          Cargo Operations &amp; Financial Dashboard
        </h1>
        <p className="text-xs text-slate-500">
          Every metric below is calculated live from PostgreSQL shipments, invoices, and payments.
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Shipments</span>
            <Package className="w-4 h-4 text-[#0F294A] dark:text-amber-400" />
          </div>
          <div className="text-2xl font-extrabold font-mono mt-2">{kpis?.totalShipments ?? 0}</div>
          <div className="text-[11px] text-slate-500 mt-1">
            Main Cargo: {kpis?.mainCargoCount ?? 0} · Registration: {kpis?.registrationCount ?? 0}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Package in vs OUT</span>
            <Truck className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-extrabold font-mono mt-2">
            <span className="text-amber-600">{kpis?.packageInCount ?? 0}</span> /{' '}
            <span className="text-emerald-600">{kpis?.outCount ?? 0}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Handed over (Wareejiyay): {kpis?.deliveredCount ?? 0}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Cargo Weight</span>
            <Scale className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-2xl font-extrabold font-mono mt-2">
            {(kpis?.totalWeightKg ?? 0).toFixed(1)} KG
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Free / Partner Parcels: {kpis?.freeCount ?? 0}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Revenue &amp; Balance Due</span>
            <DollarSign className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-2xl font-extrabold font-mono mt-2 text-emerald-700 dark:text-emerald-400">
            ${(kpis?.totalPaid ?? 0).toFixed(2)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Billed: ${(kpis?.totalBilled ?? 0).toFixed(2)} · Balance Due:{' '}
            <strong className="text-rose-600">${(kpis?.totalBalanceDue ?? 0).toFixed(2)}</strong>
          </div>
        </div>
      </div>

      {/* Hub & Status Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold">Top Destinations (Volume &amp; Weight)</h2>
          <div className="space-y-2.5">
            {(data?.byDestination || []).map((d) => (
              <div key={d.city} className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="font-semibold">{d.city}</span>
                  <span className="font-mono text-slate-500">
                    {d.count} shipments · {d.weightKg.toFixed(1)} KG
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-[#0B6E5B] rounded-full"
                    style={{ width: `${Math.round((d.count / maxDest) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold">Call Status (Somali)</h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {(data?.byCallStatus || []).map((c) => (
              <div key={c.label} className="py-2 flex justify-between">
                <span>{c.label}</span>
                <span className="font-mono font-bold">{c.count}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold">Cargo Condition (Somali)</h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {(data?.byCargoCondition || []).map((c) => (
              <div key={c.label} className="py-2 flex justify-between">
                <span>{c.label}</span>
                <span className="font-mono font-bold">{c.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Dispatches */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <h2 className="text-sm font-bold">Recent Dispatched Cargo (OUT)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-left text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Tracking ID</th>
                <th className="px-4 py-2.5">Receiver</th>
                <th className="px-4 py-2.5">Destination</th>
                <th className="px-4 py-2.5 text-right">Weight</th>
                <th className="px-4 py-2.5">Balance</th>
                <th className="px-4 py-2.5">Condition</th>
                <th className="px-4 py-2.5 text-right">Invoice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(data?.recentDispatches || []).map((d) => (
                <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2 font-mono font-bold">{d.cargoNumber}</td>
                  <td className="px-4 py-2">{d.receiverName || '-'}</td>
                  <td className="px-4 py-2">{d.destinationCity || '-'}</td>
                  <td className="px-4 py-2 text-right font-mono">{Number(d.totalWeight).toFixed(1)} KG</td>
                  <td className="px-4 py-2 font-mono">
                    {formatMoneyDisplay(Number(d.balanceDue), d.isFree, d.balanceNote)}
                  </td>
                  <td className="px-4 py-2">{d.cargoCondition || '-'}</td>
                  <td className="px-4 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => onOpenInvoice(d.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0B6E5B] text-white text-[10px] font-bold"
                    >
                      <Printer className="w-3 h-3" />
                      <span>Invoice</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
