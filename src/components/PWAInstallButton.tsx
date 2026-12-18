import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Laptop,
  MonitorDown,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import {
  generateDesktopInstaller,
  type DesktopInstallerPlatform,
} from '../utils/desktopInstaller.ts';

interface PWAInstallButtonProps {
  variant?: 'header' | 'auth';
  className?: string;
}

export function triggerDesktopInstallerDownload(
  platform: DesktopInstallerPlatform,
  rawOrigin: string
): { filename: string } {
  const file = generateDesktopInstaller(platform, rawOrigin);
  const blob = new Blob([file.content], { type: file.contentType });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = file.filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
  return { filename: file.filename };
}

export const InstallGuideModal: React.FC<{
  open: boolean;
  onClose: () => void;
  isInstallable: boolean;
  isInIframe: boolean;
  isIOS: boolean;
  isMac: boolean;
  onInstall: () => Promise<boolean>;
}> = ({ open, onClose, isInstallable, isInIframe, isIOS, isMac, onInstall }) => {
  const [copied, setCopied] = useState(false);
  const [downloadedFile, setDownloadedFile] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState('');

  if (!open) return null;

  const appUrl =
    typeof window !== 'undefined' ? window.location.origin : '';

  const handleCopyUrl = async () => {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be restricted in some webviews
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
          : 'Could not start download. Please open the link in Chrome or Edge.'
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-guide-title"
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl overflow-hidden text-slate-900 dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#0F294A] text-white px-5 py-4 flex items-center justify-between gap-3 border-b-2 border-[#C99A2E]">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/galeyr-logo.png"
              alt="GALEYR logo"
              className="w-8 h-8 rounded-full bg-white p-0.5 object-contain shrink-0"
            />
            <div className="min-w-0">
              <h2
                id="install-guide-title"
                className="text-sm sm:text-base font-bold truncate"
              >
                Download GALEYR Desktop App
              </h2>
              <p className="text-[11px] text-amber-300 truncate">
                Live Online Desktop Launcher · Auto-Updated
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-white/10 inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto text-xs sm:text-sm">
          {/* Primary Direct Download Buttons */}
          <div className="space-y-2.5">
            <div className="text-xs font-bold text-[#0F294A] dark:text-white">
              Direct Download (Creates a Desktop App Icon)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleDownload('windows')}
                className="min-h-[44px] px-4 rounded-xl bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>Download for Windows</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownload('mac')}
                className="min-h-[44px] px-4 rounded-xl bg-[#0F294A] hover:bg-[#173b69] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Laptop className="w-4 h-4 shrink-0" />
                <span>Download for Mac</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => handleDownload('windows-url')}
              className="w-full min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <MonitorDown className="w-3.5 h-3.5 shrink-0" />
              <span>Download Simple Windows Shortcut (.url)</span>
            </button>

            {downloadedFile && (
              <div
                role="status"
                className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Downloaded <strong className="font-mono">{downloadedFile}</strong>.
                  Open your Downloads folder and double-click it to add{' '}
                  <strong>GALEYR Cargo ERP</strong> to your Desktop.
                </span>
              </div>
            )}

            {downloadError && (
              <div
                role="alert"
                className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3 text-xs text-rose-700 dark:text-rose-200"
              >
                {downloadError}
              </div>
            )}
          </div>

          {isInstallable && (
            <button
              type="button"
              onClick={async () => {
                const ok = await onInstall();
                if (ok) onClose();
              }}
              className="w-full min-h-[40px] rounded-xl border border-[#0B6E5B] text-[#0B6E5B] dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <MonitorDown className="w-4 h-4" />
              <span>Or Install Directly via Browser</span>
            </button>
          )}

          {isInIframe && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              If the preview window blocks file downloads, copy the direct link
              below and open it in <strong>Chrome</strong> or <strong>Edge</strong>.
            </div>
          )}

          {appUrl && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
              <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate flex-1">
                {appUrl}
              </span>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-[11px] font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            </div>
          )}

          <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-200 dark:border-slate-800 pt-3">
            <div className="flex items-start gap-2">
              <MonitorDown className="w-4 h-4 text-[#0B6E5B] shrink-0 mt-0.5" />
              <span>
                <strong>Windows:</strong> Double-click{' '}
                <span className="font-mono">GALEYR-ERP-Windows-Install.cmd</span>{' '}
                (creates a Desktop &amp; Start Menu shortcut in Chrome/Edge app
                mode).
              </span>
            </div>
            <div className="flex items-start gap-2">
              <Laptop className="w-4 h-4 text-[#0B6E5B] shrink-0 mt-0.5" />
              <span>
                <strong>Mac:</strong> {isMac ? 'In Safari click File → Add to Dock, or ' : ''}
                run the downloaded <span className="font-mono">.command</span>{' '}
                launcher (or click Install in Chrome&apos;s address bar).
              </span>
            </div>
            <div className="flex items-start gap-2">
              <Smartphone className="w-4 h-4 text-[#0B6E5B] shrink-0 mt-0.5" />
              <span>
                <strong>Phone:</strong> {isIOS ? 'In Safari tap Share → Add to Home Screen.' : 'iPhone Safari: Share → Add to Home Screen. Android Chrome: ⋮ → Install App.'}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            This lightweight launcher opens your live online GALEYR workspace in
            its own desktop window — all data stays synced in real time and no
            offline <span className="font-mono">.exe</span> is required.
          </p>

          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[40px] rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  className = '',
}) => {
  const { isInstallable, isInstalled, isIOS, isMac, isInIframe, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Automatically hide once running as the installed standalone desktop/mobile app
  if (isInstalled) {
    return null;
  }

  // Always open the modal so users immediately see direct Windows/Mac downloads
  // as well as the 1-click browser install button when available.
  const handleClick = () => {
    setShowGuide(true);
  };

  if (variant === 'auth') {
    return (
      <>
        <button
          type="button"
          onClick={handleClick}
          className={`inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Download Desktop App</span>
        </button>

        <InstallGuideModal
          open={showGuide}
          onClose={() => setShowGuide(false)}
          isInstallable={isInstallable}
          isInIframe={isInIframe}
          isIOS={isIOS}
          isMac={isMac}
          onInstall={install}
        />
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Download GALEYR ERP desktop app"
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B6E5B] hover:bg-[#09594a] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">Download App</span>
      </button>

      <InstallGuideModal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        isInstallable={isInstallable}
        isInIframe={isInIframe}
        isIOS={isIOS}
        isMac={isMac}
        onInstall={install}
      />
    </>
  );
};
