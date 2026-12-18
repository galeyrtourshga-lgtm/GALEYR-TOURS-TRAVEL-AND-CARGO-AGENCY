import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clock, MapPin, Printer, Search } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { ShipmentDetailResponse, ShipmentsListResponse } from '../types/cargo.ts';
import { formatMoneyDisplay } from '../utils/cargoSheetParser.ts';

interface SearchAndTrackViewProps {
  onOpenInvoice: (shipmentId: number) => void;
}

export const SearchAndTrackView: React.FC<SearchAndTrackViewProps> = ({ onOpenInvoice }) => {
  const [queryText, setQueryText] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const searchQuery = useQuery({
    queryKey: ['search-track', submittedQuery],
    queryFn: () => {
      const qs = new URLSearchParams({ sheetType: 'ALL', pageSize: '50' });
      if (submittedQuery.trim()) qs.set('search', submittedQuery.trim());
      return authFetch<ShipmentsListResponse>(`/api/shipments?${qs.toString()}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ['shipment-detail-track', selectedId],
    queryFn: () => authFetch<ShipmentDetailResponse>(`/api/shipments/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const results = searchQuery.data?.items || [];
  const detail = detailQuery.data;

  return (
    <div className="space-y-5">
      <div className="bg-[#0F294A] text-white rounded-xl p-5 space-y-3">
        <h1 className="text-base font-extrabold uppercase tracking-wide">
          SEARCH &amp; TRACK — Instant Cargo Lookup &amp; Status Timeline
        </h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSubmittedQuery(queryText);
          }}
          className="flex flex-wrap gap-2"
        >
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Enter Tracking ID (CRG-1001 / GTC-2001), Receiver Phone (634...), Sender, or Receiver Name..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-white text-slate-900 text-xs"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0F294A] text-xs font-extrabold"
          >
            Search Cargo
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Matching Shipments List */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-bold flex justify-between">
            <span>Matching Shipments ({searchQuery.data?.total ?? 0})</span>
            <span className="text-slate-500 font-normal">Click any row to view full timeline</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[60vh] overflow-y-auto">
            {searchQuery.isLoading ? (
              <div className="p-8 text-center text-xs text-slate-500">Searching PostgreSQL...</div>
            ) : results.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No matching shipments found.</div>
            ) : (
              results.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                    selectedId === r.id ? 'bg-emerald-50/60 dark:bg-emerald-950/20' : ''
                  }`}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-xs text-[#0F294A] dark:text-amber-400">
                        {r.cargoNumber}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          r.goodsStatus === 'OUT'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {r.goodsStatus}
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono">{r.shipmentDate}</span>
                    </div>
                    <div className="text-xs font-medium truncate">
                      {r.receiverName || r.senderName} ·{' '}
                      <span className="font-mono text-slate-500">{r.receiverPhone || r.senderPhone || '-'}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {r.originCity || 'ORIGIN'} → {r.destinationCity || 'DEST'} · {r.itemDescription || 'Cargo'}
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-1">
                    <div className="text-xs font-mono font-bold">
                      {formatMoneyDisplay(Number(r.balanceDue), r.isFree, r.balanceNote)}
                    </div>
                    <div className="text-[10px] text-slate-500">{r.cargoCondition || '—'}</div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Selected Tracking Timeline */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          {!selectedId || !detail ? (
            <div className="py-16 text-center text-xs text-slate-500">
              Select a shipment from the search results to inspect tracking history, Somali status, and invoice details.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <div className="font-mono text-base font-extrabold text-[#0F294A] dark:text-amber-400">
                    {detail.shipment.cargoNumber}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {detail.shipment.originCity || 'ORIGIN'} → {detail.shipment.destinationCity || 'DEST'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={`/verify/${encodeURIComponent(detail.shipment.cargoNumber)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span>Verify QR</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(detail.shipment.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B6E5B] text-white text-xs font-bold"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Open Invoice</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase">Sender</span>
                  <strong>{detail.shipment.senderName || '—'}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase">Receiver</span>
                  <strong>{detail.shipment.receiverName || '—'}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase">Call Status</span>
                  <strong>{detail.shipment.callStatus || 'Pending'}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase">Cargo Condition</span>
                  <strong>{detail.shipment.cargoCondition || detail.shipment.goodsStatus}</strong>
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                <div className="text-xs font-bold flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#0B6E5B]" />
                  <span>Status Timeline</span>
                </div>
                <div className="space-y-2.5 border-l-2 border-emerald-500 pl-3 ml-1.5">
                  {detail.history.map((h) => (
                    <div key={h.id} className="text-xs">
                      <div className="font-semibold flex items-center gap-1.5">
                        <MapPin className="w-3 h-3 text-emerald-600" />
                        <span>{h.status}</span>
                        <span className="text-slate-400 font-normal">· {h.location}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400">{h.notes}</div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {new Date(h.createdAt).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
