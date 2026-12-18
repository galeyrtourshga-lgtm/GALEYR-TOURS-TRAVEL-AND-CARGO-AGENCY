const SAFE_ORIGIN_PATTERN = /^https?:\/\/[a-zA-Z0-9.-]+(:\d{1,5})?$/;

/**
 * Validates and normalizes an application origin URL strictly before embedding
 * it in a downloadable Windows or Mac desktop launcher script.
 */
export function validateInstallerOrigin(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a valid web app URL (starting with https://).');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid web app URL format. Example: https://your-galeyr-domain.ai.studio');
  }

  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');

  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Only secure https:// URLs are allowed for the desktop installer.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URL must not contain credentials.');
  }

  const origin = parsed.origin;
  if (!SAFE_ORIGIN_PATTERN.test(origin)) {
    throw new Error('URL contains unsupported characters.');
  }

  return origin;
}

/**
 * Generates a readable Windows .cmd installer that creates a standalone
 * Desktop and Start Menu shortcut launching GALEYR ERP via Chrome or Edge
 * in app mode (no browser tabs or address bar), then opens the app live.
 */
export function buildWindowsCmdInstaller(rawOrigin: string): string {
  const origin = validateInstallerOrigin(rawOrigin);

  const lines = [
    '@echo off',
    'setlocal EnableExtensions',
    'title GALEYR Cargo ^& Travel ERP - Desktop App Installer',
    `set "GALEYR_URL=${origin}"`,
    'set "GALEYR_NAME=GALEYR Cargo ERP"',
    '',
    'echo ========================================================',
    'echo   GALEYR Cargo ^& Travel ERP - Online Desktop Installer',
    'echo ========================================================',
    'echo.',
    'echo Connecting to: %GALEYR_URL%',
    'echo.',
    '',
    'set "GALEYR_BIN="',
    'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" set "GALEYR_BIN=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined GALEYR_BIN if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" set "GALEYR_BIN=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined GALEYR_BIN if exist "%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe" set "GALEYR_BIN=%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined GALEYR_BIN if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" set "GALEYR_BIN=%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if not defined GALEYR_BIN if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" set "GALEYR_BIN=%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe"',
    '',
    'if defined GALEYR_BIN (',
    '  echo Found browser engine: %GALEYR_BIN%',
    '  echo Creating Desktop and Start Menu shortcuts...',
    '  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; foreach ($dir in @([Environment]::GetFolderPath(\'Desktop\'), [Environment]::GetFolderPath(\'Programs\'))) { $lnk = $ws.CreateShortcut((Join-Path $dir ($env:GALEYR_NAME + \'.lnk\'))); $lnk.TargetPath = $env:GALEYR_BIN; $lnk.Arguments = \'--app=\' + $env:GALEYR_URL; $lnk.Description = \'GALEYR Cargo and Travel ERP (Online)\'; $lnk.Save() }"',
    '  echo.',
    '  echo [OK] Installed successfully!',
    '  echo Look for "GALEYR Cargo ERP" on your Desktop and Start Menu.',
    '  echo Launching GALEYR Cargo ERP now...',
    '  start "" "%GALEYR_BIN%" --app="%GALEYR_URL%"',
    ') else (',
    '  echo Chrome or Microsoft Edge was not found in standard folders.',
    '  echo Creating a web shortcut on your Desktop...',
    '  (',
    '    echo [InternetShortcut]',
    '    echo URL=%GALEYR_URL%',
    '  ) > "%USERPROFILE%\\Desktop\\GALEYR Cargo ERP.url"',
    '  echo [OK] Shortcut created on your Desktop.',
    '  start "" "%GALEYR_URL%"',
    ')',
    '',
    'echo.',
    'pause',
    '',
  ];

  return lines.join('\r\n');
}

/**
 * Generates a simple Windows Internet Shortcut (.url) file.
 */
export function buildWindowsUrlShortcut(rawOrigin: string): string {
  const origin = validateInstallerOrigin(rawOrigin);
  return ['[InternetShortcut]', `URL=${origin}`, ''].join('\r\n');
}

/**
 * Generates a Mac .command script that creates a standalone launcher shortcut
 * on the Desktop and opens GALEYR ERP online in Chrome app mode (or default browser).
 */
export function buildMacCommandInstaller(rawOrigin: string): string {
  const origin = validateInstallerOrigin(rawOrigin);

  const lines = [
    '#!/bin/bash',
    'set -euo pipefail',
    '',
    `GALEYR_URL='${origin}'`,
    'APP_DIR="$HOME/Desktop/GALEYR Cargo ERP.app"',
    'CONTENTS_DIR="$APP_DIR/Contents"',
    'MACOS_DIR="$CONTENTS_DIR/MacOS"',
    '',
    'echo "======================================================="',
    'echo "  GALEYR Cargo & Travel ERP - Mac Desktop Installer"',
    'echo "======================================================="',
    'echo "Connecting to: $GALEYR_URL"',
    '',
    'mkdir -p "$MACOS_DIR"',
    '',
    'cat > "$CONTENTS_DIR/Info.plist" <<EOF',
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>CFBundleName</key>',
    '  <string>GALEYR Cargo ERP</string>',
    '  <key>CFBundleDisplayName</key>',
    '  <string>GALEYR Cargo ERP</string>',
    '  <key>CFBundleIdentifier</key>',
    '  <string>com.galeyr.cargo.erp</string>',
    '  <key>CFBundleVersion</key>',
    '  <string>1.0</string>',
    '  <key>CFBundleExecutable</key>',
    '  <string>launch</string>',
    '  <key>CFBundlePackageType</key>',
    '  <string>APPL</string>',
    '</dict>',
    '</plist>',
    'EOF',
    '',
    'cat > "$MACOS_DIR/launch" <<EOF',
    '#!/bin/bash',
    'if [ -d "/Applications/Google Chrome.app" ]; then',
    `  open -na "Google Chrome" --args --app='${origin}'`,
    'else',
    `  open '${origin}'`,
    'fi',
    'EOF',
    'chmod +x "$MACOS_DIR/launch"',
    '',
    'echo ""',
    'echo "[OK] Installed! Double-click GALEYR Cargo ERP on your Desktop anytime."',
    'open "$APP_DIR"',
    '',
  ];

  return lines.join('\n');
}

export type DesktopInstallerPlatform = 'windows' | 'windows-url' | 'mac';

export function generateDesktopInstaller(
  platform: DesktopInstallerPlatform,
  rawOrigin: string
): { filename: string; contentType: string; content: string } {
  if (platform === 'windows') {
    return {
      filename: 'GALEYR-ERP-Windows-Install.cmd',
      contentType: 'application/octet-stream',
      content: buildWindowsCmdInstaller(rawOrigin),
    };
  }
  if (platform === 'windows-url') {
    return {
      filename: 'GALEYR-Cargo-ERP.url',
      contentType: 'application/internet-shortcut; charset=utf-8',
      content: buildWindowsUrlShortcut(rawOrigin),
    };
  }
  return {
    filename: 'GALEYR-ERP-Mac-Install.command',
    contentType: 'application/octet-stream',
    content: buildMacCommandInstaller(rawOrigin),
  };
}
