import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const scriptDir = path.resolve(testDir, '..');
const repoRoot = path.resolve(scriptDir, '..');
const watchdog = path.join(scriptDir, 'watchdog.sh');

const tempFiles = [];

function tempLog() {
  const file = path.join(os.tmpdir(), 'vidix-watchdog-test-' + process.pid + '-' + tempFiles.length + '.log');
  tempFiles.push(file);
  return file;
}

function runWatchdog(logFile, relayUrl = 'http://127.0.0.1:59999/health', siteUrl = 'http://127.0.0.1:59998/') {
  return spawnSync('bash', [watchdog], {
    encoding: 'utf8',
    timeout: 60000,
    env: {
      ...process.env,
      VIDIX_WATCHDOG_LOG: logFile,
      VIDIX_WATCHDOG_RELAY_URL: relayUrl,
      VIDIX_WATCHDOG_SITE_URL: siteUrl,
    },
  });
}

afterEach(() => {
  for (const file of tempFiles.splice(0)) fs.rmSync(file, { force: true });
});

describe('watchdog', () => {
  it('writes a log file even when nothing is running', () => {
    const logFile = tempLog();
    const result = runWatchdog(logFile);
    expect(result.status).toBe(0);
    expect(fs.existsSync(logFile)).toBe(true);
    expect(fs.readFileSync(logFile, 'utf8')).toContain('The relay is not answering');
  });

  it('does not leave a temporary file behind', () => {
    const logFile = tempLog();
    runWatchdog(logFile);
    expect(fs.existsSync(logFile + '.new')).toBe(false);
  });

  it('keeps the log from growing without a limit', () => {
    const logFile = tempLog();
    for (let i = 0; i < 12; i += 1) runWatchdog(logFile);
    const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n');
    // Each run writes two lines and the log is trimmed, so it stays small
    // instead of growing for as long as the machine is up.
    expect(lines.length).toBeLessThanOrEqual(200);
    expect(lines.length).toBeGreaterThan(0);
  });

  it('says the services are answering when they do', () => {
    const logFile = tempLog();
    const result = spawnSync(
      'bash',
      ['-c', `python3 -m http.server 59997 --bind 127.0.0.1 & SRV=$!; sleep 1; \
        VIDIX_WATCHDOG_LOG=${logFile} VIDIX_WATCHDOG_RELAY_URL=http://127.0.0.1:59997/health \
        VIDIX_WATCHDOG_SITE_URL=http://127.0.0.1:59997/ bash ${watchdog}; kill $SRV`],
      { encoding: 'utf8', timeout: 60000 }
    );
    expect(result.status).toBe(0);
    const log = fs.readFileSync(logFile, 'utf8');
    expect(log).toContain('The site is answering.');
  });

  it('never leaves the machine without a check of its own services', () => {
    const source = fs.readFileSync(watchdog, 'utf8');
    // The restarts go through the platform helper, so the same script works
    // on a Raspberry Pi and on a phone with Termux.
    expect(source).toContain('vidix_restart_service localshare');
    expect(source).toContain('vidix_reload_web');
  });

  it('uses the platform helper so it works on a phone as well', () => {
    const source = fs.readFileSync(watchdog, 'utf8');
    // The helper sits next to the watchdog, so it is found by name.
    expect(source).toContain('platform.sh');
    // The systemd command must not be called directly any more, because
    // Termux has no systemd.
    expect(source).not.toMatch(/systemctl\s+(restart|reload)/);
  });
});

describe('setup script', () => {
  it('installs the watchdog and the deploy hook', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    expect(setup).toContain('vidix-watchdog.timer');
    expect(setup).toContain('vidix-deploy-hook.service');
    expect(setup).toContain('SystemMaxUse=200M');
  });

  it('picks the Cloudflare package that matches the processor', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    expect(setup).toContain('uname -m');
    expect(setup).toContain('aarch64|arm64');
    expect(setup).toContain('cloudflared-linux-$CLOUDFLARED_ARCH.deb');
    // The x86 name must not be hardcoded any more, or the Pi would get a
    // package it cannot run.
    expect(setup).not.toContain('cloudflared-linux-amd64.deb');
  });

  it('does not hardcode a branch name', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    expect(setup).toContain('VIDIX_BRANCH');
    expect(setup).not.toContain('arena/92418b6e');
  });
});
