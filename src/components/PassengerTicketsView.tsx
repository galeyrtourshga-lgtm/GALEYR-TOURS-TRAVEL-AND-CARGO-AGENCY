import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CreditCard,
  ExternalLink,
  Plane,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile, BranchRecord } from '../types/phase1.ts';
import type { PassengerTicketRecord, PassengerTicketsResponse } from '../types/erp.ts';
import { derivePaymentSummary } from '../utils/erpLogic.ts';
import { generateVerifyQrDataUrl } from '../utils/qrHelper.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface PassengerTicketsViewProps {
  user: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

export const PassengerTicketsView: React.FC<PassengerTicketsViewProps> = ({ user, onToast }) => {
  const qc = useQueryClient();
  const rbacSubject = {
    roleSlug: user.roleSlug,
    status: user.status,
    branchId: user.branchId,
    hasAllBranches: user.hasAllBranches,
    permissions: user.permissions,
  };
  const canCreate = hasPermission(rbacSubject, 'shipments.create');
  const canPay = hasPermission(rbacSubject, 'payments.create');
  const canDelete = hasPermission(rbacSubject, 'shipments.delete');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [flightFrom, setFlightFrom] = useState('');
  const [flightTo, setFlightTo] = useState('');
  const [showForm, setShowForm] = useState(false);

  const [payTarget, setPayTarget] = useState<PassengerTicketRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD'>('ZAAD');
  const [payRemarks, setPayRemarks] = useState('');

  const [printTicket, setPrintTicket] = useState<PassengerTicketRecord | null>(null);
  const [ticketQrUrl, setTicketQrUrl] = useState('');
  const [ticketVerifyLink, setTicketVerifyLink] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PassengerTicketRecord | null>(null);

  useEffect(() => {
    if (!printTicket?.ticketCode) {
      setTicketQrUrl('');
      setTicketVerifyLink('');
      return;
    }
    let cancelled = false;
    generateVerifyQrDataUrl(printTicket.ticketCode, 160).then(({ dataUrl, verifyUrl }) => {
      if (!cancelled) {
        setTicketQrUrl(dataUrl);
        setTicketVerifyLink(verifyUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [printTicket]);

  const [form, setForm] = useState({
    registrationDate: new Date().toISOString().slice(0, 10),
    branchId: '',
    passengerName: '',
    telephone: '',
    departureCity: 'HARGEISA',
    destination: 'DUBAI',
    airline: 'FlyDubai',
    bookingReference: '',
    flightDate: '',
    ticketPrice: '',
    amountPaid: '0',
    paymentMethod: 'ZAAD' as 'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD',
    remarks: '',
    recordedByName: user.fullName || 'Khaliil',
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'ticket-options'],
    queryFn: () => authFetch<{ items: BranchRecord[] }>('/api/branches?pageSize=50'),
  });

  const ticketsQuery = useQuery({
    queryKey: ['passenger-tickets', search, statusFilter, flightFrom, flightTo],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'ALL') qs.set('paymentStatus', statusFilter);
      if (flightFrom) qs.set('flightDateFrom', flightFrom);
      if (flightTo) qs.set('flightDateTo', flightTo);
      return authFetch<PassengerTicketsResponse>(`/api/passenger-tickets?${qs.toString()}`);
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      authFetch<{ ticket: PassengerTicketRecord }>('/api/passenger-tickets', {
        method: 'POST',
        body: JSON.stringify({
          registrationDate: form.registrationDate,
          branchId: form.branchId ? Number(form.branchId) : undefined,
          passengerName: form.passengerName,
          telephone: form.telephone,
          departureCity: form.departureCity,
          destination: form.destination,
          airline: form.airline,
          bookingReference: form.bookingReference,
          flightDate: form.flightDate,
          ticketPrice: Number(form.ticketPrice) || 0,
          amountPaid: Number(form.amountPaid) || 0,
          paymentMethod: form.paymentMethod,
          remarks: form.remarks,
          recordedByName: form.recordedByName,
        }),
      }),
    onSuccess: (res) => {
      onToast(`Passenger Ticket ${res.ticket.ticketCode} registered`);
      qc.invalidateQueries({ queryKey: ['passenger-tickets'] });
      setShowForm(false);
      setForm({
        ...form,
        passengerName: '',
        telephone: '',
        bookingReference: '',
        ticketPrice: '',
        amountPaid: '0',
        remarks: '',
      });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Ticket registration failed', true),
  });

  const payMutation = useMutation({
    mutationFn: (payload: { id: number; amount: number; method: string; remarks: string }) =>
      authFetch<{ ticket: PassengerTicketRecord; payment: { receiptNumber: string } }>(
        `/api/passenger-tickets/${payload.id}/payments`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
    onSuccess: (res) => {
      onToast(`Ticket payment recorded · Receipt ${res.payment.receiptNumber}`);
      setPayTarget(null);
      setPayAmount('');
      setPayRemarks('');
      qc.invalidateQueries({ queryKey: ['passenger-tickets'] });
      if (printTicket && printTicket.id === res.ticket.id) {
        setPrintTicket({ ...printTicket, ...res.ticket });
      }
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Payment failed', true),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/passenger-tickets/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('Passenger ticket archived');
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ['passenger-tickets'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Delete failed', true),
  });

  const liveBilling = derivePaymentSummary(
    Number(form.ticketPrice) || 0,
    Number(form.amountPaid) || 0
  );

  const items = ticketsQuery.data?.items || [];
  const summary = ticketsQuery.data?.summary;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="no-print bg-[#0F294A] text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-sm sm:text-base font-extrabold tracking-wide uppercase flex items-center gap-2">
            <Plane className="w-4 h-4 text-amber-400" />
            <span>DIB U DIWAN GELIN — Air Passenger Ticket Registration</span>
          </h1>
          <p className="text-[11px] text-amber-300 mt-0.5">
            Dedicated travel passenger ledger · PNR tracking, partial/installment receipts (PAY-/RCT-) &amp; printable passenger voucher
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0F294A] text-xs font-extrabold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showForm ? 'Close Form' : 'Register Passenger Ticket'}</span>
          </button>
        )}
      </div>

      {/* Summary Metrics */}
      <div className="no-print grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Registered Tickets</div>
          <div className="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1">
            {summary?.totalTickets ?? 0}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Billed</div>
          <div className="text-xl font-extrabold font-mono text-[#0F294A] dark:text-white mt-1">
            ${(summary?.totalBilled ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Collected</div>
          <div className="text-xl font-extrabold font-mono text-emerald-700 dark:text-emerald-400 mt-1">
            ${(summary?.totalPaid ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Balance Due</div>
          <div className="text-xl font-extrabold font-mono text-rose-600 dark:text-rose-400 mt-1">
            ${(summary?.totalBalanceDue ?? 0).toFixed(2)}
          </div>
        </div>
      </div>

      {/* Registration Form */}
      {showForm && canCreate && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
        >
          <div className="text-xs font-bold text-[#0F294A] dark:text-white uppercase">
            Register Air Passenger Ticket (Auto-generates TKT- number &amp; Receipt)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">Registration Date *</label>
              <input
                type="date"
                required
                value={form.registrationDate}
                onChange={(e) => setForm({ ...form, registrationDate: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Passenger Full Name *</label>
              <input
                required
                placeholder="Maxamed Cali Xasan"
                value={form.passengerName}
                onChange={(e) => setForm({ ...form, passengerName: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Telephone</label>
              <input
                placeholder="+252 63 ..."
                value={form.telephone}
                onChange={(e) => setForm({ ...form, telephone: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Issuing Branch</label>
              <select
                value={form.branchId}
                onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Default Branch</option>
                {(branchesQuery.data?.items || []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.city})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Departure City *</label>
              <input
                required
                value={form.departureCity}
                onChange={(e) => setForm({ ...form, departureCity: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 uppercase"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Destination *</label>
              <input
                required
                placeholder="DUBAI"
                value={form.destination}
                onChange={(e) => setForm({ ...form, destination: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 uppercase"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Airline</label>
              <input
                placeholder="FlyDubai / Daallo / Ethiopian"
                value={form.airline}
                onChange={(e) => setForm({ ...form, airline: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Booking Ref / PNR</label>
              <input
                placeholder="PNR-7X92K"
                value={form.bookingReference}
                onChange={(e) => setForm({ ...form, bookingReference: e.target.value.toUpperCase() })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono uppercase"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Flight Date</label>
              <input
                type="date"
                value={form.flightDate}
                onChange={(e) => setForm({ ...form, flightDate: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Ticket Price ($) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="420.00"
                value={form.ticketPrice}
                onChange={(e) => setForm({ ...form, ticketPrice: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Initial Amount Paid ($)</label>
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
              <label className="block font-semibold mb-1">Payment Method</label>
              <select
                value={form.paymentMethod}
                onChange={(e) =>
                  setForm({ ...form, paymentMethod: e.target.value as typeof form.paymentMethod })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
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

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-4">
              <span>
                Status: <strong>{liveBilling.paymentStatus.toUpperCase()}</strong>
              </span>
              <span>
                Balance Due: <strong className="font-mono text-rose-600">${liveBilling.balanceDue.toFixed(2)}</strong>
              </span>
            </div>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white font-bold"
            >
              {createMutation.isPending ? 'Saving...' : 'Save Passenger Ticket'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search TKT-, passenger name, phone, PNR, airline..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
        <select
          aria-label="Filter payment status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        >
          <option value="ALL">Status: All</option>
          <option value="PAID">PAID</option>
          <option value="PARTIAL">PARTIAL</option>
          <option value="UNPAID">UNPAID</option>
        </select>
        <input
          type="date"
          aria-label="Flight date from"
          value={flightFrom}
          onChange={(e) => setFlightFrom(e.target.value)}
          className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
        <input
          type="date"
          aria-label="Flight date to"
          value={flightTo}
          onChange={(e) => setFlightTo(e.target.value)}
          className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
      </div>

      {/* Passenger Tickets Table */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-[#0F294A] text-white whitespace-nowrap uppercase">
              <tr className="text-left">
                <th className="px-2.5 py-2.5 border-r border-white/15">TICKET CODE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">PASSENGER</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">TELEPHONE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">ROUTE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">AIRLINE / PNR</th>
                <th className="px-2.5 py-2.5 border-r border-white/15">FLIGHT DATE</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">PRICE ($)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">PAID ($)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-right">BALANCE ($)</th>
                <th className="px-2.5 py-2.5 border-r border-white/15 text-center">STATUS</th>
                <th className="px-2.5 py-2.5 text-center">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 whitespace-nowrap">
              {ticketsQuery.isLoading ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                    Loading passenger ticket registrations...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                    No passenger tickets found.
                  </td>
                </tr>
              ) : (
                items.map((t) => {
                  const bal = Number(t.balanceDue);
                  return (
                    <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 font-mono font-bold text-[#0F294A] dark:text-amber-400">
                        {t.ticketCode}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 font-semibold">
                        {t.passengerName}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 font-mono">
                        {t.telephone || '—'}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800">
                        {t.departureCity} &rarr; {t.destination}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800">
                        {t.airline || '—'}
                        {t.bookingReference ? (
                          <span className="ml-1 font-mono text-slate-500">({t.bookingReference})</span>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 font-mono">
                        {t.flightDate || '—'}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono tabular-nums">
                        ${Number(t.ticketPrice).toFixed(2)}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                        ${Number(t.amountPaid).toFixed(2)}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 text-right font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                        ${bal.toFixed(2)}
                      </td>
                      <td className="px-2.5 py-2 border-r border-slate-200 dark:border-slate-800 text-center">
                        <span
                          className={`inline-block px-2 py-0.5 rounded font-bold ${
                            t.paymentStatus === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : t.paymentStatus === 'PARTIAL'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          }`}
                        >
                          {t.paymentStatus}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPrintTicket(t)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0B6E5B] hover:bg-[#09594a] text-white font-bold text-[10px]"
                          >
                            <Printer className="w-3 h-3" />
                            <span>RECEIPT</span>
                          </button>
                          {bal > 0 && canPay && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayTarget(t);
                                setPayAmount(String(bal));
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-[#0F294A] font-bold text-[10px]"
                            >
                              <CreditCard className="w-3 h-3" />
                              <span>PAY</span>
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(t)}
                              title="Archive Ticket"
                              className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Printable Passenger Ticket Receipt Drawer/Sheet */}
      {printTicket && (
        <div className="bg-white text-slate-900 border border-slate-300 rounded-xl shadow-sm max-w-2xl mx-auto p-6 space-y-4">
          <div className="no-print flex items-center justify-between border-b border-slate-200 pb-3">
            <span className="text-xs font-bold text-[#0F294A] uppercase">
              Passenger Ticket Receipt Preview · {printTicket.ticketCode}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B6E5B] text-white text-xs font-bold"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Receipt</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintTicket(null)}
                className="p-1.5 rounded border border-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex items-start justify-between border-b-2 border-[#0F294A] pb-3">
            <div className="flex items-center gap-3">
              <img
                src="/galeyr-logo.png"
                alt="GALEYR Logo"
                className="w-12 h-12 rounded-full object-contain bg-white border border-slate-200 p-0.5 shrink-0"
              />
              <div>
                <div className="text-base font-extrabold text-[#0F294A] uppercase">
                  GALEYR Tours &amp; Travel Agency LTD
                </div>
                <div className="text-[11px] text-slate-600">
                  PASSENGER TICKET &amp; PAYMENT RECEIPT · RASIIDKA TIKIDHKA RAKAABKA
                </div>
              </div>
            </div>
            <div className="text-right font-mono">
              <div className="text-sm font-extrabold text-[#0F294A]">{printTicket.ticketCode}</div>
              <div className="text-[11px] text-slate-500">Reg: {printTicket.registrationDate}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3.5">
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-500">Passenger / Rakaabka</div>
              <div className="font-bold text-slate-900">{printTicket.passengerName}</div>
              <div className="font-mono text-slate-600">{printTicket.telephone || '—'}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-500">Flight / Duulimaadka</div>
              <div className="font-bold">
                {printTicket.departureCity} &rarr; {printTicket.destination}
              </div>
              <div className="text-slate-600">
                {printTicket.airline || 'Carrier'} · PNR:{' '}
                <span className="font-mono font-semibold">{printTicket.bookingReference || '—'}</span> · Date:{' '}
                <span className="font-mono">{printTicket.flightDate || '—'}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-xs border border-slate-300 rounded-lg p-3.5">
            <div>
              <div className="text-slate-500">Ticket Price / Qiimaha</div>
              <div className="text-base font-extrabold font-mono">
                ${Number(printTicket.ticketPrice).toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Amount Paid / La Bixiyay</div>
              <div className="text-base font-extrabold font-mono text-emerald-700">
                ${Number(printTicket.amountPaid).toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Balance Due / Hadhay</div>
              <div className="text-base font-extrabold font-mono text-rose-600">
                ${Number(printTicket.balanceDue).toFixed(2)}
              </div>
            </div>
          </div>

          {printTicket.payments?.length > 0 && (
            <div className="text-xs space-y-1">
              <div className="font-bold text-slate-700 uppercase text-[10px]">
                Payment Receipts Issued
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-200">
                {printTicket.payments.map((p) => (
                  <div key={p.id} className="px-3 py-1.5 flex justify-between font-mono text-[11px]">
                    <span>
                      {p.receiptNumber} ({p.paymentNumber}) · {p.method}
                    </span>
                    <strong className="text-emerald-700">${Number(p.amount).toFixed(2)}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-4">
            <div className="text-[11px] text-slate-500">
              <div className="font-bold text-[#0F294A]">Official Ticket &amp; Payment Verification</div>
              <div>Scan QR code to verify ticket status online via GALEYR ERP.</div>
            </div>
            {ticketQrUrl && (
              <Link
                to={`/verify/${encodeURIComponent(printTicket.ticketCode)}`}
                title={ticketVerifyLink}
                className="group flex flex-col items-center shrink-0"
              >
                <img
                  src={ticketQrUrl}
                  alt={`Ticket QR ${printTicket.ticketCode}`}
                  className="w-16 h-16 border border-slate-200 p-0.5 bg-white group-hover:border-[#0B6E5B]"
                />
                <span className="text-[10px] text-slate-500 mt-0.5 inline-flex items-center gap-1 group-hover:text-[#0B6E5B]">
                  <span>Scan to verify</span>
                  <ExternalLink className="no-print w-2.5 h-2.5" />
                </span>
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Collect Payment Modal */}
      {payTarget && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              payMutation.mutate({
                id: payTarget.id,
                amount: Number(payAmount),
                method: payMethod,
                remarks: payRemarks,
              });
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">
                Collect Ticket Payment · {payTarget.ticketCode}
              </h2>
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
                  <option value="ZAAD">ZAAD</option>
                  <option value="EDAHAB">eDahab</option>
                  <option value="CASH">CASH</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="CARD">Card</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block font-medium mb-1">Remarks</label>
                <input
                  value={payRemarks}
                  onChange={(e) => setPayRemarks(e.target.value)}
                  placeholder="Installment / balance payment"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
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

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Archive Passenger Ticket"
        message={`Archive ticket "${deleteTarget?.ticketCode}" (${deleteTarget?.passengerName})?`}
        confirmLabel="Archive Ticket"
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  );
};
