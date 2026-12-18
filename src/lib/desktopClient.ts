import type { GaleyrDesktopAPI } from '../../electron/types.ts';

declare global {
  interface Window {
    galeyrDesktop?: GaleyrDesktopAPI;
  }
}

let cachedServerUrl = '';

export function getDesktopBridge(): GaleyrDesktopAPI | null {
  if (typeof window === 'undefined') return null;
  return window.galeyrDesktop?.isDesktop ? window.galeyrDesktop : null;
}

export function isDesktopApp(): boolean {
  return Boolean(getDesktopBridge());
}

export async function initDesktopApiBaseUrl(): Promise<string> {
  const bridge = getDesktopBridge();
  if (!bridge) return '';
  try {
    const cfg = await bridge.getConfig();
    cachedServerUrl = String(cfg.serverUrl || '').replace(/\/+$/, '');
    return cachedServerUrl;
  } catch {
    return '';
  }
}

export function setCachedDesktopApiBaseUrl(url: string): void {
  cachedServerUrl = String(url || '').replace(/\/+$/, '');
}

export function getCachedDesktopApiBaseUrl(): string {
  return cachedServerUrl;
}

/**
 * In the web app, keeps API requests relative (/api/...).
 * In the standalone Electron desktop app (loaded from local dist-desktop/),
 * prefixes requests with the configured central HTTPS backend URL.
 */
export function resolveApiUrl(input: string): string {
  if (!isDesktopApp()) return input;
  if (/^https?:\/\//i.test(input)) return input;
  const base = cachedServerUrl;
  if (!base) return input;
  const normalizedPath = input.startsWith('/') ? input : `/${input}`;
  return `${base}${normalizedPath}`;
}
