import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileCheck2,
  MessageCircle,
  Package,
  Plane,
  Printer,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Truck,
  Warehouse,
  X,
} from 'lucide-react';
import {
  buildWhatsAppSupportUrl,
  normalizeVerificationCode,
} from '../utils/erpLogic.ts';
import { resolveApiUrl } from '../lib/desktopClient.ts';

interface PublicVerificationResult {
  found: true;
  kind: 'SHIPMENT' | 'INVOICE' | 'RECEIPT' | 'QUOTATION' | 'MANIFEST' | 'TICKET';
  code: string;
  verifiedAt: string;
  title: string;
  subtitle: string;
  status: string;
  badgeTone: 'emerald' | 'amber' | 'rose' | 'navy';
  route?: { origin: string; destination: string };
  progressStep?: 0 | 1 | 2 | 3;
  serviceLabel?: string;
  summaryFields: Array<{ label: string; value: string }>;
  lineItems: Array<{ code?: string; label: string; meta: string; status: string }>;
  history: Array<{
    id: number;
    status: string;
    location: string;
    notes: string;
    createdAt: string;
  }>;
  company: {
    companyName: string;
    tagline: string;
    phonePrimary: string;
    whatsapp: string;
    address: string;
  };
}

const DEFAULT_WHATSAPP = '+252674222042';
const DEFAULT_COMPANY_NAME = 'GALEYR Tours & Travel Agency LTD';

const SHIPMENT_STEPS: Array<{
  label: string;
  sublabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { label: 'Received', sublabel: 'Booking logged', icon: Package },
  { label: 'Warehouse', sublabel: 'Sorted & packed', icon: Warehouse },
  { label: 'In Transit', sublabel: 'Dispatched', icon: Truck },
  { label: 'Delivered', sublabel: 'Handed over', icon: CheckCircle2 },
];

function formatDateTimeDisplay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStatusClasses(tone: PublicVerificationResult['badgeTone']): {
  surface: string;
  text: string;
  border: string;
} {
  if (tone === 'emerald') {
    return {
      surface: 'bg-emerald-50',
      text: 'text-emerald-800',
      border: 'border-emerald-200',
    };
  }
  if (tone === 'rose') {
    return {
      surface: 'bg-rose-50',
      text: 'text-rose-800',
      border: 'border-rose-200',
    };
  }
  if (tone === 'navy') {
    return {
      surface: 'bg-slate-100',
      text: 'text-[#0F294A]',
      border: 'border-slate-300',
    };
  }
  return {
    surface: 'bg-amber-50',
    text: 'text-amber-900',
    border: 'border-amber-200',
  };
}

export const PublicVerifyView: React.FC = () => {
  const { code: routeCode } = useParams<{ code?: string }>();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);

  const decodedCode = routeCode ? decodeURIComponent(routeCode) : '';
  const [inputCode, setInputCode] = useState(decodedCode);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState<PublicVerificationResult | null>(null);
  const [copiedState, setCopiedState] = useState<'code' | 'link' | null>(null);
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    const clean = normalizeVerificationCode(decodedCode);
    setInputCode(clean);
    if (!clean) {
      setResult(null);
      setErrorMsg('');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg('');
    fetch(resolveApiUrl(`/api/public/verify/${encodeURIComponent(clean)}`))
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            body.error || `We could not find a record matching "${clean}".`
          );
        }
        return body as PublicVerificationResult;
      })
      .then((data) => {
        if (!cancelled) {
          setResult(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setResult(null);
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Unable to verify this tracking code right now.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [decodedCode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeVerificationCode(inputCode);
    if (!clean) {
      inputRef.current?.focus();
      return;
    }
    navigate(`/verify/${encodeURIComponent(clean)}`);
  };

  const handleCopy = async (kind: 'code' | 'link', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedState(kind);
      window.setTimeout(() => setCopiedState(null), 2000);
    } catch {
      // Clipboard may be restricted in some mobile webviews
    }
  };

  const handleTrackAnother = () => {
    setInputCode('');
    navigate('/verify');
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };

  const activeWhatsapp = result?.company.whatsapp || DEFAULT_WHATSAPP;
  const activePhone = result?.company.phonePrimary || 'LINE 512096 · 063-4100266';
  const activeAddress = result?.company.address || 'Hargeisa, Somaliland';
  const companyName = result?.company.companyName || DEFAULT_COMPANY_NAME;
  const supportUrl = buildWhatsAppSupportUrl(
    activeWhatsapp,
    result?.code || decodedCode
  );
  const statusStyles = result ? getStatusClasses(result.badgeTone) : null;
  const hasRecordView = Boolean(decodedCode);

  return (
    <div className="min-h-screen bg-[#F3F6FA] text-slate-900 flex flex-col">
      {/* Top Corporate Customer Header — Strictly Zero Admin / Staff Links */}
      <header className="no-print sticky top-0 z-30 bg-[#0F294A] text-white border-b-2 border-[#C99A2E]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="/verify"
            onClick={(e) => {
              e.preventDefault();
              navigate('/verify');
            }}
            className="flex items-center gap-2.5 min-w-0 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C99A2E] rounded-lg"
          >
            {!logoError ? (
              <img
                src="/galeyr-logo.png"
                alt="GALEYR logo"
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-8 h-8 rounded-full bg-white p-0.5 object-contain shrink-0"
              />
            ) : (
              <span className="w-8 h-8 rounded-full bg-[#C99A2E] text-[#0F294A] flex items-center justify-center font-bold text-xs shrink-0">
                G
              </span>
            )}
            <span className="font-display text-sm sm:text-base font-bold tracking-tight whitespace-nowrap shrink-0">
              GALEYR Cargo &amp; Travel
            </span>
          </a>

          <nav
            aria-label="Tracking navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-200"
          >
            <a
              href="#tracker-lookup"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Track Shipment
            </a>
            <a
              href="#verification-guide"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Document Types
            </a>
            <a
              href="#customer-support"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Support
            </a>
          </nav>

          <a
            href={supportUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 sm:px-4 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>WhatsApp</span>
          </a>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero / Compact Search Band */}
        <section
          id="tracker-lookup"
          className={`no-print bg-[#0F294A] text-white ${
            hasRecordView ? 'py-5 sm:py-6' : 'py-10 sm:py-16'
          }`}
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-5">
            {!hasRecordView && (
              <div className="max-w-2xl space-y-2.5">
                <p className="text-xs font-medium text-[#E8C56B] tracking-wide">
                  Official Shipment Tracking &amp; Document Verification
                </p>
                <h1
                  className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight leading-tight text-white"
                  style={{ textWrap: 'balance' }}
                >
                  Track your cargo in real time
                </h1>
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                  Enter your tracking number or scan any GALEYR QR code to check shipment progress, route details, receipts, and official tickets.
                </p>
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              className={`flex gap-2 max-w-2xl ${
                hasRecordView ? 'flex-row' : 'flex-col sm:flex-row sm:gap-2.5'
              }`}
              role="search"
              aria-label="Track cargo or verify document"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={inputRef}
                  type="text"
                  inputMode="text"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Tracking or document reference number"
                  value={inputCode}
                  onChange={(e) => setInputCode(e.target.value)}
                  placeholder={hasRecordView ? 'Track another code...' : 'Enter code (e.g. CRG-1001, INV-..., RCT-...)'}
                  className="w-full min-h-[46px] pl-10 pr-10 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 text-sm font-mono uppercase tracking-wide border border-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C99A2E]"
                />
                {inputCode && (
                  <button
                    type="button"
                    onClick={() => {
                      setInputCode('');
                      inputRef.current?.focus();
                    }}
                    aria-label="Clear tracking code"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={loading}
                className="min-h-[46px] px-4 sm:px-6 rounded-lg bg-[#C99A2E] hover:bg-[#b88b26] text-[#0F294A] text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white cursor-pointer"
              >
                <span>{loading ? '...' : hasRecordView ? 'Track' : 'Track Now'}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </form>

            {!hasRecordView && (
              <p className="text-xs text-slate-300/90">
                Supported codes: <span className="font-mono text-white">CRG</span> ·{' '}
                <span className="font-mono text-white">GTC</span> ·{' '}
                <span className="font-mono text-white">INV</span> ·{' '}
                <span className="font-mono text-white">RCT</span> ·{' '}
                <span className="font-mono text-white">QTN</span> ·{' '}
                <span className="font-mono text-white">MNF</span> ·{' '}
                <span className="font-mono text-white">TKT</span>
              </p>
            )}
          </div>
        </section>

        {/* Active Result Area */}
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
          {/* Loading State */}
          {loading && (
            <div
              role="status"
              aria-live="polite"
              className="bg-white border border-slate-200 rounded-xl p-8 sm:p-10 text-center space-y-3"
            >
              <div className="w-8 h-8 mx-auto rounded-full border-2 border-slate-200 border-t-[#0F294A] animate-spin" />
              <div className="text-sm font-semibold text-[#0F294A]">
                Retrieving shipment details...
              </div>
              <p className="text-xs text-slate-500">
                Checking official GALEYR records for{' '}
                <span className="font-mono font-medium text-slate-700">
                  {normalizeVerificationCode(decodedCode)}
                </span>
              </p>
            </div>
          )}

          {/* Error / Not Found State */}
          {!loading && errorMsg && (
            <section
              role="alert"
              className="bg-white border border-rose-200 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-5"
            >
              <div className="flex items-start gap-3.5">
                <AlertCircle className="w-6 h-6 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                    Tracking record not found
                  </h2>
                  <p className="text-sm text-slate-600 max-w-xl leading-relaxed">
                    {errorMsg} Please double-check the reference code on your receipt or parcel label, or contact our team on WhatsApp for assistance.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleTrackAnother}
                  className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Try Another Code
                </button>
                <a
                  href={supportUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-4 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>Ask Support</span>
                </a>
              </div>
            </section>
          )}

          {/* Verified Record Card — Major Carrier Style */}
          {!loading && result && statusStyles && (
            <article className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              <div className="h-1 bg-gradient-to-r from-[#0F294A] via-[#C99A2E] to-[#0B6E5B]" />

              {/* Record Header */}
              <div className="p-5 sm:p-7 border-b border-slate-200">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B6E5B]">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>Verified by GALEYR</span>
                      {result.serviceLabel && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="text-slate-500 font-normal">
                            {result.serviceLabel}
                          </span>
                        </>
                      )}
                    </div>
                    <h1 className="font-display text-xl sm:text-2xl font-bold text-[#0F294A] tracking-tight">
                      {result.title}
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{result.subtitle}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span>
                        Updated {formatDateTimeDisplay(result.verifiedAt)}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-col items-start sm:items-end gap-2 shrink-0">
                    <div className="flex items-center gap-2">
                      <span
                        data-testid="verified-code"
                        className="font-mono text-lg sm:text-xl font-bold text-[#0F294A] tracking-tight tabular-nums"
                      >
                        {result.code}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy('code', result.code)}
                        aria-label={`Copy reference code ${result.code}`}
                        className="no-print min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-[#0F294A] transition-colors cursor-pointer"
                      >
                        {copiedState === 'code' ? (
                          <Check className="w-4 h-4 text-[#0B6E5B]" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <div
                      className={`inline-flex self-start sm:self-end items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold ${statusStyles.surface} ${statusStyles.text} ${statusStyles.border}`}
                    >
                      {result.badgeTone === 'emerald' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : result.badgeTone === 'rose' ? (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{result.status}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Visual Origin → Destination Route Banner + 4-Step Progress Stepper */}
              {result.route && (
                <div className="px-5 sm:px-7 py-5 sm:py-6 bg-[#F8FAFC] border-b border-slate-200 space-y-6">
                  <div className="flex items-center justify-between gap-3 sm:gap-6">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-slate-500">
                        Origin
                      </div>
                      <div className="font-display text-base sm:text-xl font-bold text-[#0F294A] truncate">
                        {result.route.origin}
                      </div>
                    </div>

                    <div className="flex-1 flex items-center gap-2 min-w-[64px]">
                      <span className="h-px flex-1 border-t border-dashed border-slate-300" />
                      <span className="w-8 h-8 rounded-full bg-white border border-slate-200 flex items-center justify-center shrink-0">
                        <Plane className="w-4 h-4 text-[#0F294A]" />
                      </span>
                      <span className="h-px flex-1 border-t border-dashed border-slate-300" />
                    </div>

                    <div className="min-w-0 text-right">
                      <div className="text-[11px] font-medium text-slate-500">
                        Destination
                      </div>
                      <div className="font-display text-base sm:text-xl font-bold text-[#0F294A] truncate">
                        {result.route.destination}
                      </div>
                    </div>
                  </div>

                  {/* 4-Step Shipment Progress Stepper */}
                  {result.kind === 'SHIPMENT' &&
                    typeof result.progressStep === 'number' && (
                      <ol
                        aria-label="Shipment delivery progress"
                        className="grid grid-cols-4 gap-1 sm:gap-3 pt-1"
                      >
                        {SHIPMENT_STEPS.map((step, index) => {
                          const StepIcon = step.icon;
                          const isCompleted = index < result.progressStep!;
                          const isCurrent = index === result.progressStep!;
                          const isReached = isCompleted || isCurrent;
                          return (
                            <li
                              key={step.label}
                              className="relative flex flex-col items-center text-center"
                            >
                              {index > 0 && (
                                <span
                                  aria-hidden="true"
                                  className={`absolute top-4 sm:top-[18px] right-1/2 w-full h-0.5 z-0 ${
                                    index <= result.progressStep!
                                      ? 'bg-[#0B6E5B]'
                                      : 'bg-slate-200'
                                  }`}
                                />
                              )}
                              <span
                                className={`relative z-10 w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center border transition-colors ${
                                  isCompleted
                                    ? 'bg-[#0B6E5B] border-[#0B6E5B] text-white'
                                    : isCurrent
                                    ? 'bg-[#0F294A] border-[#0F294A] text-white ring-4 ring-[#0F294A]/10'
                                    : 'bg-white border-slate-300 text-slate-400'
                                }`}
                              >
                                {isCompleted ? (
                                  <Check className="w-4 h-4" />
                                ) : (
                                  <StepIcon className="w-4 h-4" />
                                )}
                              </span>
                              <span
                                className={`mt-2 text-[11px] sm:text-xs font-semibold leading-tight ${
                                  isReached ? 'text-[#0F294A]' : 'text-slate-400'
                                }`}
                              >
                                {step.label}
                              </span>
                              <span className="hidden sm:block text-[11px] text-slate-500 mt-0.5">
                                {step.sublabel}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                </div>
              )}

              {/* Key Shipment / Document Details Grid */}
              <div className="p-5 sm:p-7 space-y-7">
                <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-5">
                  {result.summaryFields.map((field) => (
                    <div
                      key={field.label}
                      className="space-y-1 border-b border-slate-100 pb-3"
                    >
                      <dt className="text-xs font-medium text-slate-500">
                        {field.label}
                      </dt>
                      <dd className="text-sm font-semibold text-slate-900 break-words tabular-nums">
                        {field.value}
                      </dd>
                    </div>
                  ))}
                </dl>

                {/* Manifested Parcels List */}
                {result.lineItems.length > 0 && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-sm sm:text-base font-bold text-[#0F294A] flex items-center gap-2">
                        <FileCheck2 className="w-4 h-4 text-[#0B6E5B]" />
                        <span>Manifested Parcels</span>
                      </h2>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {result.lineItems.length} total
                      </span>
                    </div>
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-80 overflow-y-auto">
                      {result.lineItems.map((item, idx) => (
                        <div
                          key={`${item.code || idx}`}
                          className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
                        >
                          <div className="font-mono font-semibold text-[#0F294A]">
                            {item.label}
                          </div>
                          <div className="flex items-center gap-3 tabular-nums">
                            <span className="font-mono text-slate-500">
                              {item.meta}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-semibold text-[#0B6E5B]">
                              {item.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Customer-Facing Tracking History */}
                {result.history.length > 0 && (
                  <section className="space-y-3.5">
                    <h2 className="font-display text-sm sm:text-base font-bold text-[#0F294A] flex items-center gap-2">
                      <Clock className="w-4 h-4 text-[#0B6E5B]" />
                      <span>Tracking History</span>
                    </h2>
                    <ol className="relative space-y-5 pl-6 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
                      {result.history.map((event, idx) => {
                        const isLatest = idx === 0;
                        return (
                          <li key={event.id} className="relative">
                            <span
                              aria-hidden="true"
                              className={`absolute -left-6 top-1.5 w-3.5 h-3.5 rounded-full border-2 ${
                                isLatest
                                  ? 'bg-[#0B6E5B] border-[#0B6E5B] ring-4 ring-emerald-100'
                                  : 'bg-white border-slate-300'
                              }`}
                            />
                            <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1">
                              <div className="text-sm font-semibold text-slate-900">
                                {event.status}
                                {event.location && (
                                  <span className="font-normal text-slate-500">
                                    {' '}
                                    · {event.location}
                                  </span>
                                )}
                              </div>
                              <time
                                dateTime={event.createdAt}
                                className="font-mono text-xs text-slate-500 tabular-nums shrink-0"
                              >
                                {formatDateTimeDisplay(event.createdAt)}
                              </time>
                            </div>
                            {event.notes && (
                              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                                {event.notes}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                )}

                {/* Customer Actions */}
                <div className="no-print pt-4 border-t border-slate-200 flex flex-wrap items-center gap-2.5">
                  <a
                    href={supportUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-4 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>Ask About This Shipment</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => handleCopy('link', window.location.href)}
                    className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedState === 'link' ? (
                      <Check className="w-4 h-4 text-[#0B6E5B]" />
                    ) : (
                      <Share2 className="w-4 h-4" />
                    )}
                    <span>{copiedState === 'link' ? 'Link Copied' : 'Share Link'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleTrackAnother}
                    className="min-h-[44px] px-4 rounded-lg text-slate-600 hover:text-[#0F294A] hover:bg-slate-100 text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 sm:ml-auto cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Track Another</span>
                  </button>
                </div>
              </div>
            </article>
          )}

          {/* Document Types Guide */}
          <section
            id="verification-guide"
            className="no-print border-t border-slate-200 pt-7 space-y-4"
          >
            <h2 className="font-display text-base sm:text-lg font-bold text-[#0F294A]">
              What you can check here
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-1.5">
                <div className="text-sm font-semibold text-[#0F294A] flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#0B6E5B]" />
                  <span>Cargo Shipments</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Follow live dispatch progress, weight, parcel count, and delivery status using codes starting with{' '}
                  <span className="font-mono font-medium text-slate-800">CRG</span> or{' '}
                  <span className="font-mono font-medium text-slate-800">GTC</span>.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="text-sm font-semibold text-[#0F294A] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0B6E5B]" />
                  <span>Invoices &amp; Receipts</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Confirm payment totals, balance status, and official cost quotes using{' '}
                  <span className="font-mono font-medium text-slate-800">INV</span>,{' '}
                  <span className="font-mono font-medium text-slate-800">RCT</span>, or{' '}
                  <span className="font-mono font-medium text-slate-800">QTN</span>.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="text-sm font-semibold text-[#0F294A] flex items-center gap-2">
                  <Plane className="w-4 h-4 text-[#0B6E5B]" />
                  <span>Manifests &amp; Air Tickets</span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Verify grouped cargo manifests and passenger flight tickets issued with{' '}
                  <span className="font-mono font-medium text-slate-800">MNF</span> or{' '}
                  <span className="font-mono font-medium text-slate-800">TKT</span>.
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Clean Public Corporate Footer — Zero Admin/Login Links */}
      <footer
        id="customer-support"
        className="bg-[#0F294A] text-slate-200 border-t border-white/10 mt-auto"
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs sm:text-sm">
          <div className="space-y-1">
            <div className="font-display font-bold text-white">{companyName}</div>
            <div className="text-slate-300">
              {activeAddress}
              <span aria-hidden="true" className="mx-2 text-slate-500">
                ·
              </span>
              {activePhone}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-slate-300">
            <a
              href={supportUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#E8C56B] hover:text-white font-semibold transition-colors whitespace-nowrap"
            >
              WhatsApp {activeWhatsapp}
            </a>
            <span className="text-slate-500" aria-hidden="true">
              ·
            </span>
            <span>© {new Date().getFullYear()} GALEYR</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
