import { afterEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const scriptDir = path.resolve(testDir, '..');
const repoRoot = path.resolve(scriptDir, '..');
const hookScript = path.join(scriptDir, 'deploy-webhook.mjs');
const running = [];

afterEach(async () => {
  for (const child of running.splice(0)) {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
  }
});

function startHook(env = {}) {
  const port = 3090 + running.length + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, [hookScript], {
    env: {
      ...process.env,
      DEPLOY_HOOK_PORT: String(port),
      DEPLOY_HOOK_SECRET: 'test-secret',
      DEPLOY_HOOK_LOG: path.join(os.tmpdir(), 'vidix-hook-test-' + port + '.log'),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.push(child);
  return { child, port };
}

async function waitForPort(port, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/health');
      if (response.ok) return true;
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

describe('deploy hook', () => {
  it('answers a health check', async () => {
    const { port } = startHook();
    expect(await waitForPort(port)).toBe(true);
    const response = await fetch('http://127.0.0.1:' + port + '/health');
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
  });

  it('refuses a request without the secret', async () => {
    const { port } = startHook();
    expect(await waitForPort(port)).toBe(true);
    const response = await fetch('http://127.0.0.1:' + port + '/', {
      method: 'POST',
      body: 'secret=wrong',
    });
    expect(response.status).toBe(401);
  });

  it('refuses a request with a wrong signature', async () => {
    const { port } = startHook();
    expect(await waitForPort(port)).toBe(true);
    const response = await fetch('http://127.0.0.1:' + port + '/', {
      method: 'POST',
      headers: { 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64) },
      body: '{}',
    });
    expect(response.status).toBe(401);
  });

  it('refuses everything when no secret is configured', async () => {
    const { port } = startHook({ DEPLOY_HOOK_SECRET: '' });
    expect(await waitForPort(port)).toBe(true);
    const response = await fetch('http://127.0.0.1:' + port + '/', {
      method: 'POST',
      body: 'secret=anything',
    });
    expect(response.status).toBe(503);
  });

  it('accepts a request with the right signature', async () => {
    const { port } = startHook();
    expect(await waitForPort(port)).toBe(true);
    const body = '{"ref":"main"}';
    const signature =
      'sha256=' + crypto.createHmac('sha256', 'test-secret').update(body).digest('hex');
    const response = await fetch('http://127.0.0.1:' + port + '/', {
      method: 'POST',
      headers: { 'X-Hub-Signature-256': signature },
      body,
    });
    expect(response.status).toBe(202);
  });

  it('accepts a request with the secret in the form body', async () => {
    const { port } = startHook();
    expect(await waitForPort(port)).toBe(true);
    const response = await fetch('http://127.0.0.1:' + port + '/', {
      method: 'POST',
      body: 'secret=test-secret',
    });
    expect(response.status).toBe(202);
  });

  it('refuses a GET on the hook path', async () => {
    const { port } = startHook();
    expect(await waitForPort(port)).toBe(true);
    const response = await fetch('http://127.0.0.1:' + port + '/');
    expect(response.status).toBe(405);
  });

  it('only listens on the loopback interface', async () => {
    const { port } = startHook();
    expect(await waitForPort(port)).toBe(true);
    // The hook must not be reachable from the network, so the listener has to
    // be bound to 127.0.0.1 rather than every interface.
    const { spawnSync } = await import('node:child_process');
    const result = spawnSync('ss', ['-ltn'], { encoding: 'utf8' });
    if (result.status !== 0) return; // ss is not available here.
    const line = result.stdout.split('\n').find((row) => row.includes(':' + port));
    expect(line).toBeTruthy();
    expect(line).toContain('127.0.0.1:' + port);
  });
});

describe('deploy script', () => {
  it('rejects an unknown option', () => {
    const result = spawnSync(
      'bash',
      [path.join(scriptDir, 'deploy.sh'), '--nonsense'],
      { encoding: 'utf8', timeout: 15000 }
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Unknown option');
  });

  it('publishes the home page from the repository, not from a copy in the script', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    const deploy = fs.readFileSync(path.join(scriptDir, 'deploy.sh'), 'utf8');
    expect(setup).toContain('site/home.html');
    expect(deploy).toContain('site/home.html');
    // The page has to live in one place, otherwise the two can drift apart.
    expect(setup).not.toContain("<< 'EOF'\n<!DOCTYPE html>");
  });

  it('fetches before it looks for the branch', () => {
    const deploy = fs.readFileSync(path.join(scriptDir, 'deploy.sh'), 'utf8');
    const fetchAt = deploy.indexOf('git fetch origin');
    const checkAt = deploy.indexOf('git rev-parse --verify "origin/$BRANCH"');
    expect(fetchAt).toBeGreaterThan(-1);
    expect(checkAt).toBeGreaterThan(-1);
    // On a fresh clone the branch is not known yet, so a check before the
    // fetch would wrongly report it missing and publish the old code.
    expect(fetchAt).toBeLessThan(checkAt);
  });

  it('does not stop when the ownership of the web root cannot be changed', () => {
    const deploy = fs.readFileSync(path.join(scriptDir, 'deploy.sh'), 'utf8');
    // The files are already published at that point, so a permissions
    // problem must not abort the rest of the deployment.
    expect(deploy).toMatch(/chown[^\n]*\|\|\s*\\?\s*$/m);
  });
});
