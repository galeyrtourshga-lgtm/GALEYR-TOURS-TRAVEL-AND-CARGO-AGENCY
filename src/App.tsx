import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  LogOut,
  MapPin,
  MessageSquare,
  Moon,
  Package,
  Plane,
  Receipt,
  Search,
  Settings,
  Sun,
  Tag,
} from 'lucide-react';
import { auth, authFetch, logOutFirebase } from './lib/firebase.ts';
import type { AuthUserProfile, CompanySettingsRecord } from './types/phase1.ts';
import { Phase1AuthScreen } from './components/Phase1AuthScreen.tsx';
import { MainCargoSheet } from './components/MainCargoSheet.tsx';
import { ShipmentRegistrationSheet } from './components/ShipmentRegistrationSheet.tsx';
import { InvoiceTemplateView } from './components/InvoiceTemplateView.tsx';
import { DashboardAnalyticsView } from './components/DashboardAnalyticsView.tsx';
import { SearchAndTrackView } from './components/SearchAndTrackView.tsx';
import { SettingsWorkspace } from './components/SettingsWorkspace.tsx';
import { PricingEngineView } from './components/PricingEngineView.tsx';
import { ExpensesView } from './components/ExpensesView.tsx';
import { PassengerTicketsView } from './components/PassengerTicketsView.tsx';
import { GoboladaTransfersView } from './components/GoboladaTransfersView.tsx';
import { CargoManifestView } from './components/CargoManifestView.tsx';
import { PublicVerifyView } from './components/PublicVerifyView.tsx';
import { WhatsAppDashboardView } from './components/WhatsAppDashboardView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { DesktopStatusBar } from './components/DesktopStatusBar.tsx';

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [fbReady, setFbReady] = useState(false);
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [verifyTimedOut, setVerifyTimedOut] = useState(false);
  const [dark, setDark] = useState(false);
  const [selectedInvoiceShipmentId, setSelectedInvoiceShipmentId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; isError: boolean } | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setFbReady(true);
      setVerifyTimedOut(false);
      if (!u) {
        qc.clear();
      }
    });
    return unsub;
  }, [qc]);

  const showToast = (msg: string, isError = false) => {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), 4000);
  };

  const authMeQuery = useQuery({
    queryKey: ['auth-me', fbUser?.uid],
    queryFn: () =>
      authFetch<{ user: AuthUserProfile; company: CompanySettingsRecord }>('/api/auth/me'),
    enabled: fbReady && Boolean(fbUser),
    retry: false,
  });

  useEffect(() => {
    if (!(fbReady && fbUser && authMeQuery.isLoading)) {
      return;
    }
    const timer = setTimeout(() => {
      setVerifyTimedOut(true);
    }, 15_000);
    return () => clearTimeout(timer);
  }, [fbReady, fbUser, authMeQuery.isLoading]);

  const handleSignOutAndSwitch = async () => {
    await logOutFirebase();
    qc.clear();
    setVerifyTimedOut(false);
  };

  const handleSignOut = async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // proceed with client signout even if token expired
    }
    await logOutFirebase();
    qc.clear();
  };

  const handleOpenInvoice = (shipmentId: number) => {
    setSelectedInvoiceShipmentId(shipmentId);
    navigate('/invoice');
  };

  const isPublicVerifyRoute = location.pathname.startsWith('/verify');

  // QR verification links must always open as a standalone customer-facing portal,
  // never inside the staff/admin ERP shell even if an admin session is active in the browser.
  if (isPublicVerifyRoute) {
    return (
      <Routes>
        <Route path="/verify" element={<PublicVerifyView />} />
        <Route path="/verify/:code" element={<PublicVerifyView />} />
      </Routes>
    );
  }

  if (!fbReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
        Verifying online session...
      </div>
    );
  }

  if (!fbUser || authMeQuery.isError || !authMeQuery.data?.user) {
    if (fbUser && authMeQuery.isLoading && !verifyTimedOut) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
          Loading GALEYR Cargo Operations...
        </div>
      );
    }
    const errMsg =
      authMeQuery.error instanceof Error ? authMeQuery.error.message : '';
    return (
      <Phase1AuthScreen
        authError={errMsg}
        signedInEmail={fbUser?.email || null}
        isVerificationStuck={Boolean(fbUser && verifyTimedOut)}
        onRetrySync={() => {
          setVerifyTimedOut(false);
          authMeQuery.refetch();
        }}
        onSignOutAndSwitch={handleSignOutAndSwitch}
      />
    );
  }

  const user = authMeQuery.data.user;
  const company = authMeQuery.data.company;

  const tabs = [
    { to: '/', label: 'MAIN CARGO', icon: Package },
    { to: '/registration', label: 'ALAAB DIRIS', icon: ClipboardList },
    { to: '/manifest', label: 'MANIFEST', icon: FileSpreadsheet },
    { to: '/pricing', label: 'PRICE LIST', icon: Tag },
    { to: '/expenses', label: 'EXPENSES', icon: Receipt },
    { to: '/passenger-tickets', label: 'PASSENGER TICKETS', icon: Plane },
    { to: '/gobolada', label: 'GOBOLADA', icon: MapPin },
    { to: '/invoice', label: 'INVOICE & QUOTE', icon: FileText },
    { to: '/dashboard', label: 'DASHBOARD', icon: BarChart3 },
    { to: '/track', label: 'SEARCH & TRACK', icon: Search },
    { to: '/whatsapp', label: 'WHATSAPP', icon: MessageSquare },
    { to: '/settings', label: 'SETTINGS', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <DesktopStatusBar onToast={showToast} />
      {/* Top Corporate Bar */}
      <header className="no-print sticky top-0 z-30 bg-[#0F294A] text-white border-b border-white/10 shadow-xs">
        <div className="px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/galeyr-logo.png"
              alt="GALEYR Official Logo"
              className="w-9 h-9 rounded-lg bg-white p-0.5 object-contain shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold tracking-tight truncate">
                {company?.companyName || 'GALEYR Tours & Travel Agency LTD'}
              </div>
              <div className="text-[10px] text-amber-300 truncate">
                {user.hasAllBranches ? 'All Branches Access' : user.branchName || 'Branch'} ·{' '}
                {user.fullName} ({user.roleName})
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={() => setDark(!dark)}
              aria-label="Toggle theme"
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white"
            >
              {dark ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-white text-xs font-semibold"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>

        {/* Exact 6-Tab GALEYR Workbook Navigation Bar */}
        <nav
          aria-label="Cargo Operations Navigation"
          className="px-4 lg:px-6 bg-[#0B203A] border-t border-white/10 flex items-center gap-1 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = location.pathname === tab.to;
            return (
              <Link
                key={tab.to}
                to={tab.to}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-[11px] font-bold tracking-wide whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  active
                    ? 'border-amber-400 bg-white/10 text-amber-300'
                    : 'border-transparent text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      </header>

      {/* Active Sheet Workspace */}
      <main className="flex-1 p-3 sm:p-4 lg:p-5 w-full max-w-[1680px] mx-auto">
        <Routes>
          <Route
            path="/"
            element={
              <MainCargoSheet
                user={user}
                onOpenInvoice={handleOpenInvoice}
                onToast={showToast}
              />
            }
          />
          <Route
            path="/registration"
            element={
              <ShipmentRegistrationSheet
                user={user}
                onOpenInvoice={handleOpenInvoice}
                onToast={showToast}
              />
            }
          />
          <Route
            path="/pricing"
            element={<PricingEngineView user={user} onToast={showToast} />}
          />
          <Route
            path="/expenses"
            element={<ExpensesView user={user} onToast={showToast} />}
          />
          <Route
            path="/passenger-tickets"
            element={<PassengerTicketsView user={user} onToast={showToast} />}
          />
          <Route
            path="/gobolada"
            element={<GoboladaTransfersView user={user} onToast={showToast} />}
          />
          <Route
            path="/manifest"
            element={<CargoManifestView user={user} onToast={showToast} />}
          />
          <Route
            path="/invoice"
            element={
              <InvoiceTemplateView
                user={user}
                selectedShipmentId={selectedInvoiceShipmentId}
                onSelectShipmentId={setSelectedInvoiceShipmentId}
                onToast={showToast}
              />
            }
          />
          <Route
            path="/dashboard"
            element={<DashboardAnalyticsView onOpenInvoice={handleOpenInvoice} />}
          />
          <Route
            path="/track"
            element={<SearchAndTrackView onOpenInvoice={handleOpenInvoice} />}
          />
          <Route
            path="/whatsapp"
            element={<WhatsAppDashboardView user={user} onToast={showToast} />}
          />
          <Route
            path="/settings"
            element={<SettingsWorkspace user={user} onToast={showToast} />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      {toast && (
        <div
          role="status"
          className={`no-print fixed bottom-4 right-4 z-50 flex items-center gap-2 px-4 py-3 rounded-xl shadow-lg text-xs font-semibold ${
            toast.isError ? 'bg-rose-600 text-white' : 'bg-emerald-700 text-white'
          }`}
        >
          {toast.isError ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
}
