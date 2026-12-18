import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { jsPDF } from 'jspdf';
import {
  ArrowRightCircle,
  Check,
  CreditCard,
  Download,
  ExternalLink,
  FilePlus2,
  Printer,
  QrCode,
  Receipt as ReceiptIcon,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { AuthUserProfile } from '../types/phase1.ts';
import { KNOWN_CITIES, type ShipmentDetailResponse, type ShipmentsListResponse } from '../types/cargo.ts';
import type { PricingRuleRecord, QuotationRecord } from '../types/erp.ts';
import { formatMoneyDisplay } from '../utils/cargoSheetParser.ts';
import { formatBannerDateDMY, numberToUsdWords } from '../utils/erpLogic.ts';
import { generateVerifyQrDataUrl } from '../utils/qrHelper.ts';
import { hasPermission } from '../utils/phase1Logic.ts';

interface InvoiceTemplateViewProps {
  user: AuthUserProfile;
  selectedShipmentId: number | null;
  onSelectShipmentId: (id: number) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

type DocMode = 'invoice' | 'quotation' | 'receipt' | 'ticket' | 'delivery';

async function loadRasterDataUrl(src: string, sizePx = 220): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || sizePx;
        canvas.height = img.naturalHeight || sizePx;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export const InvoiceTemplateView: React.FC<InvoiceTemplateViewProps> = ({
  user,
  selectedShipmentId,
  onSelectShipmentId,
  onToast,
}) => {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialModeParam = searchParams.get('mode');
  const initialDocMode: DocMode =
    initialModeParam === 'quotation'
      ? 'quotation'
      : initialModeParam === 'receipt'
      ? 'receipt'
      : initialModeParam === 'ticket'
      ? 'ticket'
      : initialModeParam === 'delivery'
      ? 'delivery'
      : 'invoice';

  const [lookupInput, setLookupInput] = useState('');
  const [docMode, setDocMode] = useState<DocMode>(initialDocMode);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrVerifyUrl, setQrVerifyUrl] = useState<string>('');
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<
    'CASH' | 'ZAAD' | 'EDAHAB' | 'CHEQUE' | 'BANK_TRANSFER' | 'CARD'
  >('ZAAD');

  // Quotation workspace state
  const [selectedQuotationId, setSelectedQuotationId] = useState<number | null>(null);
  const [showQuoteBuilder, setShowQuoteBuilder] = useState(true);
  const [quoteSearch, setQuoteSearch] = useState('');
  const [quoteForm, setQuoteForm] = useState({
    customerName: '',
    customerPhone: '',
    originCity: 'HARGEISA',
    destinationCity: 'MOGADISHU',
    itemDescription: 'General Cargo Parcel',
    packagesCount: '1',
    weightKg: '10',
    ratePerKg: '4.50',
    handlingFee: '0',
    otherCharges: '0',
    discountAmount: '0',
    validUntil: new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10),
    notes: '',
  });

  // Voucher override fields (pre-populated from latest receipt or shipment)
  const [voucherMethodOverride, setVoucherMethodOverride] = useState<string>('');
  const [voucherDetailOverride, setVoucherDetailOverride] = useState<string>('');

  useEffect(() => {
    const mode = searchParams.get('mode');
    if (mode === 'quotation' || mode === 'receipt' || mode === 'ticket' || mode === 'delivery' || mode === 'invoice') {
      setDocMode(mode);
    }
  }, [searchParams]);

  const changeDocMode = (mode: DocMode) => {
    setDocMode(mode);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (mode === 'invoice') next.delete('mode');
      else next.set('mode', mode);
      return next;
    });
  };

  const recentQuery = useQuery({
    queryKey: ['shipments', 'invoice-selector'],
    queryFn: () => authFetch<ShipmentsListResponse>('/api/shipments?sheetType=ALL&pageSize=120'),
  });

  useEffect(() => {
    if (!selectedShipmentId && recentQuery.data?.items?.length) {
      onSelectShipmentId(recentQuery.data.items[0].id);
    }
  }, [selectedShipmentId, recentQuery.data, onSelectShipmentId]);

  const detailQuery = useQuery({
    queryKey: ['shipment-detail', selectedShipmentId],
    queryFn: () => authFetch<ShipmentDetailResponse>(`/api/shipments/${selectedShipmentId}`),
    enabled: Boolean(selectedShipmentId),
  });

  const quotationsQuery = useQuery({
    queryKey: ['quotations', quoteSearch],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (quoteSearch.trim()) qs.set('search', quoteSearch.trim());
      return authFetch<{ items: QuotationRecord[]; total: number }>(`/api/quotations?${qs.toString()}`);
    },
  });

  const pricingQuery = useQuery({
    queryKey: ['pricing-rules', 'quote-picker'],
    queryFn: () => authFetch<{ items: PricingRuleRecord[] }>('/api/pricing-rules?activeOnly=true'),
  });

  const quotations = useMemo(() => quotationsQuery.data?.items || [], [quotationsQuery.data?.items]);
  const activeQuotation = useMemo(
    () => quotations.find((q) => q.id === selectedQuotationId) || quotations[0] || null,
    [quotations, selectedQuotationId]
  );

  useEffect(() => {
    if (!selectedQuotationId && quotations.length > 0) {
      setSelectedQuotationId(quotations[0].id);
    }
  }, [selectedQuotationId, quotations]);

  const detail = detailQuery.data;
  const shipment = detail?.shipment;
  const company = detail?.company;
  const docs = detail?.documents;
  const showSomali = docs?.showSomaliLabels ?? true;

  const primaryPhone = company?.phonePrimary || 'LINE 512096 | 063-4100266';
  const whatsappText = company?.whatsapp || 'KU IIBSO 445266 // WHATSAPP 63-7229258';
  const companyHeadline = (company?.companyName || 'GALEYR CARGO').toUpperCase();
  const companySubline =
    company?.tagline || 'TOURS & TRAVEL AGENCY LTD — AIR TICKETS & CARGO';

  const latestPayment = detail?.payments?.[0] || null;
  const latestReceipt = detail?.receipts?.[0] || null;

  const rbacSubject = {
    roleSlug: user.roleSlug,
    status: user.status,
    branchId: user.branchId,
    hasAllBranches: user.hasAllBranches,
    permissions: user.permissions,
  };
  const canPay = hasPermission(rbacSubject, 'payments.create');
  const canCreate = hasPermission(rbacSubject, 'shipments.create');
  const canDelete = hasPermission(rbacSubject, 'shipments.delete');

  const payMutation = useMutation({
    mutationFn: (payload: { id: number; amount: number; method: string }) =>
      authFetch<{ receipt: { receiptNumber: string } }>(`/api/shipments/${payload.id}/payments`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      onToast(`Payment recorded · Official Receipt ${res.receipt.receiptNumber}`);
      setPayOpen(false);
      qc.invalidateQueries({ queryKey: ['shipment-detail', selectedShipmentId] });
      qc.invalidateQueries({ queryKey: ['shipments'] });
      qc.invalidateQueries({ queryKey: ['dashboard-analytics'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Payment failed', true),
  });

  const createQuotationMutation = useMutation({
    mutationFn: () => {
      const w = Math.max(0, Number(quoteForm.weightKg) || 0);
      const r = Math.max(0, Number(quoteForm.ratePerKg) || 0);
      return authFetch<{ quotation: QuotationRecord }>('/api/quotations', {
        method: 'POST',
        body: JSON.stringify({
          shipmentId: shipment?.id || null,
          customerName: quoteForm.customerName.trim(),
          customerPhone: quoteForm.customerPhone.trim(),
          originCity: quoteForm.originCity.trim(),
          destinationCity: quoteForm.destinationCity.trim(),
          itemDescription: quoteForm.itemDescription.trim(),
          packagesCount: Math.max(1, Number(quoteForm.packagesCount) || 1),
          weightKg: w,
          ratePerKg: r,
          shippingFee: w * r,
          handlingFee: Math.max(0, Number(quoteForm.handlingFee) || 0),
          otherCharges: Math.max(0, Number(quoteForm.otherCharges) || 0),
          discountAmount: Math.max(0, Number(quoteForm.discountAmount) || 0),
          validUntil: quoteForm.validUntil,
          status: 'SENT',
          notes: quoteForm.notes.trim(),
        }),
      });
    },
    onSuccess: (res) => {
      onToast(`Quotation ${res.quotation.quotationNumber} created & saved to database`);
      setSelectedQuotationId(res.quotation.id);
      setShowQuoteBuilder(false);
      qc.invalidateQueries({ queryKey: ['quotations'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Failed to create quotation', true),
  });

  const convertQuotationMutation = useMutation({
    mutationFn: (qId: number) =>
      authFetch<{ quotation: QuotationRecord; shipment: { id: number; cargoNumber: string } }>(
        `/api/quotations/${qId}/convert`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        }
      ),
    onSuccess: (res) => {
      onToast(
        `Converted ${res.quotation.quotationNumber} into ALAAB DIRIS ${res.shipment.cargoNumber}`
      );
      qc.invalidateQueries({ queryKey: ['quotations'] });
      qc.invalidateQueries({ queryKey: ['shipments'] });
      qc.invalidateQueries({ queryKey: ['manifests-preview'] });
      onSelectShipmentId(res.shipment.id);
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Conversion failed', true),
  });

  const deleteQuotationMutation = useMutation({
    mutationFn: (qId: number) => authFetch(`/api/quotations/${qId}`, { method: 'DELETE' }),
    onSuccess: () => {
      onToast('Quotation archived');
      setSelectedQuotationId(null);
      qc.invalidateQueries({ queryKey: ['quotations'] });
    },
    onError: (e) => onToast(e instanceof Error ? e.message : 'Delete failed', true),
  });

  const qrCodeTarget = useMemo(() => {
    if (docMode === 'quotation' && activeQuotation) {
      return activeQuotation.quotationNumber;
    }
    if (docMode === 'receipt' && shipment) {
      return latestReceipt?.receiptNumber || detail?.invoice?.invoiceNumber || shipment.cargoNumber;
    }
    if (docMode === 'invoice' && shipment) {
      return detail?.invoice?.invoiceNumber || shipment.cargoNumber;
    }
    return shipment?.cargoNumber || '';
  }, [docMode, activeQuotation, shipment, latestReceipt, detail]);

  useEffect(() => {
    if (!qrCodeTarget) {
      setQrDataUrl('');
      setQrVerifyUrl('');
      return;
    }
    let cancelled = false;
    generateVerifyQrDataUrl(qrCodeTarget, 180).then(({ dataUrl, verifyUrl }) => {
      if (!cancelled) {
        setQrDataUrl(dataUrl);
        setQrVerifyUrl(verifyUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [qrCodeTarget]);

  const quotePreviewTotals = useMemo(() => {
    const shipping =
      (Math.max(0, Number(quoteForm.weightKg) || 0) * Math.max(0, Number(quoteForm.ratePerKg) || 0)) ||
      0;
    const handling = Math.max(0, Number(quoteForm.handlingFee) || 0);
    const other = Math.max(0, Number(quoteForm.otherCharges) || 0);
    const discount = Math.max(0, Number(quoteForm.discountAmount) || 0);
    const total = Math.max(0, shipping + handling + other - discount);
    return { shipping, handling, other, discount, total };
  }, [quoteForm]);

  const handlePrefillFromShipment = () => {
    if (!shipment) return;
    setQuoteForm((prev) => ({
      ...prev,
      customerName: shipment.senderName || shipment.receiverName || '',
      customerPhone: shipment.senderPhone || shipment.receiverPhone || '',
      originCity: shipment.originCity || 'HARGEISA',
      destinationCity: shipment.destinationCity || 'MOGADISHU',
      itemDescription: shipment.itemDescription || 'General Cargo Parcel',
      packagesCount: String(shipment.packagesCount || 1),
      weightKg: String(Number(shipment.totalWeight) || 0),
      ratePerKg: String(Number(shipment.ratePerUnit) || 4.5),
      handlingFee: String(Number(shipment.additionalExpenses) || 0),
      discountAmount: String(Number(shipment.discountAmount) || 0),
      notes: shipment.notes || '',
    }));
    setShowQuoteBuilder(true);
    onToast(`Loaded ${shipment.cargoNumber} details into Quote Builder`);
  };

  const handleDownloadPdf = async () => {
    const logoUrl = await loadRasterDataUrl('/galeyr-logo.png', 200);
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

    if (docMode === 'receipt') {
      if (!shipment) return;
      const stampUrl = await loadRasterDataUrl('/galeyr-stamp.svg', 260);
      const rctNo = latestReceipt?.receiptNumber || detail?.invoice?.invoiceNumber || shipment.cargoNumber;
      const rctDate = formatBannerDateDMY(
        latestReceipt?.receiptDate?.slice(0, 10) || shipment.shipmentDate || shipment.createdAt.slice(0, 10)
      );
      const payer =
        latestReceipt?.payerName || shipment.senderName || shipment.receiverName || '—';
      const paidVal = Number(latestReceipt?.amount || shipment.amountPaid || shipment.totalAmount || 0);
      const methodRaw = (
        voucherMethodOverride ||
        latestReceipt?.paymentMethod ||
        latestPayment?.method ||
        'ZAAD'
      ).toUpperCase();
      const descText =
        voucherDetailOverride ||
        `${shipment.itemDescription || 'CARGO SHIPMENT'} (${shipment.cargoNumber})`;

      pdf.setDrawColor(15, 41, 74);
      pdf.setLineWidth(0.7);
      pdf.roundedRect(10, 12, 190, 126, 4, 4);

      if (logoUrl) {
        pdf.addImage(logoUrl, 'PNG', 15, 17, 20, 20);
      }
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(14);
      pdf.setTextColor(15, 41, 74);
      pdf.text(companyHeadline, 39, 23);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
      pdf.text('TOURS & TRAVEL AGENCY LTD', 39, 28);
      pdf.text('— Air Tickets & Cargo —', 39, 33);

      pdf.setDrawColor(210, 215, 225);
      pdf.line(118, 17, 118, 37);
      pdf.setFontSize(8);
      pdf.setFont('helvetica', 'bold');
      pdf.text(`Tel: ${primaryPhone}`, 122, 22);
      pdf.text(`Ku iibso (WhatsApp):`, 122, 27);
      pdf.setFont('helvetica', 'normal');
      pdf.text(whatsappText, 122, 32);

      // Date box, RECEIPT / VOUCHER badge, No. box
      pdf.setDrawColor(15, 41, 74);
      pdf.setLineWidth(0.4);
      pdf.roundedRect(15, 42, 48, 11, 2, 2);
      pdf.setFontSize(8.5);
      pdf.setFont('helvetica', 'bold');
      pdf.text(`Date:  ${rctDate}`, 18, 49);

      pdf.setFillColor(15, 41, 74);
      pdf.rect(72, 42, 66, 11, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFontSize(11);
      pdf.text('RECEIPT / VOUCHER', 105, 49.5, { align: 'center' });

      pdf.setTextColor(15, 41, 74);
      pdf.roundedRect(146, 42, 49, 11, 2, 2);
      pdf.setFontSize(8.5);
      pdf.text(`No.  ${rctNo}`, 149, 49);

      // Inner voucher box
      pdf.roundedRect(15, 58, 180, 75, 3, 3);
      pdf.setFontSize(9.5);
      pdf.setFont('helvetica', 'bold');
      pdf.text('Waxa laga qabtay Mr/Mrs:', 20, 67);
      pdf.setFont('helvetica', 'normal');
      pdf.text(payer, 68, 67);
      pdf.line(68, 68.5, 188, 68.5);

      pdf.setFont('helvetica', 'bold');
      pdf.text('Lacag dhan US$', 20, 78);
      pdf.roundedRect(62, 72, 126, 9, 1.5, 1.5);
      pdf.setFontSize(11);
      pdf.text(`$ ${paidVal.toFixed(2)}`, 66, 78.2);

      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(8.5);
      pdf.setTextColor(80, 90, 105);
      pdf.text(numberToUsdWords(paidVal), 20, 87);

      pdf.setTextColor(15, 41, 74);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9.5);
      pdf.text('Faah faahin:', 20, 96);
      pdf.setFont('helvetica', 'normal');
      pdf.text(descText.slice(0, 75), 48, 96);
      pdf.line(48, 97.5, 188, 97.5);

      pdf.setFont('helvetica', 'bold');
      pdf.text('Payment mode:', 20, 106);
      const modes = [
        { label: 'by zaad', active: methodRaw.includes('ZAAD') },
        { label: 'by cash', active: methodRaw.includes('CASH') },
        { label: 'by edahab', active: methodRaw.includes('EDAHAB') },
        { label: 'by cheque', active: methodRaw.includes('CHEQUE') },
      ];
      let mx = 52;
      for (const m of modes) {
        pdf.rect(mx, 102.5, 3.8, 3.8);
        if (m.active) {
          pdf.text('X', mx + 0.7, 105.7);
        }
        pdf.text(m.label, mx + 5.5, 106);
        mx += 28;
      }

      pdf.text('Saxeexa L. qaataha:', 20, 117);
      pdf.line(58, 118, 132, 118);
      pdf.text('Saxeexa L. bixiyaha:', 20, 126);
      pdf.line(58, 127, 132, 127);

      if (qrDataUrl) {
        pdf.addImage(qrDataUrl, 'PNG', 132, 108, 21, 21);
        pdf.setFontSize(6.5);
        pdf.setTextColor(80, 90, 105);
        pdf.text('Scan to verify', 142.5, 131.5, { align: 'center' });
      }
      if (stampUrl) {
        pdf.addImage(stampUrl, 'PNG', 156, 104, 34, 34);
      }

      pdf.save(`GALEYR-RECEIPT-VOUCHER-${rctNo}.pdf`);
      return;
    }

    if (docMode === 'quotation' && activeQuotation) {
      const totalAmt = Number(activeQuotation.totalAmount);
      // Top gold accent
      pdf.setFillColor(15, 41, 74);
      pdf.rect(0, 0, 105, 3, 'F');
      pdf.setFillColor(201, 154, 46);
      pdf.rect(105, 0, 105, 3, 'F');

      if (logoUrl) pdf.addImage(logoUrl, 'PNG', 14, 10, 20, 20);
      pdf.setTextColor(15, 41, 74);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(14);
      pdf.text(companyHeadline, 38, 15);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
      pdf.setTextColor(90, 100, 115);
      pdf.text(companySubline, 38, 20);
      pdf.text(`Tel: ${primaryPhone}`, 38, 25);
      pdf.text(`WhatsApp: ${whatsappText}`, 38, 29.5);

      pdf.setTextColor(15, 41, 74);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(22);
      pdf.text('QUOTATION', 196, 18, { align: 'right' });
      pdf.setFontSize(10);
      pdf.setFont('helvetica', 'normal');
      pdf.text(activeQuotation.quotationNumber, 196, 24, { align: 'right' });
      pdf.text(`Date: ${formatBannerDateDMY(activeQuotation.createdAt.slice(0, 10))}`, 196, 29.5, { align: 'right' });

      pdf.setDrawColor(201, 154, 46);
      pdf.setLineWidth(0.7);
      pdf.line(14, 35, 196, 35);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.5);
      pdf.setTextColor(180, 130, 30);
      pdf.text('QUOTED FOR', 14, 43);
      pdf.text('SHIPMENT SUMMARY', 120, 43);

      pdf.setTextColor(15, 25, 40);
      pdf.setFontSize(10);
      pdf.text(activeQuotation.customerName, 14, 49);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.text(`Phone: ${activeQuotation.customerPhone || '—'}`, 14, 54.5);
      pdf.text(`Valid Until: ${formatBannerDateDMY(activeQuotation.validUntil)}`, 14, 60);

      pdf.text(`Route: ${activeQuotation.originCity} -> ${activeQuotation.destinationCity}`, 120, 49);
      pdf.text(
        `Weight: ${Number(activeQuotation.weightKg).toFixed(2)} KG (${activeQuotation.packagesCount} pcs)`,
        120,
        54.5
      );
      pdf.text(`Status: ${activeQuotation.status}`, 120, 60);

      // Navy Table Header
      pdf.setFillColor(15, 41, 74);
      pdf.rect(14, 68, 182, 9, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9);
      pdf.text('DESCRIPTION', 18, 74);
      pdf.text('AMOUNT', 192, 74, { align: 'right' });

      const rows: Array<[string, number]> = [
        [`Shipping Fee (${Number(activeQuotation.weightKg).toFixed(2)} KG x $${Number(activeQuotation.ratePerKg).toFixed(2)}/KG)`, Number(activeQuotation.shippingFee)],
        ['Handling & Processing Fee', Number(activeQuotation.handlingFee)],
        ['Customs / Other Charges', Number(activeQuotation.otherCharges)],
        ['Discount', -Number(activeQuotation.discountAmount)],
      ];
      let y = 84;
      pdf.setTextColor(25, 35, 50);
      pdf.setFont('helvetica', 'normal');
      for (const [label, amt] of rows) {
        pdf.text(label, 18, y);
        pdf.text(amt < 0 ? `-$${Math.abs(amt).toFixed(2)}` : `$${amt.toFixed(2)}`, 192, y, {
          align: 'right',
        });
        pdf.setDrawColor(230, 235, 242);
        pdf.line(14, y + 3, 196, y + 3);
        y += 10;
      }

      pdf.setDrawColor(15, 41, 74);
      pdf.setLineWidth(0.5);
      pdf.line(110, y + 3, 196, y + 3);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(12);
      pdf.text('Estimated Total', 112, y + 10);
      pdf.text(`$${totalAmt.toFixed(2)}`, 192, y + 10, { align: 'right' });

      pdf.setFont('helvetica', 'italic');
      pdf.setFontSize(8.5);
      pdf.setTextColor(90, 100, 115);
      pdf.text(numberToUsdWords(totalAmt), 14, y + 20);

      if (qrDataUrl) pdf.addImage(qrDataUrl, 'PNG', 93, y + 28, 24, 24);

      pdf.setFillColor(15, 41, 74);
      pdf.rect(14, 265, 182, 10, 'F');
      pdf.setTextColor(255, 255, 255);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.5);
      pdf.text('Safe Travel, Great Experience   |   Your Journey, Our Priority', 105, 271.5, {
        align: 'center',
      });

      pdf.save(`GALEYR-QUOTATION-${activeQuotation.quotationNumber}.pdf`);
      return;
    }

    if (!shipment) return;

    const invNumber = detail?.invoice?.invoiceNumber || shipment.cargoNumber;
    const totalVal = Number(shipment.totalAmount);
    const paidVal = Number(shipment.amountPaid);
    const balVal = Number(shipment.balanceDue);
    const shippingVal = Number(shipment.shippingCharge || shipment.totalAmount);
    const handlingVal = Number(shipment.additionalExpenses || 0);

    // Corporate Invoice / Ticket / Delivery PDF matching design
    pdf.setFillColor(15, 41, 74);
    pdf.rect(0, 0, 105, 3, 'F');
    pdf.setFillColor(201, 154, 46);
    pdf.rect(105, 0, 105, 3, 'F');

    if (logoUrl) pdf.addImage(logoUrl, 'PNG', 14, 10, 20, 20);
    pdf.setTextColor(15, 41, 74);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(14);
    pdf.text(companyHeadline, 38, 15);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(90, 100, 115);
    pdf.text(companySubline, 38, 20);
    pdf.text(`Tel: ${primaryPhone}`, 38, 25);
    pdf.text(`WhatsApp: ${whatsappText}`, 38, 29.5);

    const docHeadline =
      docMode === 'ticket'
        ? 'CARGO TICKET'
        : docMode === 'delivery'
        ? 'DELIVERY SLIP'
        : 'INVOICE';
    pdf.setTextColor(15, 41, 74);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(22);
    pdf.text(docHeadline, 196, 18, { align: 'right' });
    pdf.setFontSize(10);
    pdf.setFont('helvetica', 'normal');
    pdf.text(invNumber, 196, 24, { align: 'right' });
    pdf.text(`Date: ${formatBannerDateDMY(shipment.shipmentDate || shipment.createdAt.slice(0, 10))}`, 196, 29.5, {
      align: 'right',
    });

    pdf.setDrawColor(201, 154, 46);
    pdf.setLineWidth(0.7);
    pdf.line(14, 35, 196, 35);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(180, 130, 30);
    pdf.text('BILLED TO', 14, 43);
    pdf.text('PAYMENT DETAILS', 120, 43);

    pdf.setTextColor(15, 25, 40);
    pdf.setFontSize(10);
    pdf.text(shipment.senderName || shipment.receiverName || 'GALEYR', 14, 49);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.text(`Cargo Ref: ${shipment.cargoNumber}`, 14, 54.5);
    pdf.text(
      `Route: ${shipment.originCity || '—'} -> ${shipment.destinationCity || '—'}`,
      14,
      60
    );

    pdf.text(`Method: ${latestPayment?.method || (shipment.isFree ? 'FREE' : 'CASH / ZAAD')}`, 120, 49);
    pdf.text(
      `Payment Date: ${formatBannerDateDMY(
        latestPayment?.paidAt?.slice(0, 10) || shipment.shipmentDate || shipment.createdAt.slice(0, 10)
      )}`,
      120,
      54.5
    );
    pdf.text(`Receiver: ${shipment.receiverName || '—'} (${shipment.receiverPhone || '—'})`, 120, 60);

    pdf.setFillColor(15, 41, 74);
    pdf.rect(14, 68, 182, 9, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.text('DESCRIPTION', 18, 74);
    pdf.text('AMOUNT', 192, 74, { align: 'right' });

    const rows: Array<[string, string]> = [
      ['Shipping Fee', shipment.isFree ? 'FREE' : `$${shippingVal.toFixed(2)}`],
      ['Weight-Based Fee', `$${(Number(shipment.totalWeight) * Number(shipment.ratePerUnit || 0)).toFixed(2)}`],
      ['Handling / Volume Fee', `$${handlingVal.toFixed(2)}`],
      ['Customs / Other Charges', `$0.00`],
    ];
    let y = 84;
    pdf.setTextColor(25, 35, 50);
    pdf.setFont('helvetica', 'normal');
    for (const [desc, val] of rows) {
      pdf.text(desc, 18, y);
      pdf.text(val, 192, y, { align: 'right' });
      pdf.setDrawColor(230, 235, 242);
      pdf.line(14, y + 3, 196, y + 3);
      y += 10;
    }

    pdf.setDrawColor(15, 41, 74);
    pdf.setLineWidth(0.5);
    pdf.line(105, y + 3, 196, y + 3);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.text('Total', 108, y + 10);
    pdf.text(shipment.isFree ? 'FREE' : `$${totalVal.toFixed(2)}`, 192, y + 10, { align: 'right' });

    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 118, 78);
    pdf.text('Amount Paid', 108, y + 17);
    pdf.text(`$${paidVal.toFixed(2)}`, 192, y + 17, { align: 'right' });

    pdf.setFontSize(10.5);
    pdf.setTextColor(balVal > 0 && !shipment.isFree ? 185 : 15, balVal > 0 && !shipment.isFree ? 28 : 118, balVal > 0 && !shipment.isFree ? 28 : 78);
    pdf.text('Balance Due', 108, y + 24);
    pdf.text(
      shipment.isFree
        ? 'FREE'
        : balVal > 0
        ? `UNPAID — $${balVal.toFixed(2)}`
        : 'PAID — $0.00',
      192,
      y + 24,
      { align: 'right' }
    );

    pdf.setTextColor(90, 100, 115);
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(8.5);
    pdf.text(shipment.isFree ? 'Zero US Dollars (FREE Partner Settlement)' : numberToUsdWords(totalVal), 14, y + 33);

    // Notes + QR + Signature
    pdf.setTextColor(15, 41, 74);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.text('NOTES', 14, y + 46);
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(80, 90, 105);
    pdf.text(
      `${shipment.itemDescription || 'CARGO'} ${Number(shipment.totalWeight).toFixed(1)} KGS`,
      14,
      y + 52
    );

    if (qrDataUrl) {
      pdf.addImage(qrDataUrl, 'PNG', 93, y + 41, 24, 24);
      pdf.setFontSize(7.5);
      pdf.text('Scan to verify', 105, y + 68, { align: 'center' });
    }

    pdf.setDrawColor(40, 50, 70);
    pdf.line(142, y + 57, 196, y + 57);
    pdf.setFontSize(8);
    pdf.text('Authorized Signature', 169, y + 62, { align: 'center' });

    pdf.setFillColor(15, 41, 74);
    pdf.rect(14, 265, 182, 10, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.text('Safe Travel, Great Experience   |   Your Journey, Our Priority', 105, 271.5, {
      align: 'center',
    });

    pdf.save(`GALEYR-${docMode.toUpperCase()}-${shipment.cargoNumber}.pdf`);
  };

  const handleQuickLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const q = lookupInput.trim().toUpperCase();
    if (!q) return;
    const match = recentQuery.data?.items.find((s) => s.cargoNumber.toUpperCase() === q);
    if (match) {
      onSelectShipmentId(match.id);
    } else {
      authFetch<ShipmentDetailResponse>(`/api/shipments/${encodeURIComponent(q)}`)
        .then((res) => onSelectShipmentId(res.shipment.id))
        .catch(() => onToast(`No invoice found for ${q}`, true));
    }
  };

  // Compute displayed receipt/voucher values
  const voucherNo =
    latestReceipt?.receiptNumber || detail?.invoice?.invoiceNumber || shipment?.cargoNumber || '000001';
  const voucherDate = formatBannerDateDMY(
    latestReceipt?.receiptDate?.slice(0, 10) ||
      shipment?.shipmentDate ||
      shipment?.createdAt?.slice(0, 10) ||
      new Date().toISOString().slice(0, 10)
  );
  const voucherPayer =
    latestReceipt?.payerName || shipment?.senderName || shipment?.receiverName || 'GALEYR CUSTOMER';
  const voucherAmount = Number(
    latestReceipt?.amount || shipment?.amountPaid || shipment?.totalAmount || 0
  );
  const voucherMethod = (
    voucherMethodOverride ||
    latestReceipt?.paymentMethod ||
    latestPayment?.method ||
    'ZAAD'
  ).toUpperCase();
  const voucherDesc =
    voucherDetailOverride ||
    (shipment
      ? `${shipment.itemDescription || 'CARGO SHIPMENT'} — ${shipment.cargoNumber} (${shipment.originCity} -> ${shipment.destinationCity})`
      : '');

  return (
    <div className="space-y-4">
      {/* Control Bar */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <select
            aria-label="Select shipment for document"
            value={selectedShipmentId ?? ''}
            onChange={(e) => onSelectShipmentId(Number(e.target.value))}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono min-w-[230px]"
          >
            {(recentQuery.data?.items || []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.cargoNumber} — {item.receiverName || item.senderName} ({item.destinationCity || 'HUB'})
              </option>
            ))}
          </select>

          <form onSubmit={handleQuickLookup} className="flex items-center gap-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="Jump to CRG- or GTC-"
                className="pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs w-44"
              />
            </div>
            <button
              type="submit"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Load
            </button>
          </form>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => changeDocMode('invoice')}
              className={`px-2.5 py-1.5 rounded-md ${
                docMode === 'invoice'
                  ? 'bg-[#0F294A] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Invoice
            </button>
            <button
              type="button"
              onClick={() => changeDocMode('quotation')}
              className={`px-2.5 py-1.5 rounded-md inline-flex items-center gap-1 ${
                docMode === 'quotation'
                  ? 'bg-[#0F294A] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <FilePlus2 className="w-3 h-3" />
              <span>Quotation</span>
            </button>
            <button
              type="button"
              onClick={() => changeDocMode('receipt')}
              className={`px-2.5 py-1.5 rounded-md inline-flex items-center gap-1 ${
                docMode === 'receipt'
                  ? 'bg-[#0F294A] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <ReceiptIcon className="w-3 h-3" />
              <span>Receipt / Voucher</span>
            </button>
            <button
              type="button"
              onClick={() => changeDocMode('ticket')}
              className={`px-2.5 py-1.5 rounded-md inline-flex items-center gap-1 ${
                docMode === 'ticket'
                  ? 'bg-[#0F294A] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <QrCode className="w-3 h-3" />
              <span>Ticket + QR</span>
            </button>
            <button
              type="button"
              onClick={() => changeDocMode('delivery')}
              className={`px-2.5 py-1.5 rounded-md ${
                docMode === 'delivery'
                  ? 'bg-[#0F294A] text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Delivery Slip
            </button>
          </div>

          {docMode !== 'quotation' && shipment && Number(shipment.balanceDue) > 0 && canPay && (
            <button
              type="button"
              onClick={() => {
                setPayAmount(String(Number(shipment.balanceDue)));
                setPayOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0F294A] text-xs font-bold"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>Collect Payment</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={docMode === 'quotation' ? !activeQuotation : !shipment}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save PDF</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={docMode === 'quotation' ? !activeQuotation : !shipment}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-bold shadow-xs"
          >
            <Printer className="w-4 h-4" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {/* QUOTATION MODE: Quote Builder + Saved Quotations + Live GALEYR Quotation Preview */}
      {docMode === 'quotation' && (
        <div className="space-y-4">
          <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-[#0F294A] dark:text-white uppercase">
                  Quotations Workspace (QTN-) · Convert Quotes to ALAAB DIRIS
                </h2>
                <p className="text-[11px] text-slate-500">
                  Create official GALEYR price quotations in PostgreSQL and convert accepted quotes directly into live ALAAB DIRIS shipments.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {shipment && (
                  <button
                    type="button"
                    onClick={handlePrefillFromShipment}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Prefill from {shipment.cargoNumber}
                  </button>
                )}
                {canCreate && (
                  <button
                    type="button"
                    onClick={() => setShowQuoteBuilder((v) => !v)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0F294A] text-xs font-extrabold"
                  >
                    {showQuoteBuilder ? 'Hide Quote Form' : '+ New Quotation'}
                  </button>
                )}
              </div>
            </div>

            {showQuoteBuilder && canCreate && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  createQuotationMutation.mutate();
                }}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Customer / Company *</label>
                    <input
                      required
                      value={quoteForm.customerName}
                      onChange={(e) => setQuoteForm({ ...quoteForm, customerName: e.target.value })}
                      placeholder="Sagal Trading /Hodan..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Customer Phone</label>
                    <input
                      value={quoteForm.customerPhone}
                      onChange={(e) => setQuoteForm({ ...quoteForm, customerPhone: e.target.value })}
                      placeholder="063..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Origin City</label>
                    <input
                      list="quote-cities"
                      value={quoteForm.originCity}
                      onChange={(e) => setQuoteForm({ ...quoteForm, originCity: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Destination City *</label>
                    <input
                      required
                      list="quote-cities"
                      value={quoteForm.destinationCity}
                      onChange={(e) =>
                        setQuoteForm({ ...quoteForm, destinationCity: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 uppercase"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold mb-1">Goods Description *</label>
                    <input
                      required
                      value={quoteForm.itemDescription}
                      onChange={(e) =>
                        setQuoteForm({ ...quoteForm, itemDescription: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Apply Tariff Rule</label>
                    <select
                      onChange={(e) => {
                        const r = (pricingQuery.data?.items || []).find(
                          (item) => String(item.id) === e.target.value
                        );
                        if (!r) return;
                        setQuoteForm((prev) => ({
                          ...prev,
                          destinationCity: r.destination,
                          ratePerKg: String(Number(r.unitRate)),
                          handlingFee: String(Number(r.handlingFee)),
                        }));
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="">Manual Quote Rate</option>
                      {(pricingQuery.data?.items || []).map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.destination} · {r.itemCategory} (${Number(r.unitRate).toFixed(2)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Valid Until</label>
                    <input
                      type="date"
                      value={quoteForm.validUntil}
                      onChange={(e) => setQuoteForm({ ...quoteForm, validUntil: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Packages</label>
                    <input
                      type="number"
                      min="1"
                      value={quoteForm.packagesCount}
                      onChange={(e) =>
                        setQuoteForm({ ...quoteForm, packagesCount: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Weight (KG)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={quoteForm.weightKg}
                      onChange={(e) => setQuoteForm({ ...quoteForm, weightKg: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Rate / KG ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={quoteForm.ratePerKg}
                      onChange={(e) => setQuoteForm({ ...quoteForm, ratePerKg: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="block font-semibold mb-1">Handl $</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={quoteForm.handlingFee}
                        onChange={(e) =>
                          setQuoteForm({ ...quoteForm, handlingFee: e.target.value })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Other $</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={quoteForm.otherCharges}
                        onChange={(e) =>
                          setQuoteForm({ ...quoteForm, otherCharges: e.target.value })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">Disc $</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={quoteForm.discountAmount}
                        onChange={(e) =>
                          setQuoteForm({ ...quoteForm, discountAmount: e.target.value })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="font-mono font-bold text-[#0F294A] dark:text-amber-300">
                    Estimated Total: ${quotePreviewTotals.total.toFixed(2)} (
                    {numberToUsdWords(quotePreviewTotals.total)})
                  </div>
                  <button
                    type="submit"
                    disabled={createQuotationMutation.isPending}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white font-bold"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {createQuotationMutation.isPending ? 'Saving...' : 'Save Quotation (QTN-)'}
                    </span>
                  </button>
                </div>
              </form>
            )}

            <datalist id="quote-cities">
              {KNOWN_CITIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>

            {/* Saved Quotations Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <input
                  value={quoteSearch}
                  onChange={(e) => setQuoteSearch(e.target.value)}
                  placeholder="Filter quotations by QTN-, customer, or destination..."
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 w-72"
                />
                <span className="text-slate-500">
                  Saved Quotes: <strong className="font-mono">{quotations.length}</strong>
                </span>
              </div>
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg max-h-48">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-100 dark:bg-slate-800 text-left uppercase">
                    <tr>
                      <th className="p-2">Quote #</th>
                      <th className="p-2">Customer</th>
                      <th className="p-2">Route</th>
                      <th className="p-2 text-right">Weight</th>
                      <th className="p-2 text-right">Total</th>
                      <th className="p-2">Valid Until</th>
                      <th className="p-2">Status</th>
                      <th className="p-2 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {quotations.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-4 text-center text-slate-500">
                          No saved quotations yet. Use the form above to generate QTN- quotes.
                        </td>
                      </tr>
                    ) : (
                      quotations.map((q) => (
                        <tr
                          key={q.id}
                          onClick={() => setSelectedQuotationId(q.id)}
                          className={`cursor-pointer ${
                            activeQuotation?.id === q.id
                              ? 'bg-sky-50 dark:bg-sky-950/30 font-semibold'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="p-2 font-mono font-bold text-[#0F294A] dark:text-amber-300">
                            {q.quotationNumber}
                          </td>
                          <td className="p-2">{q.customerName}</td>
                          <td className="p-2 font-mono">
                            {q.originCity} → {q.destinationCity}
                          </td>
                          <td className="p-2 text-right font-mono">{Number(q.weightKg).toFixed(1)} KG</td>
                          <td className="p-2 text-right font-mono font-bold">
                            ${Number(q.totalAmount).toFixed(2)}
                          </td>
                          <td className="p-2 font-mono">{q.validUntil}</td>
                          <td className="p-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                q.status === 'CONVERTED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {q.status}
                            </span>
                          </td>
                          <td className="p-2 text-center">
                            <div className="inline-flex items-center gap-1.5">
                              {!q.convertedShipmentId && canCreate && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    convertQuotationMutation.mutate(q.id);
                                  }}
                                  disabled={convertQuotationMutation.isPending}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold"
                                >
                                  <ArrowRightCircle className="w-3 h-3" />
                                  <span>Convert to ALAAB DIRIS</span>
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    deleteQuotationMutation.mutate(q.id);
                                  }}
                                  className="p-1 rounded text-rose-600 hover:bg-rose-100"
                                >
                                  <Trash2 className="w-3 h-3" />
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
          </div>

          {/* Printable QUOTATION Template (Matches GALEYR Corporate Design) */}
          {activeQuotation ? (
            <div className="bg-white text-slate-900 border border-slate-300 rounded-xl shadow-md max-w-3xl mx-auto overflow-hidden">
              <div className="h-1.5 bg-gradient-to-r from-[#0F294A] via-[#C99A2E] to-[#C99A2E]" />
              <div className="p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b-2 border-[#C99A2E]">
                  <div className="flex items-start gap-3.5">
                    <img
                      src="/galeyr-logo.png"
                      alt="GALEYR Official Logo"
                      className="w-16 h-16 rounded-full object-contain shrink-0"
                    />
                    <div>
                      <h2 className="text-xl font-black tracking-tight text-[#0F294A] uppercase">
                        {companyHeadline}
                      </h2>
                      <div className="text-xs text-slate-600 font-medium">{companySubline}</div>
                      <div className="text-[11px] text-slate-600 mt-1 space-y-0.5">
                        <div>Tel: {primaryPhone}</div>
                        <div>WhatsApp: {whatsappText}</div>
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl sm:text-3xl font-black tracking-wider text-[#0F294A]">
                      QUOTATION
                    </div>
                    <div className="font-mono text-xs font-bold text-slate-600 mt-1">
                      {activeQuotation.quotationNumber}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Date: {formatBannerDateDMY(activeQuotation.createdAt.slice(0, 10))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs">
                  <div className="space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#C99A2E]">
                      QUOTED TO
                    </div>
                    <div className="font-black text-sm text-slate-900">
                      {activeQuotation.customerName}
                    </div>
                    <div className="text-slate-600">
                      Phone: <span className="font-mono">{activeQuotation.customerPhone || '—'}</span>
                    </div>
                    <div className="text-slate-600">
                      Valid Until: <span className="font-mono">{formatBannerDateDMY(activeQuotation.validUntil)}</span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#C99A2E]">
                      SHIPMENT ESTIMATE
                    </div>
                    <div>
                      Route:{' '}
                      <strong className="font-mono">
                        {activeQuotation.originCity} → {activeQuotation.destinationCity}
                      </strong>
                    </div>
                    <div>
                      Packages &amp; Weight:{' '}
                      <strong>
                        {activeQuotation.packagesCount} pcs · {Number(activeQuotation.weightKg).toFixed(2)} KG
                      </strong>
                    </div>
                    <div>
                      Status: <strong className="uppercase">{activeQuotation.status}</strong>
                    </div>
                  </div>
                </div>

                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#0F294A] text-white uppercase tracking-wide">
                      <th className="px-4 py-2.5 text-left">DESCRIPTION</th>
                      <th className="px-4 py-2.5 text-right">AMOUNT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 border-b border-slate-200">
                    <tr>
                      <td className="px-4 py-3">
                        Shipping Fee ({Number(activeQuotation.weightKg).toFixed(2)} KG × $
                        {Number(activeQuotation.ratePerKg).toFixed(2)}/KG)
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        ${Number(activeQuotation.shippingFee).toFixed(2)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">Handling &amp; Packaging Fee</td>
                      <td className="px-4 py-3 text-right font-mono">
                        ${Number(activeQuotation.handlingFee).toFixed(2)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">Customs / Other Charges</td>
                      <td className="px-4 py-3 text-right font-mono">
                        ${Number(activeQuotation.otherCharges).toFixed(2)}
                      </td>
                    </tr>
                    {Number(activeQuotation.discountAmount) > 0 && (
                      <tr>
                        <td className="px-4 py-3 text-emerald-700">Customer Discount</td>
                        <td className="px-4 py-3 text-right font-mono text-emerald-700">
                          -${Number(activeQuotation.discountAmount).toFixed(2)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>

                <div className="flex justify-end">
                  <div className="w-full sm:w-80 border-t-2 border-[#0F294A] pt-3 space-y-1.5 text-xs">
                    <div className="flex justify-between text-base font-black text-[#0F294A]">
                      <span>Estimated Total</span>
                      <span className="font-mono">${Number(activeQuotation.totalAmount).toFixed(2)}</span>
                    </div>
                  </div>
                </div>

                <div className="text-xs italic text-slate-500">
                  {numberToUsdWords(Number(activeQuotation.totalAmount))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end pt-4">
                  <div className="text-xs">
                    <div className="font-extrabold uppercase text-[#0F294A] mb-1">NOTES</div>
                    <div className="text-slate-600">
                      {activeQuotation.itemDescription}
                      {activeQuotation.notes ? ` · ${activeQuotation.notes}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-col items-center">
                    {qrDataUrl && (
                      <Link
                        to={`/verify/${encodeURIComponent(activeQuotation.quotationNumber)}`}
                        title={qrVerifyUrl}
                        className="group inline-flex flex-col items-center"
                      >
                        <img
                          src={qrDataUrl}
                          alt={`Quotation QR ${activeQuotation.quotationNumber}`}
                          className="w-20 h-20 border border-slate-200 p-1 bg-white group-hover:border-[#0B6E5B]"
                        />
                        <span className="text-[10px] text-slate-500 mt-0.5 inline-flex items-center gap-1 group-hover:text-[#0B6E5B]">
                          <span>Scan to verify</span>
                          <ExternalLink className="no-print w-2.5 h-2.5" />
                        </span>
                      </Link>
                    )}
                  </div>
                  <div className="text-center">
                    <div className="border-t border-slate-700 pt-1 text-xs text-slate-600">
                      Authorized Signature
                    </div>
                  </div>
                </div>

                <div className="bg-[#0F294A] text-white rounded-lg px-5 py-2.5 flex flex-wrap items-center justify-center gap-6 text-[11px] font-bold">
                  <span>Safe Travel, Great Experience</span>
                  <span>•</span>
                  <span>Your Journey, Our Priority</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
              Create your first quotation above to preview and print it.
            </div>
          )}
        </div>
      )}

      {/* RECEIPT / VOUCHER MODE (Matching Voucher Reference Screenshot) */}
      {docMode === 'receipt' && (
        <div className="space-y-4">
          {!shipment ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
              Select a shipment to render its official Receipt / Voucher.
            </div>
          ) : (
            <>
              <div className="no-print bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center gap-3 text-xs max-w-3xl mx-auto">
                <span className="font-bold text-[#0F294A] dark:text-amber-300">Voucher Options:</span>
                <select
                  aria-label="Voucher Payment Mode"
                  value={voucherMethodOverride}
                  onChange={(e) => setVoucherMethodOverride(e.target.value)}
                  className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">Auto ({latestReceipt?.paymentMethod || latestPayment?.method || 'ZAAD'})</option>
                  <option value="ZAAD">by zaad</option>
                  <option value="CASH">by cash</option>
                  <option value="EDAHAB">by edahab</option>
                  <option value="CHEQUE">by cheque</option>
                </select>
                <input
                  value={voucherDetailOverride}
                  onChange={(e) => setVoucherDetailOverride(e.target.value)}
                  placeholder="Optional custom Faah faahin / detail line..."
                  className="flex-1 min-w-[220px] px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="bg-white text-slate-900 border-2 border-[#0F294A] rounded-2xl shadow-md max-w-3xl mx-auto p-6 sm:p-8 space-y-5 relative overflow-hidden">
                {/* Header matching Screenshot 4 */}
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <img
                      src="/galeyr-logo.png"
                      alt="GALEYR Official Logo"
                      className="w-16 h-16 rounded-full object-contain shrink-0"
                    />
                    <div>
                      <h2 className="text-xl sm:text-2xl font-black tracking-tight text-[#0F294A] uppercase">
                        {companyHeadline}
                      </h2>
                      <div className="text-xs font-bold text-[#0F294A]">TOURS &amp; TRAVEL AGENCY LTD</div>
                      <div className="text-[11px] italic text-slate-600">— Air Tickets &amp; Cargo —</div>
                    </div>
                  </div>
                  <div className="border-l border-slate-200 pl-4 text-xs space-y-1 text-[#0F294A]">
                    <div className="font-bold">Tel: {primaryPhone}</div>
                    <div>
                      <span className="font-bold">Ku iibso (WhatsApp):</span> {whatsappText}
                    </div>
                  </div>
                </div>

                {/* Date / Slanted RECEIPT / VOUCHER Badge / No. */}
                <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-3">
                  <div className="sm:col-span-4 border border-[#0F294A] rounded-lg px-3 py-2 flex items-center gap-2 text-xs">
                    <span className="font-bold text-[#0F294A]">Date:</span>
                    <span className="font-mono border-b border-dotted border-slate-400 flex-1">
                      {voucherDate}
                    </span>
                  </div>
                  <div className="sm:col-span-4 flex justify-center">
                    <div
                      className="bg-[#0F294A] text-white px-5 py-1.5 font-black text-center text-xs sm:text-sm tracking-wider uppercase shadow-xs"
                      style={{ transform: 'skewX(-12deg)' }}
                    >
                      <div style={{ transform: 'skewX(12deg)' }}>RECEIPT / VOUCHER</div>
                    </div>
                  </div>
                  <div className="sm:col-span-4 border border-[#0F294A] rounded-lg px-3 py-2 flex items-center gap-2 text-xs">
                    <span className="font-bold text-[#0F294A]">No.</span>
                    <span className="font-mono font-bold border-b border-dotted border-slate-400 flex-1">
                      {voucherNo}
                    </span>
                  </div>
                </div>

                {/* Main Voucher Form Box with Official Stamp */}
                <div className="border border-[#0F294A] rounded-xl p-5 space-y-4 relative min-h-[250px]">
                  <div className="flex items-baseline gap-2 text-xs sm:text-sm">
                    <span className="font-bold text-[#0F294A] whitespace-nowrap">
                      Waxa laga qabtay Mr/Mrs:
                    </span>
                    <span className="border-b border-dotted border-slate-500 flex-1 font-semibold uppercase tracking-wide pb-0.5">
                      {voucherPayer}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-xs sm:text-sm font-semibold text-slate-700">Lacag dhan US$</span>
                    <div className="flex-1 min-w-[200px] border border-[#0F294A] rounded-lg px-4 py-1.5 font-mono text-base font-black text-[#0F294A]">
                      $ {voucherAmount.toFixed(2)}
                    </div>
                  </div>

                  <div className="text-xs italic text-slate-500">
                    {numberToUsdWords(voucherAmount)}
                  </div>

                  <div className="flex items-baseline gap-2 text-xs sm:text-sm">
                    <span className="font-bold text-[#0F294A] whitespace-nowrap">Faah faahin:</span>
                    <span className="border-b border-dotted border-slate-500 flex-1 font-medium pb-0.5">
                      {voucherDesc}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm pt-1">
                    <span className="font-bold text-[#0F294A]">Payment mode:</span>
                    {[
                      { label: 'by zaad', checked: voucherMethod.includes('ZAAD') },
                      { label: 'by cash', checked: voucherMethod.includes('CASH') },
                      { label: 'by edahab', checked: voucherMethod.includes('EDAHAB') },
                      { label: 'by cheque', checked: voucherMethod.includes('CHEQUE') },
                    ].map((opt) => (
                      <label key={opt.label} className="inline-flex items-center gap-1.5 font-bold">
                        <span className="w-4 h-4 rounded border border-[#0F294A] inline-flex items-center justify-center text-[11px]">
                          {opt.checked ? '✓' : ''}
                        </span>
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-end justify-between gap-4 pt-2">
                    <div className="space-y-4 flex-1 min-w-[240px] max-w-md text-xs sm:text-sm">
                      <div className="flex items-baseline gap-2">
                        <span className="font-bold text-[#0F294A] whitespace-nowrap">
                          Saxeexa L. qaataha:
                        </span>
                        <span className="border-b border-dotted border-slate-500 flex-1" />
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="font-bold text-[#0F294A] whitespace-nowrap">
                          Saxeexa L. bixiyaha:
                        </span>
                        <span className="border-b border-dotted border-slate-500 flex-1" />
                      </div>
                    </div>

                    <div className="flex items-end gap-3 shrink-0">
                      {qrDataUrl && (
                        <Link
                          to={`/verify/${encodeURIComponent(qrCodeTarget)}`}
                          title={qrVerifyUrl}
                          className="group flex flex-col items-center"
                        >
                          <img
                            src={qrDataUrl}
                            alt={`Receipt QR ${voucherNo}`}
                            className="w-16 h-16 border border-slate-300 p-0.5 bg-white group-hover:border-[#0B6E5B]"
                          />
                          <span className="text-[9px] text-slate-500 mt-0.5 inline-flex items-center gap-0.5 group-hover:text-[#0B6E5B]">
                            <span>Scan to verify</span>
                            <ExternalLink className="no-print w-2.5 h-2.5" />
                          </span>
                        </Link>
                      )}
                      {/* Official GALEYR Stamp */}
                      <img
                        src="/galeyr-stamp.svg"
                        alt="Official GALEYR Stamp"
                        className="w-24 h-24 sm:w-28 sm:h-28 object-contain opacity-95 pointer-events-none"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* INVOICE / TICKET / DELIVERY MODE (Matching Corporate Invoice Screenshots 2 & 3) */}
      {(docMode === 'invoice' || docMode === 'ticket' || docMode === 'delivery') && (
        <>
          {!shipment ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
              {detailQuery.isLoading ? 'Loading invoice template...' : 'Select a shipment to display its invoice.'}
            </div>
          ) : (
            <div className="bg-white text-slate-900 border border-slate-300 rounded-xl shadow-md max-w-3xl mx-auto overflow-hidden">
              <div className="h-1.5 bg-gradient-to-r from-[#0F294A] via-[#C99A2E] to-[#C99A2E]" />
              <div className="p-6 sm:p-8 space-y-6">
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b-2 border-[#C99A2E]">
                  <div className="flex items-start gap-3.5">
                    <img
                      src="/galeyr-logo.png"
                      alt="GALEYR Official Logo"
                      className="w-16 h-16 rounded-full object-contain shrink-0"
                    />
                    <div>
                      <h2 className="text-xl font-black tracking-tight text-[#0F294A] uppercase">
                        {companyHeadline}
                      </h2>
                      <div className="text-xs font-medium text-slate-600">{companySubline}</div>
                      <div className="text-[11px] text-slate-600 mt-1 space-y-0.5">
                        <div>Tel: {primaryPhone}</div>
                        <div>WhatsApp: {whatsappText}</div>
                      </div>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-2xl sm:text-3xl font-black tracking-wider text-[#0F294A]">
                      {docMode === 'ticket'
                        ? 'CARGO TICKET'
                        : docMode === 'delivery'
                        ? 'DELIVERY SLIP'
                        : 'INVOICE'}
                    </div>
                    <div className="font-mono text-xs font-bold text-slate-600 mt-1">
                      {detail?.invoice?.invoiceNumber || shipment.cargoNumber}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Date: {formatBannerDateDMY(shipment.shipmentDate || shipment.createdAt.slice(0, 10))}
                    </div>
                  </div>
                </div>

                {/* Billed To & Payment Details */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs">
                  <div className="space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#C99A2E]">
                      BILLED TO
                    </div>
                    <div className="font-black text-sm text-slate-900 uppercase">
                      {shipment.senderName || shipment.receiverName || 'GALEYR'}
                    </div>
                    <div className="text-slate-600">
                      Cargo Ref: <span className="font-mono font-semibold">{shipment.cargoNumber}</span>
                    </div>
                    <div className="text-slate-600">
                      Receiver: <strong>{shipment.receiverName || '—'}</strong> (
                      <span className="font-mono">{shipment.receiverPhone || '—'}</span>) ·{' '}
                      <span className="font-mono">
                        {shipment.originCity || '—'} → {shipment.destinationCity || '—'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#C99A2E]">
                      PAYMENT DETAILS
                    </div>
                    <div>
                      Method:{' '}
                      <strong className="uppercase">
                        {latestPayment?.method || (shipment.isFree ? 'FREE' : 'CHEQUE / CASH / ZAAD')}
                      </strong>
                    </div>
                    <div>
                      Payment Date:{' '}
                      <span className="font-mono">
                        {formatBannerDateDMY(
                          latestPayment?.paidAt?.slice(0, 10) ||
                            shipment.shipmentDate ||
                            shipment.createdAt.slice(0, 10)
                        )}
                      </span>
                    </div>
                    <div>
                      Goods Status:{' '}
                      <strong className={shipment.goodsStatus === 'OUT' ? 'text-emerald-700' : 'text-amber-700'}>
                        {shipment.goodsStatus}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Navy Itemized Table */}
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#0F294A] text-white uppercase tracking-wide">
                      <th className="px-4 py-2.5 text-left">DESCRIPTION</th>
                      <th className="px-4 py-2.5 text-right">AMOUNT</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 border-b border-slate-200">
                    <tr>
                      <td className="px-4 py-3">
                        Shipping Fee ({shipment.packagesCount} pcs · {Number(shipment.totalWeight).toFixed(2)} KG)
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        {shipment.isFree
                          ? 'FREE'
                          : `$${Number(shipment.shippingCharge || shipment.totalAmount).toFixed(2)}`}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">Weight-Based Fee</td>
                      <td className="px-4 py-3 text-right font-mono">
                        $
                        {(
                          Number(shipment.totalWeight || 0) * Number(shipment.ratePerUnit || 0)
                        ).toFixed(2)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">Volume-Based / Handling Fee</td>
                      <td className="px-4 py-3 text-right font-mono">
                        ${Number(shipment.additionalExpenses || 0).toFixed(2)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3">Customs / Other Charges</td>
                      <td className="px-4 py-3 text-right font-mono">$0.00</td>
                    </tr>
                    {Number(shipment.discountAmount || 0) > 0 && (
                      <tr>
                        <td className="px-4 py-3 text-emerald-700">Discount Applied</td>
                        <td className="px-4 py-3 text-right font-mono text-emerald-700">
                          -${Number(shipment.discountAmount).toFixed(2)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>

                {/* Financial Totals Block */}
                <div className="flex justify-end">
                  <div className="w-full sm:w-80 border-t-2 border-[#0F294A] pt-3 space-y-2 text-xs">
                    <div className="flex justify-between text-base font-black text-[#0F294A]">
                      <span>Total</span>
                      <span className="font-mono">
                        {shipment.isFree ? 'FREE' : `$${Number(shipment.totalAmount).toFixed(2)}`}
                      </span>
                    </div>
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>Amount Paid</span>
                      <span className="font-mono">${Number(shipment.amountPaid).toFixed(2)}</span>
                    </div>
                    <div
                      className={`flex justify-between text-sm font-black ${
                        shipment.isFree || Number(shipment.balanceDue) <= 0
                          ? 'text-emerald-700'
                          : 'text-rose-700'
                      }`}
                    >
                      <span>Balance Due</span>
                      <span className="font-mono">
                        {shipment.isFree
                          ? 'PAID (FREE)'
                          : Number(shipment.balanceDue) > 0
                          ? `UNPAID — $${Number(shipment.balanceDue).toFixed(2)}`
                          : 'PAID — $0.00'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="text-xs italic text-slate-500">
                  {shipment.isFree
                    ? 'Zero US Dollars Only (FREE)'
                    : numberToUsdWords(Number(shipment.totalAmount))}
                </div>

                {/* Delivery Confirmation Dual Signatures when in Delivery Mode */}
                {docMode === 'delivery' && (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs grid grid-cols-2 gap-4">
                    <div>
                      Received By: <strong>{shipment.receivedByName || '—'}</strong>
                    </div>
                    <div>
                      Released By: <strong>{shipment.releasedByName || '—'}</strong>
                    </div>
                  </div>
                )}

                {/* Notes, QR Verification, Signature */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end pt-3">
                  <div className="text-xs">
                    <div className="font-extrabold uppercase text-[#0F294A] mb-1">
                      NOTES {showSomali ? '/ FAAHFAAHIN' : ''}
                    </div>
                    <div className="text-slate-600 uppercase">
                      {shipment.itemDescription || 'CARGO'}{' '}
                      {Number(shipment.totalWeight) > 0
                        ? `${Number(shipment.totalWeight).toFixed(1)} KGS`
                        : ''}
                    </div>
                    {detail?.receipts?.length ? (
                      <div className="text-[10px] font-mono text-slate-500 mt-1">
                        Receipts: {detail.receipts.map((r) => r.receiptNumber).join(', ')}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-col items-center">
                    {qrDataUrl && (
                      <Link
                        to={`/verify/${encodeURIComponent(qrCodeTarget)}`}
                        title={qrVerifyUrl}
                        className="group inline-flex flex-col items-center"
                      >
                        <img
                          src={qrDataUrl}
                          alt={`QR Verification ${qrCodeTarget}`}
                          className="w-20 h-20 border border-slate-200 p-0.5 bg-white group-hover:border-[#0B6E5B]"
                        />
                        <span className="text-[10px] text-slate-500 mt-0.5 inline-flex items-center gap-1 group-hover:text-[#0B6E5B]">
                          <span>Scan to verify</span>
                          <ExternalLink className="no-print w-2.5 h-2.5" />
                        </span>
                      </Link>
                    )}
                  </div>

                  <div className="text-center">
                    <div className="border-t border-slate-700 pt-1 text-xs text-slate-600">
                      Authorized Signature
                    </div>
                  </div>
                </div>

                {/* Dark Navy Footer Bar */}
                <div className="bg-[#0F294A] text-white rounded-lg px-5 py-2.5 flex flex-wrap items-center justify-center gap-6 text-[11px] font-bold">
                  <span>Safe Travel, Great Experience</span>
                  <span>•</span>
                  <span>Your Journey, Our Priority</span>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Payment Modal */}
      {payOpen && shipment && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              payMutation.mutate({
                id: shipment.id,
                amount: Number(payAmount),
                method: payMethod,
              });
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Record Payment · {shipment.cargoNumber}</h3>
              <button type="button" onClick={() => setPayOpen(false)}>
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
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayOpen(false)}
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
    </div>
  );
};
