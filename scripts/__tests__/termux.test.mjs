import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const scriptDir = path.resolve(testDir, '..');
const repoRoot = path.resolve(scriptDir, '..');

const platform = path.join(scriptDir, 'platform.sh');
const setupTermux = path.join(repoRoot, 'setup-termux.sh');
const deploy = path.join(scriptDir, 'deploy.sh');
const nginxTemplate = path.join(scriptDir, 'nginx', 'server.conf');

const tempFiles = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vidix-termux-test-'));
  tempFiles.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempFiles.splice(0)) fs.rmSync(dir, { force: true, recursive: true, force: true });
});

// The platform helper reads PREFIX, so a fake Termux prefix is enough to
// make it take the Android branch.
function fakeTermuxPrefix() {
  const root = tempDir();
  const prefix = path.join(root, 'com.termux', 'files', 'usr');
  fs.mkdirSync(prefix, { recursive: true });
  return prefix;
}

function runScript(script, env = {}, args = []) {
  return spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, ...env },
  });
}

describe('platform helper', () => {
  it('picks Linux when it does not run in Termux', () => {
    const result = spawnSync('bash', ['-c', `source ${platform} && echo "$VIDIX_PLATFORM"`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: '' },
    });
    expect(result.stdout.trim()).toBe('linux');
  });

  it('picks Termux when it runs inside the Termux prefix', () => {
    const prefix = fakeTermuxPrefix();
    const result = spawnSync('bash', ['-c', `source ${platform} && echo "$VIDIX_PLATFORM"`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: prefix },
    });
    expect(result.stdout.trim()).toBe('termux');
  });

  it('puts the web root inside the Termux prefix on Android', () => {
    const prefix = fakeTermuxPrefix();
    const result = spawnSync('bash', ['-c', `source ${platform} && echo "$VIDIX_WEB_ROOT"`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: prefix },
    });
    expect(result.stdout.trim()).toBe(path.join(prefix, 'var', 'www', 'html'));
  });

  it('keeps the usual web root on a Raspberry Pi', () => {
    const result = spawnSync('bash', ['-c', `source ${platform} && echo "$VIDIX_WEB_ROOT"`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: '' },
    });
    expect(result.stdout.trim()).toBe('/var/www/html');
  });

  it('uses port 80 on Linux and 8080 on Android', () => {
    const prefix = fakeTermuxPrefix();
    const linux = spawnSync('bash', ['-c', `source ${platform} && echo "$VIDIX_HTTP_PORT"`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: '' },
    });
    const termux = spawnSync('bash', ['-c', `source ${platform} && echo "$VIDIX_HTTP_PORT"`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: prefix },
    });
    // Android does not let an ordinary app bind a port below 1024, so the
    // phone cannot use port 80 without root.
    expect(linux.stdout.trim()).toBe('80');
    expect(termux.stdout.trim()).toBe('8080');
  });

  it('does not use sudo on Android, where there is no root', () => {
    const prefix = fakeTermuxPrefix();
    const result = spawnSync('bash', ['-c', `source ${platform} && as_root echo ran`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: prefix },
    });
    expect(result.stdout.trim()).toBe('ran');
  });

  it('uses sudo on Linux', () => {
    // A fake sudo is put in front of the real one, so the test can see that
    // the command really went through sudo.
    const fake = tempDir();
    const fakeSudo = path.join(fake, 'sudo');
    fs.writeFileSync(fakeSudo, '#!/bin/sh\necho "sudo-was-called: $*"\n');
    fs.chmodSync(fakeSudo, 0o755);

    const result = spawnSync('bash', ['-c', `source ${platform} && as_root echo ran`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: '', PATH: fake + path.delimiter + process.env.PATH },
    });
    expect(result.stdout).toContain('sudo-was-called: echo ran');
  });
});

describe('Termux setup script', () => {
  it('refuses to run outside Termux', () => {
    const result = runScript(setupTermux, { PREFIX: '' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('only runs in Termux');
  });

  it('installs the packages that Termux actually ships', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // These are all official Termux packages, so nothing has to be compiled
    // on the phone and no root is needed.
    expect(source).toContain('nginx');
    expect(source).toContain('cloudflared');
    expect(source).toContain('nodejs-lts');
    expect(source).toContain('termux-services');
  });

  it('starts the services with runit instead of systemd', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    expect(source).toContain('$PREFIX/var/service');
    expect(source).toContain('sv up nginx');
    expect(source).toContain('sv up vidix-localshare');
    // Termux has no systemd, so the script must not try to use it.
    expect(source).not.toMatch(/systemctl\s+(start|enable|restart)/);
  });

  it('makes the services come back after a restart', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // Termux:Boot runs the scripts in this folder when the phone starts.
    expect(source).toContain('.termux/boot');
    expect(source).toContain('00-vidix');
    expect(source).toContain('termux-wake-lock');
  });

  it('asks for the battery optimisation to be turned off', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // Android stops the services when the phone is idle, unless the app is
    // exempted from the battery optimisation.
    expect(source).toMatch(/battery optimisation/i);
  });

  it('does not ask for root anywhere', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // Only the lines that actually run a command matter. A comment that
    // talks about root is fine.
    const commands = source
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    expect(commands).not.toMatch(/\bsudo\b/);
    expect(commands).not.toMatch(/\bsu\s+-c\b/);
    expect(commands).not.toMatch(/\btsu\b/);
  });
});

describe('nginx configuration', () => {
  it('is shared between the Raspberry Pi and the phone', () => {
    const template = fs.readFileSync(nginxTemplate, 'utf8');
    // The same file is used on both machines, with only the port and the
    // web root filled in.
    expect(template).toContain('__LISTEN_PORT__');
    expect(template).toContain('__WEB_ROOT__');
    expect(template).toContain('/vidix-emulator/');
    expect(template).toContain('/localshare/ws');
    expect(template).toContain('/textshare/ws');
    expect(template).toContain('/htmlstudio/');
  });

  it('has no placeholders left after it is filled in', () => {
    const root = tempDir();
    const filled = path.join(root, 'server.conf');
    const result = spawnSync(
      'bash',
      ['-c', `sed -e 's|__LISTEN_PORT__|8080|g' -e 's|__WEB_ROOT__|/tmp/www|g' ${nginxTemplate} > ${filled}`],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    const text = fs.readFileSync(filled, 'utf8');
    expect(text).not.toMatch(/__[A-Z_]+__/);
    expect(text).toContain('listen 8080 default_server;');
    expect(text).toContain('root /tmp/www;');
  });

  it('is used by the Raspberry Pi setup as well', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    // The configuration lives in one place, so the two machines cannot drift
    // apart.
    expect(setup).toContain('scripts/nginx/server.conf');
  });
});

describe('deploy script', () => {
  it('works the same way on both machines', () => {
    const source = fs.readFileSync(deploy, 'utf8');
    expect(source).toContain('scripts/platform.sh');
    expect(source).toContain('as_root');
    expect(source).toContain('vidix_restart_service localshare');
    expect(source).toContain('vidix_reload_web');
    // The old hardcoded paths would publish to the wrong place on Android.
    expect(source).not.toContain('/opt/localshare');
    expect(source).not.toContain('systemctl restart localshare.service');
  });

  it('still refuses an unknown option', () => {
    const result = runScript(deploy, {}, ['--nonsense']);
    expect(result.status).toBe(2);
  });
});

describe('the scripts find the platform helper', () => {
  it('the watchdog finds it next to itself', () => {
    const logFile = path.join(tempDir(), 'watchdog.log');
    const result = spawnSync('bash', [path.join(scriptDir, 'watchdog.sh')], {
      encoding: 'utf8',
      timeout: 60000,
      env: {
        ...process.env,
        PREFIX: '',
        VIDIX_WATCHDOG_LOG: logFile,
        VIDIX_WATCHDOG_RELAY_URL: 'http://127.0.0.1:59999/health',
        VIDIX_WATCHDOG_SITE_URL: 'http://127.0.0.1:59998/',
      },
    });
    // A wrong path here used to make the script stop before it checked
    // anything, and the machine was left without a watchdog.
    expect(result.stderr).not.toContain('No such file or directory');
    expect(result.stdout).toContain('The relay is not answering');
  });

  it('the deploy script finds it in the repository', () => {
    const result = spawnSync('bash', [deploy, '--nonsense'], {
      encoding: 'utf8',
      timeout: 60000,
      env: { ...process.env, PREFIX: '' },
    });
    // The unknown option is refused after the helper was read, so a broken
    // path would show up here as a different exit code.
    expect(result.status).toBe(2);
    expect(result.stderr).not.toContain('No such file or directory');
  });
});
