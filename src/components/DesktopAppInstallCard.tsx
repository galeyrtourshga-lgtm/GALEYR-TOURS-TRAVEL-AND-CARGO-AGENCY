import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Globe,
  Laptop,
  MonitorDown,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';
import { triggerDesktopInstallerDownload } from './PWAInstallButton.tsx';
import type { DesktopInstallerPlatform } from '../utils/desktopInstaller.ts';

export const DesktopAppInstallCard: React.FC = () => {
  const { isInstallable, isInstalled, isInIframe, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const [copied, setCopied] = useState(false);
  const [downloadedFile, setDownloadedFile] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState('');

  const appUrl =
    typeof window !== 'undefined' ? window.location.origin : '';

  const handleCopy = async () => {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be blocked in restricted webviews
    }
  };

  const handleDownload = (platform: DesktopInstallerPlatform) => {
    setDownloadError('');
    try {
      const { filename } = triggerDesktopInstallerDownload(platform, appUrl);
      setDownloadedFile(filename);
    } catch (err) {
      setDownloadError(
        err instanceof Error
          ? err.message
          : 'Unable to download launcher. Please copy the link and open in Chrome or Edge.'
      );
    }
  };

  return (
    <div className="space-y-4">
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-start gap-3">
            <img
              src="/galeyr-logo.png"
              alt="GALEYR official logo"
              className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-1 object-contain shrink-0"
            />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#0F294A] dark:text-white">
                GALEYR Desktop &amp; Mobile App
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
                Download a lightweight launcher that adds a{' '}
                <strong>GALEYR Cargo ERP</strong> icon to your computer Desktop
                and opens the live online system in its own dedicated window.
              </p>
            </div>
          </div>

          <div className="text-xs font-semibold flex items-center gap-2 shrink-0">
            {isInstalled ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                <span>Installed on this device</span>
              </span>
            ) : isInstallable ? (
              <button
                type="button"
                onClick={() => {
                  install();
                }}
                className="min-h-[40px] px-4 rounded-xl bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <MonitorDown className="w-4 h-4" />
                <span>Install via Browser</span>
              </button>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">
                Browser Mode
              </span>
            )}
          </div>
        </div>

        {/* Direct Download Buttons */}
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => handleDownload('windows')}
              className="min-h-[44px] px-5 rounded-xl bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download for Windows (.cmd)</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownload('mac')}
              className="min-h-[44px] px-5 rounded-xl bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Laptop className="w-4 h-4" />
              <span>Download for Mac (.command)</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownload('windows-url')}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <MonitorDown className="w-4 h-4" />
              <span>Simple Windows Shortcut (.url)</span>
            </button>
          </div>

          {downloadedFile && (
            <div
              role="status"
              className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Downloaded <strong className="font-mono">{downloadedFile}</strong>.
                Open your Downloads folder and double-click it to create your{' '}
                <strong>GALEYR Cargo ERP</strong> Desktop app icon.
              </span>
            </div>
          )}

          {downloadError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3.5 text-xs text-rose-700 dark:text-rose-200"
            >
              {downloadError}
            </div>
          )}
        </div>

        {/* Key Benefits */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
            <div className="font-bold text-[#0F294A] dark:text-white flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#0B6E5B]" />
              <span>Always Connected Online</span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Every shipment, invoice, manifest, and WhatsApp message syncs
              instantly with the web version.{' '}
              <span className="font-medium text-slate-800 dark:text-slate-200">
                Current status: {isOnline ? 'Online' : 'Offline'}
              </span>
            </p>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
            <div className="font-bold text-[#0F294A] dark:text-white flex items-center gap-2">
              <MonitorDown className="w-4 h-4 text-[#0B6E5B]" />
              <span>Dedicated Desktop Window</span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Adds a shortcut to the Windows Desktop &amp; Start Menu (or Mac
              Desktop) launching without browser tab clutter.
            </p>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
            <div className="font-bold text-[#0F294A] dark:text-white flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-[#0B6E5B]" />
              <span>Automatic Updates</span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Updates automatically whenever you open it — no manual{' '}
              <span className="font-mono">.exe</span> reinstalls required.
            </p>
          </div>
        </div>

        {isInIframe && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-4 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            If your preview window blocks downloads, copy the direct URL below and
            open it in <strong>Google Chrome</strong> or{' '}
            <strong>Microsoft Edge</strong>, then click{' '}
            <strong>Download for Windows</strong> or <strong>Download for Mac</strong>.
          </div>
        )}

        {/* Copy App URL */}
        {appUrl && (
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Web App Address
            </label>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <input
                readOnly
                value={appUrl}
                aria-label="GALEYR Web App URL"
                className="flex-1 min-w-[200px] px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-700 dark:text-slate-200"
              />
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[38px] px-4 rounded-lg bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Address</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Step-by-step OS Guides */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div className="space-y-2">
            <div className="font-bold text-[#0F294A] dark:text-white flex items-center gap-1.5">
              <MonitorDown className="w-4 h-4 text-[#0B6E5B]" />
              <span>Windows</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Double-click{' '}
              <strong className="font-mono">GALEYR-ERP-Windows-Install.cmd</strong>{' '}
              (or the simpler <strong className="font-mono">.url</strong> shortcut)
              to put GALEYR ERP on your Desktop.
            </p>
          </div>

          <div className="space-y-2">
            <div className="font-bold text-[#0F294A] dark:text-white flex items-center gap-1.5">
              <Laptop className="w-4 h-4 text-[#0B6E5B]" />
              <span>Mac</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              In <strong>Safari</strong> click <strong>File → Add to Dock</strong>,
              in <strong>Chrome</strong> click the Install icon, or run the{' '}
              <strong className="font-mono">.command</strong> launcher.
            </p>
          </div>

          <div className="space-y-2">
            <div className="font-bold text-[#0F294A] dark:text-white flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-[#0B6E5B]" />
              <span>iPhone &amp; Android</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              <strong>iPhone (Safari):</strong> Share → Add to Home Screen.{' '}
              <strong>Android (Chrome):</strong> Menu ⋮ → Install App.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
