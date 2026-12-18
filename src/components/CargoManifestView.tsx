import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { jsPDF } from 'jspdf';
import {
  CheckSquare,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Printer,
  Save,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile } from '../types/phase1.ts';
import type { CargoManifestRecord, ManifestPreviewRow } from '../types/erp.ts';
import {
  computeManifestSummary,
  formatManifestBalanceBadge,
  formatManifestDateDDMMMYYYY,
  formatManifestPeriod,
} from '../utils/erpLogic.ts';
import { generateVerifyQrDataUrl } from '../utils/qrHelper.ts';
import { hasPermission } from '../utils/phase1Logic.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface CargoManifestViewProps {
  user: AuthUserProfile;
  onToast: (msg: string, isError?: boolean) => void;
}

interface ManifestPreviewResponse {
  items: ManifestPreviewRow[];
  summary: {
    totalParcels: number;
    totalWeightKg: number;
    totalOutstandingBalance: number;
  };
  origins: string[];
  destinations: string[];
}

async function loadImageAsDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export const CargoManifestView: React.FC<CargoManifestViewProps> = ({ user, onToast }) => {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const initialDate = searchParams.get('date') || '';

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [dateFrom, setDateFrom] = useState(initialDate);
  const [dateTo, setDateTo] = useState(initialDate);
  const [destinationFilter, setDestinationFilter] = useState('ALL');
  const [originFilter, setOriginFilter] = useState('ALL');
  const [originLabel, setOriginLabel] = useState('Hargeisa (HGA)');
  const [customRouteLabel, setCustomRouteLabel] = useState('');
  const [preparedBy, setPreparedBy] = useState(user.fullName || 'Khaliil Daahir');
  const [receivedByOffice, setReceivedByOffice] = useState('');
  const [excludedIds, setExcludedIds] = useState<Set<number>>(new Set());
  const [activeSavedManifest, setActiveSavedManifest] = useState<{
    manifest: CargoManifestRecord;
    items: ManifestPreviewRow[];
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CargoManifestRecord | null>(null);
  const [manifestQrUrl, setManifestQrUrl] = useState('');
  const [manifestVerifyLink, setManifestVerifyLink] = useState('');

  useEffect(() => {
    const urlDate = searchParams.get('date');
    if (urlDate) {
      setDateFrom(urlDate);
      setDateTo(urlDate);
      setActiveSavedManifest(null);
    }
  }, [searchParams]);

  const rbacSubject = {
    roleSlug: user.roleSlug,
    status: user.status,
    branchId: user.branchId,
    hasAllBranches: user.hasAllBranches,
    permissions: user.permissions,
  };
  const canCreate = hasPermission(rbacSubject, 'shipments.create');
  const canDelete = hasPermission(rbacSubject, 'shipments.delete');

  const previewQuery = useQuery({
    queryKey: ['manifest-preview', dateFrom, dateTo, destinationFilter, originFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      if (destinationFilter !== 'ALL') qs.set('destination', destinationFilter);
      if (originFilter !== 'ALL') qs.set('origin', originFilter);
      return authFetch<ManifestPreviewResponse>(`/api/manifests/preview?${qs.toString()}`);
    },
  });

  const savedQuery = useQuery({
    queryKey: ['cargo-manifests'],
    queryFn: () => authFetch<{ items: CargoManifestRecord[]; total: number }>('/api/manifests'),
  });

  const previewItems = previewQuery.data?.items || [];
  const includedPreviewItems = useMemo(
    () => previewItems.filter((r) => !excludedIds.has(r.id)),
    [previewItems, excludedIds]
  );

  const displayItems = activeSavedManifest ? activeSavedManifest.items : includedPreviewItems;
  const displaySummary = useMemo(() => computeManifestSummary(displayItems), [displayItems]);

  const effectivePeriodStart = useMemo(() => {
    if (activeSavedManifest) return activeSavedManifest.manifest.periodStart;
    if (dateFrom) return dateFrom;
    const dates = displayItems.map((i) => i.shipmentDate).filter(Boolean).sort();
    return dates[0] || todayIso;
  }, [activeSavedManifest, dateFrom, displayItems, todayIso]);

  const effectivePeriodEnd = useMemo(() => {
    if (activeSavedManifest) return activeSavedManifest.manifest.periodEnd;
    if (dateTo) return dateTo;
    const dates = displayItems.map((i) => i.shipmentDate).filter(Boolean).sort();
    return dates[dates.length - 1] || todayIso;
  }, [activeSavedManifest, dateTo, displayItems, todayIso]);

  const autoRouteLabel = useMemo(() => {
    if (activeSavedManifest) return activeSavedManifest.manifest.routeLabel;
    if (customRouteLabel.trim()) return customRouteLabel.trim();
    const dests = Array.from(
      new Set(displayItems.map((r) => (r.destinationCity || '').trim().toUpperCase()).filter(Boolean))
    );
    if (destinationFilter !== 'ALL') {
      return `${originLabel} → ${destinationFilter}`;
    }
    if (dests.length === 1) {
      return `${originLabel} → ${dests[0]}`;
    }
    return `${originLabel} → Multiple Offices (${dests.slice(0, 4).join(' / ') || 'All Offices'})`;
  }, [activeSavedManifest, customRouteLabel, displayItems, destinationFilter, originLabel]);

  const manifestNoDisplay = activeSavedManifest
    ? activeSavedManifest.manifest.manifestNumber
    : `PREVIEW-${(effectivePeriodStart || todayIso).replace(/-/g, '')}`;

  const dateIssuedDisplay = activeSavedManifest
    ? activeSavedManifest.manifest.dateIssued
    : todayIso;

  useEffect(() => {
    let cancelled = false;
    generateVerifyQrDataUrl(manifestNoDisplay, 160).then(({ dataUrl, verifyUrl }) => {
      if (!cancelled) {
        setManifestQrUrl(dataUrl);
        setManifestVerifyLink(verifyUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [manifestNoDisplay]);

  const saveMutation = useMutation({
    mutationFn: () =>
      authFetch<{ manifest: CargoManifestRecord }>('/api/manifests', {
        method: 'POST',
        body: JSON.stringify({
          shipmentIds: includedPreviewItems.map((i) => i.id),
          originLabel,
          destinationFilter,
          routeLabel: autoRouteLabel,
          periodStart: effectivePeriodStart,
          periodEnd: effectivePeriodEnd,
          dateIssued: todayIso,
          preparedBy,
          receivedByOffice,
        }),
      }),
    onSuccess: (res) => {
      onToast(`Daily Manifest ${res.manifest.manifestNumber} saved for destination office`);
      setActiveSavedManifest({ manifest: res.manifest, items: includedPreviewItems });
      qc.invalidateQueries({ queryKey: ['cargo-manifests'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to save manifest', true),
  });

  const loadManifestMutation = useMutation({
    mutationFn: (id: number) =>
      authFetch<{ manifest: CargoManifestRecord; items: ManifestPreviewRow[] }>(`/api/manifests/${id}`),
    onSuccess: (res) => {
      setActiveSavedManifest(res);
      onToast(`Loaded Manifest ${res.manifest.manifestNumber}`);
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to open manifest', true),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => authFetch(`/api/manifests/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('Manifest archived');
      if (activeSavedManifest && deleteTarget?.id === activeSavedManifest.manifest.id) {
        setActiveSavedManifest(null);
      }
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ['cargo-manifests'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Delete failed', true),
  });

  const toggleRow = (id: number) => {
    if (activeSavedManifest) return;
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDownloadPdf = async () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 34;

    const logoDataUrl = await loadImageAsDataUrl('/galeyr-logo.png');

    const drawHeader = (pageNum: number) => {
      doc.setFontSize(7.5);
      doc.setTextColor(120, 130, 145);
      doc.text('GALEYR TOURS TRAVEL & CARGO AGENCY LTD.', margin, 22);
      doc.text(`Cargo Manifest — ${manifestNoDisplay}`, pageW / 2, 22, { align: 'center' });

      if (logoDataUrl) {
        try {
          doc.addImage(logoDataUrl, 'PNG', margin, 32, 36, 36);
        } catch {
          // proceed cleanly without logo if PNG encoding fails
        }
      }

      const brandX = logoDataUrl ? margin + 44 : margin;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(18);
      doc.setTextColor(15, 41, 74);
      doc.text('GALEYR', brandX, 49);
      doc.setFontSize(10);
      doc.text('TOURS · TRAVEL & CARGO AGENCY LTD.', brandX + 78, 49);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text('Hargeisa, Somaliland · Cargo & Logistics Division (ALAAB DIRIS)', brandX, 64);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(15, 41, 74);
      doc.text('CARGO MANIFEST', pageW - margin, 44, { align: 'right' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(51, 65, 85);
      doc.text(`Manifest No: ${manifestNoDisplay}`, pageW - margin, 56, { align: 'right' });
      doc.text(`Route: ${autoRouteLabel}`, pageW - margin, 67, { align: 'right' });
      doc.text(`Date Issued: ${formatManifestDateDDMMMYYYY(dateIssuedDisplay)}`, pageW - margin, 78, {
        align: 'right',
      });

      doc.setDrawColor(15, 41, 74);
      doc.setLineWidth(1.5);
      doc.line(margin, 88, pageW - margin, 88);

      if (pageNum === 1) {
        const yLab = 104;
        const yVal = 118;
        const colW = (pageW - margin * 2) / 4;
        const kpis = [
          { label: 'MANIFEST PERIOD', val: formatManifestPeriod(effectivePeriodStart, effectivePeriodEnd), red: false },
          { label: 'TOTAL PARCELS', val: String(displaySummary.totalParcels), red: false },
          {
            label: 'TOTAL WEIGHT',
            val: `${Number(displaySummary.totalWeightKg.toFixed(1))} KGS`,
            red: false,
          },
          {
            label: 'OUTSTANDING BALANCE',
            val: `${displaySummary.totalOutstandingBalance % 1 === 0 ? displaySummary.totalOutstandingBalance.toFixed(0) : displaySummary.totalOutstandingBalance.toFixed(2)}$`,
            red: displaySummary.totalOutstandingBalance > 0,
          },
        ];
        kpis.forEach((k, idx) => {
          const x = margin + idx * colW;
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.5);
          doc.setTextColor(100, 116, 139);
          doc.text(k.label, x, yLab);
          doc.setFontSize(11);
          doc.setTextColor(k.red ? 185 : 15, k.red ? 28 : 41, k.red ? 28 : 74);
          doc.text(k.val, x, yVal);
        });
      }
    };

    const cols = [
      { label: 'NO', w: 28, align: 'center' as const },
      { label: 'DATE', w: 72, align: 'left' as const },
      { label: 'SENDER NAME', w: 120, align: 'left' as const },
      { label: 'TYPE / DESC', w: 105, align: 'left' as const },
      { label: 'WEIGHT', w: 62, align: 'center' as const },
      { label: 'DESTINATION', w: 78, align: 'center' as const },
      { label: 'RECEIVER NAME', w: 118, align: 'left' as const },
      { label: 'RECEIVER PHONE', w: 84, align: 'left' as const },
      { label: 'BALANCE', w: 70, align: 'center' as const },
      { label: 'RECEIVED', w: 37, align: 'center' as const },
    ];

    const drawTableHeader = (y: number) => {
      doc.setFillColor(15, 41, 74);
      doc.rect(margin, y, pageW - margin * 2, 22, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(255, 255, 255);
      let cx = margin;
      for (const c of cols) {
        const tx = c.align === 'center' ? cx + c.w / 2 : cx + 5;
        doc.text(c.label, tx, y + 14, { align: c.align === 'center' ? 'center' : 'left' });
        cx += c.w;
      }
      return y + 22;
    };

    let pageNum = 1;
    drawHeader(pageNum);
    let y = drawTableHeader(134);

    displayItems.forEach((row, idx) => {
      if (y > pageH - 86) {
        doc.setFontSize(7.5);
        doc.setTextColor(120, 130, 145);
        doc.text('Confidential — for internal use between Galeyr offices', margin, pageH - 20);
        doc.text(`Page ${pageNum}`, pageW / 2, pageH - 20, { align: 'center' });
        doc.addPage();
        pageNum += 1;
        drawHeader(pageNum);
        y = drawTableHeader(100);
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y, pageW - margin * 2, 18, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.5);
      doc.line(margin, y + 18, pageW - margin, y + 18);

      const balBadge = formatManifestBalanceBadge(row);
      const wt = Number(row.totalWeight) > 0 ? `${Number(row.totalWeight).toFixed(1)} KGS` : '-';

      const vals = [
        String(idx + 1),
        formatManifestDateDDMMMYYYY(row.shipmentDate),
        (row.senderName || '-').slice(0, 22),
        (row.itemDescription || '-').slice(0, 20),
        wt,
        (row.destinationCity || '-').slice(0, 13),
        (row.receiverName || '-').slice(0, 21),
        (row.receiverPhone || '-').slice(0, 14),
        balBadge.label,
        '',
      ];

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      let cx = margin;
      vals.forEach((v, cIdx) => {
        const col = cols[cIdx];
        if (cIdx === 8) {
          doc.setFont('helvetica', 'bold');
          if (balBadge.tone === 'paid' || balBadge.tone === 'free') {
            doc.setTextColor(21, 128, 61);
          } else {
            doc.setTextColor(185, 28, 28);
          }
        } else {
          doc.setFont('helvetica', cIdx === 0 ? 'bold' : 'normal');
          doc.setTextColor(30, 41, 59);
        }

        if (cIdx === 9) {
          doc.setDrawColor(100, 116, 139);
          doc.rect(cx + col.w / 2 - 4, y + 5, 8, 8);
        } else {
          const tx = col.align === 'center' ? cx + col.w / 2 : cx + 5;
          doc.text(v, tx, y + 12, { align: col.align === 'center' ? 'center' : 'left' });
        }
        cx += col.w;
      });
      y += 18;
    });

    // Dark Navy TOTAL Summary Bar
    doc.setFillColor(15, 41, 74);
    doc.rect(margin, y, pageW - margin * 2, 21, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text('TOTAL', margin + 120, y + 14);
    doc.text(`${displaySummary.totalParcels} pcs`, margin + 275, y + 14);
    doc.text(`${Number(displaySummary.totalWeightKg.toFixed(1))} KGS`, margin + 356, y + 14, {
      align: 'center',
    });
    doc.setTextColor(253, 224, 71);
    doc.text(
      `${displaySummary.totalOutstandingBalance % 1 === 0 ? displaySummary.totalOutstandingBalance.toFixed(0) : displaySummary.totalOutstandingBalance.toFixed(2)}$`,
      pageW - margin - 72,
      y + 14,
      { align: 'center' }
    );

    const sigY = Math.min(pageH - 42, y + 48);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`Prepared by: ${preparedBy || '_____________________'}`, margin, sigY);
    doc.text(
      `Received by (Destination Office): ${receivedByOffice || '_____________________'}`,
      margin + 230,
      sigY
    );
    doc.text(`Date: ${formatManifestDateDDMMMYYYY(dateIssuedDisplay)}`, margin + 520, sigY);

    if (manifestQrUrl) {
      try {
        doc.addImage(manifestQrUrl, 'PNG', pageW - margin - 48, Math.max(sigY - 26, y + 24), 46, 46);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text('Scan to verify', pageW - margin - 25, Math.max(sigY + 26, y + 76), {
          align: 'center',
        });
      } catch {
        // ignore QR addImage fallback
      }
    }

    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 130, 145);
    doc.text('Confidential — for internal use between Galeyr offices', margin, pageH - 18);
    doc.text(`Page ${pageNum} of ${pageNum}`, pageW / 2, pageH - 18, { align: 'center' });

    doc.save(`Galeyr_Manifest_${formatManifestDateDDMMMYYYY(dateIssuedDisplay)}.pdf`);
  };

  return (
    <div className="space-y-4">
      {/* Control Panel */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/galeyr-logo.png"
              alt="GALEYR Logo"
              className="w-10 h-10 rounded-full object-contain bg-white border border-slate-200 p-0.5 shrink-0"
            />
            <div>
              <h1 className="text-sm sm:text-base font-extrabold text-[#0F294A] dark:text-white uppercase flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-amber-500" />
                <span>Daily Cargo Manifest Report (ALAAB DIRIS Only)</span>
              </h1>
              <p className="text-[11px] text-slate-500">
                Strict Source: <strong>ALAAB DIRIS (GTC-)</strong> Outgoing Shipments only · Main Cargo (CRG-) is automatically excluded.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeSavedManifest && (
              <button
                type="button"
                onClick={() => setActiveSavedManifest(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span>Back to Live Filter</span>
              </button>
            )}
            {!activeSavedManifest && canCreate && (
              <button
                type="button"
                disabled={saveMutation.isPending || includedPreviewItems.length === 0}
                onClick={() => saveMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-bold disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {saveMutation.isPending
                    ? 'Saving Manifest...'
                    : `Save Manifest (${includedPreviewItems.length} Parcels)`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={displayItems.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Save PDF</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={displayItems.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Manifest</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Period From
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setActiveSavedManifest(null);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Period To
            </label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setActiveSavedManifest(null);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Destination Office
            </label>
            <select
              aria-label="Filter Manifest Destination Office"
              value={destinationFilter}
              onChange={(e) => {
                setDestinationFilter(e.target.value);
                setActiveSavedManifest(null);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="ALL">All Destination Offices</option>
              {(previewQuery.data?.destinations || []).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Origin Hub Filter
            </label>
            <select
              aria-label="Filter Manifest Origin Hub"
              value={originFilter}
              onChange={(e) => {
                setOriginFilter(e.target.value);
                setActiveSavedManifest(null);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="ALL">All Origins</option>
              {(previewQuery.data?.origins || []).map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Prepared By
            </label>
            <input
              value={preparedBy}
              onChange={(e) => setPreparedBy(e.target.value)}
              placeholder="Staff name"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Route Label Override
            </label>
            <input
              value={customRouteLabel}
              onChange={(e) => setCustomRouteLabel(e.target.value)}
              placeholder={`${originLabel} → Multiple Offices`}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        {/* Row Selection Strip when Previewing */}
        {!activeSavedManifest && previewItems.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
            <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
              <CheckSquare className="w-3.5 h-3.5 text-[#0B6E5B]" />
              <span>
                Showing <strong>{previewItems.length}</strong> ALAAB DIRIS shipments ·{' '}
                <strong>{includedPreviewItems.length}</strong> selected for this manifest
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setExcludedIds(new Set())}
                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 font-semibold"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setExcludedIds(new Set(previewItems.map((i) => i.id)))}
                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 font-semibold"
              >
                Clear All
              </button>
              {(dateFrom || dateTo || destinationFilter !== 'ALL' || originFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                    setDestinationFilter('ALL');
                    setOriginFilter('ALL');
                  }}
                  className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold"
                >
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Exact Printable Cargo Manifest Sheet matching Galeyr_Manifest_14-Dec-2026.pdf */}
      <div className="bg-white text-slate-900 border border-slate-300 rounded-xl shadow-sm p-6 sm:p-8 print:border-0 print:shadow-none print:p-2 space-y-5">
        {/* Top Micro Header */}
        <div className="flex items-center justify-between text-[10px] text-slate-400 pb-1">
          <span>GALEYR TOURS TRAVEL &amp; CARGO AGENCY LTD.</span>
          <span>Cargo Manifest — {manifestNoDisplay}</span>
          <span className="hidden sm:inline">ALAAB DIRIS Dispatch Sheet</span>
        </div>

        {/* Corporate Brand & Manifest Metadata */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b-2 border-[#0F294A] pb-4">
          <div className="flex items-center gap-3.5">
            <img
              src="/galeyr-logo.png"
              alt="GALEYR Logo"
              className="w-14 h-14 rounded-full object-contain bg-white border border-slate-200 p-0.5 shrink-0"
            />
            <div>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-2xl font-extrabold tracking-tight text-[#0F294A]">GALEYR</span>
                <span className="text-xs sm:text-sm font-bold tracking-wide text-[#0F294A] uppercase">
                  TOURS · TRAVEL &amp; CARGO AGENCY LTD.
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Hargeisa, Somaliland · Cargo &amp; Logistics Division
              </div>
            </div>
          </div>

          <div className="sm:text-right space-y-0.5">
            <div className="text-lg font-extrabold tracking-wide text-[#0F294A] uppercase">
              CARGO MANIFEST
            </div>
            <div className="text-[11px] text-slate-600">
              Manifest No: <strong className="font-mono text-[#0F294A]">{manifestNoDisplay}</strong>
            </div>
            <div className="text-[11px] text-slate-600">
              Route: <strong className="text-slate-800">{autoRouteLabel}</strong>
            </div>
            <div className="text-[11px] text-slate-600">
              Date Issued: <strong>{formatManifestDateDDMMMYYYY(dateIssuedDisplay)}</strong>
            </div>
          </div>
        </div>

        {/* 4-Column Manifest KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-1">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              MANIFEST PERIOD
            </div>
            <div className="text-sm sm:text-base font-extrabold text-[#0F294A] mt-0.5">
              {formatManifestPeriod(effectivePeriodStart, effectivePeriodEnd)}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              TOTAL PARCELS
            </div>
            <div className="text-sm sm:text-base font-extrabold font-mono text-[#0F294A] mt-0.5">
              {displaySummary.totalParcels}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              TOTAL WEIGHT
            </div>
            <div className="text-sm sm:text-base font-extrabold font-mono text-[#0F294A] mt-0.5">
              {Number(displaySummary.totalWeightKg.toFixed(1))} KGS
            </div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              OUTSTANDING BALANCE
            </div>
            <div className="text-sm sm:text-base font-extrabold font-mono text-rose-700 mt-0.5">
              {displaySummary.totalOutstandingBalance % 1 === 0
                ? `${displaySummary.totalOutstandingBalance.toFixed(0)}$`
                : `${displaySummary.totalOutstandingBalance.toFixed(2)}$`}
            </div>
          </div>
        </div>

        {/* Manifest Parcels Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-[#0F294A] text-white uppercase tracking-wide">
              <tr>
                {!activeSavedManifest && (
                  <th className="no-print px-2 py-2.5 text-center w-8">INC</th>
                )}
                <th className="px-2 py-2.5 text-center">NO</th>
                <th className="px-2.5 py-2.5 text-left">DATE</th>
                <th className="px-2.5 py-2.5 text-left">SENDER NAME</th>
                <th className="px-2.5 py-2.5 text-left">TYPE</th>
                <th className="px-2.5 py-2.5 text-center">WEIGHT</th>
                <th className="px-2.5 py-2.5 text-center">DESTINATION</th>
                <th className="px-2.5 py-2.5 text-left">RECEIVER NAME</th>
                <th className="px-2.5 py-2.5 text-left">RECEIVER PHONE</th>
                <th className="px-2.5 py-2.5 text-center">BALANCE</th>
                <th className="px-2 py-2.5 text-center">RECEIVED</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {previewQuery.isLoading ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                    Loading ALAAB DIRIS shipments...
                  </td>
                </tr>
              ) : previewItems.length === 0 && !activeSavedManifest ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                    No ALAAB DIRIS (GTC-) shipments match the selected dates or destination office.
                  </td>
                </tr>
              ) : (
                (activeSavedManifest ? displayItems : previewItems).map((row) => {
                  const isIncluded = activeSavedManifest ? true : !excludedIds.has(row.id);
                  const includedIndex = isIncluded
                    ? displayItems.findIndex((i) => i.id === row.id) + 1
                    : null;
                  const balBadge = formatManifestBalanceBadge(row);
                  const weightDisplay =
                    Number(row.totalWeight) > 0
                      ? `${Number(Number(row.totalWeight).toFixed(1))} KGS`
                      : '-';

                  return (
                    <tr
                      key={row.id}
                      className={`${
                        !isIncluded
                          ? 'no-print opacity-40 bg-slate-100'
                          : 'odd:bg-white even:bg-slate-50/70'
                      }`}
                    >
                      {!activeSavedManifest && (
                        <td className="no-print px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={isIncluded}
                            onChange={() => toggleRow(row.id)}
                            aria-label={`Include ${row.cargoNumber}`}
                            className="w-3.5 h-3.5 accent-[#0F294A] cursor-pointer"
                          />
                        </td>
                      )}
                      <td className="px-2 py-2 text-center font-mono font-bold text-slate-600">
                        {includedIndex ?? '—'}
                      </td>
                      <td className="px-2.5 py-2 font-mono whitespace-nowrap">
                        {formatManifestDateDDMMMYYYY(row.shipmentDate)}
                      </td>
                      <td className="px-2.5 py-2 font-semibold uppercase">{row.senderName || '-'}</td>
                      <td className="px-2.5 py-2 uppercase">{row.itemDescription || '-'}</td>
                      <td className="px-2.5 py-2 text-center font-mono whitespace-nowrap">
                        {weightDisplay}
                      </td>
                      <td className="px-2.5 py-2 text-center font-bold uppercase">
                        {row.destinationCity || '-'}
                      </td>
                      <td className="px-2.5 py-2 font-medium uppercase">
                        {row.receiverName || '-'}
                      </td>
                      <td className="px-2.5 py-2 font-mono whitespace-nowrap">
                        {row.receiverPhone || '-'}
                      </td>
                      <td className="px-2.5 py-2 text-center whitespace-nowrap">
                        <span
                          className={`font-extrabold font-mono ${
                            balBadge.tone === 'paid' || balBadge.tone === 'free'
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                          }`}
                        >
                          {balBadge.label}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-center">
                        <span
                          aria-hidden="true"
                          className="inline-block w-3.5 h-3.5 border border-slate-500 rounded-[2px] align-middle bg-white"
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot>
              <tr className="bg-[#0F294A] text-white font-extrabold">
                {!activeSavedManifest && <td className="no-print px-2 py-2.5" />}
                <td className="px-2 py-2.5" />
                <td className="px-2.5 py-2.5 uppercase">TOTAL</td>
                <td className="px-2.5 py-2.5 font-mono">
                  {displaySummary.totalParcels} pcs
                </td>
                <td className="px-2.5 py-2.5" />
                <td className="px-2.5 py-2.5 text-center font-mono">
                  {Number(displaySummary.totalWeightKg.toFixed(1))} KGS
                </td>
                <td colSpan={3} className="px-2.5 py-2.5" />
                <td className="px-2.5 py-2.5 text-center font-mono text-amber-300">
                  {displaySummary.totalOutstandingBalance % 1 === 0
                    ? `${displaySummary.totalOutstandingBalance.toFixed(0)}$`
                    : `${displaySummary.totalOutstandingBalance.toFixed(2)}$`}
                </td>
                <td className="px-2 py-2.5" />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Signatures & QR Verification Row */}
        <div className="flex flex-wrap items-end justify-between gap-6 pt-6 text-xs text-slate-800">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 flex-1 min-w-[260px]">
            <div className="flex items-end gap-2">
              <span className="font-bold whitespace-nowrap">Prepared by:</span>
              <span className="flex-1 border-b border-slate-500 pb-0.5 font-medium">
                {preparedBy}
              </span>
            </div>
            <div className="flex items-end gap-2">
              <span className="font-bold whitespace-nowrap">Received by (Destination Office):</span>
              <span className="flex-1 border-b border-slate-500 pb-0.5 font-medium">
                {receivedByOffice}
              </span>
            </div>
            <div className="flex items-end gap-2">
              <span className="font-bold whitespace-nowrap">Date:</span>
              <span className="flex-1 border-b border-slate-500 pb-0.5 font-mono">
                {formatManifestDateDDMMMYYYY(dateIssuedDisplay)}
              </span>
            </div>
          </div>

          {manifestQrUrl && (
            <div className="flex flex-col items-center shrink-0">
              <Link
                to={`/verify/${encodeURIComponent(manifestNoDisplay)}`}
                title={manifestVerifyLink}
                className="group inline-flex flex-col items-center"
              >
                <img
                  src={manifestQrUrl}
                  alt={`Manifest QR ${manifestNoDisplay}`}
                  className="w-16 h-16 border border-slate-200 p-0.5 bg-white group-hover:border-[#0B6E5B]"
                />
                <span className="text-[10px] text-slate-500 mt-0.5 inline-flex items-center gap-1 group-hover:text-[#0B6E5B]">
                  <span>{activeSavedManifest ? 'Scan to verify' : 'Save to activate QR'}</span>
                  <ExternalLink className="no-print w-2.5 h-2.5" />
                </span>
              </Link>
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
          <span className="italic">Confidential — for internal use between Galeyr offices</span>
          <span>Page 1 of 1</span>
        </div>
      </div>

      {/* Saved Daily Manifests History */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-extrabold uppercase tracking-wide text-[#0F294A] dark:text-white flex items-center gap-1.5">
            <FolderOpen className="w-4 h-4 text-amber-500" />
            <span>Saved Daily Manifests Sent to Destination Offices</span>
          </h2>
          <span className="text-[11px] text-slate-500 font-mono">
            {savedQuery.data?.total ?? 0} saved
          </span>
        </div>

        {(savedQuery.data?.items || []).length === 0 ? (
          <div className="text-xs text-slate-500 py-3">
            No saved manifests yet. Filter ALAAB DIRIS shipments above and click &ldquo;Save Manifest&rdquo;.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase text-[10px]">
                <tr className="text-left">
                  <th className="px-3 py-2">Manifest No.</th>
                  <th className="px-3 py-2">Period</th>
                  <th className="px-3 py-2">Route</th>
                  <th className="px-3 py-2 text-center">Parcels</th>
                  <th className="px-3 py-2 text-right">Weight (KG)</th>
                  <th className="px-3 py-2 text-right">Outstanding</th>
                  <th className="px-3 py-2">Prepared By</th>
                  <th className="px-3 py-2 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {(savedQuery.data?.items || []).map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2 font-mono font-bold text-[#0F294A] dark:text-amber-400">
                      {m.manifestNumber}
                    </td>
                    <td className="px-3 py-2 font-mono">
                      {formatManifestPeriod(m.periodStart, m.periodEnd)}
                    </td>
                    <td className="px-3 py-2">{m.routeLabel}</td>
                    <td className="px-3 py-2 text-center font-mono font-bold">{m.totalParcels}</td>
                    <td className="px-3 py-2 text-right font-mono">
                      {Number(m.totalWeightKg).toFixed(1)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-rose-600">
                      ${Number(m.totalOutstandingBalance).toFixed(2)}
                    </td>
                    <td className="px-3 py-2">{m.preparedBy || '—'}</td>
                    <td className="px-3 py-2 text-center">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => loadManifestMutation.mutate(m.id)}
                          className="px-2.5 py-1 rounded bg-[#0F294A] hover:bg-[#173b69] text-white text-[10px] font-bold"
                        >
                          Open / Print
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(m)}
                            aria-label={`Delete ${m.manifestNumber}`}
                            className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Archive Manifest"
        message={`Archive manifest "${deleteTarget?.manifestNumber}"? Shipments remain untouched in ALAAB DIRIS.`}
        confirmLabel="Archive Manifest"
        destructive
        busy={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  );
};
