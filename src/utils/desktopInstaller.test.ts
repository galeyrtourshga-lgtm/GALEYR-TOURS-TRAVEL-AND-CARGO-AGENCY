import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMacCommandInstaller,
  buildWindowsCmdInstaller,
  buildWindowsUrlShortcut,
  generateDesktopInstaller,
  validateInstallerOrigin,
} from './desktopInstaller';

test('validateInstallerOrigin accepts clean https origins and localhost http only', () => {
  assert.equal(
    validateInstallerOrigin('https://galeyr-cargo.ai.studio/settings?tab=1'),
    'https://galeyr-cargo.ai.studio'
  );
  assert.equal(
    validateInstallerOrigin('http://localhost:3000/dashboard'),
    'http://localhost:3000'
  );
  assert.equal(
    validateInstallerOrigin('http://127.0.0.1:3000/'),
    'http://127.0.0.1:3000'
  );
});

test('validateInstallerOrigin rejects insecure schemes, credentials, and injection payloads', () => {
  assert.throws(() => validateInstallerOrigin(''));
  assert.throws(() => validateInstallerOrigin('http://example.com'));
  assert.throws(() => validateInstallerOrigin('javascript:alert(1)'));
  assert.throws(() => validateInstallerOrigin('https://user:pass@example.com'));
  assert.throws(() => validateInstallerOrigin('https://example.com & calc.exe'));
  assert.throws(() => validateInstallerOrigin("https://example.com';rm -rf /"));
  assert.throws(() => validateInstallerOrigin('https://example.com\r\necho hacked'));
});

test('generateDesktopInstaller outputs safe Windows CMD, Windows URL, and Mac launchers', () => {
  const win = generateDesktopInstaller('windows', 'https://galeyr-cargo.ai.studio/dashboard');
  assert.equal(win.filename, 'GALEYR-ERP-Windows-Install.cmd');
  assert.ok(win.content.includes('set "GALEYR_URL=https://galeyr-cargo.ai.studio"'));
  assert.ok(win.content.includes('--app='));
  assert.ok(win.content.includes('\r\n'));

  const url = buildWindowsUrlShortcut('https://galeyr-cargo.ai.studio/');
  assert.equal(url, '[InternetShortcut]\r\nURL=https://galeyr-cargo.ai.studio\r\n');

  const mac = buildMacCommandInstaller('https://galeyr-cargo.ai.studio/');
  assert.ok(mac.startsWith('#!/bin/bash\n'));
  assert.ok(mac.includes("GALEYR_URL='https://galeyr-cargo.ai.studio'"));
  assert.ok(mac.includes('GALEYR Cargo ERP.app'));

  assert.equal(
    buildWindowsCmdInstaller('https://galeyr-cargo.ai.studio/').includes('curl '),
    false
  );
});
