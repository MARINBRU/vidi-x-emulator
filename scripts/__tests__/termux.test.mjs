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

  it('knows the name the services really have', () => {
    const prefix = fakeTermuxPrefix();
    const result = spawnSync(
      'bash',
      ['-c', `source ${platform} && echo "$(vidix_service_name localshare) $(vidix_service_name nginx) $(vidix_service_name deploy-hook)"`],
      { encoding: 'utf8', env: { ...process.env, PREFIX: prefix } },
    );
    // The services on Android carry the vidix- prefix, because the names
    // have to stay clear of the ones the Termux packages bring.
    expect(result.stdout.trim()).toBe('vidix-localshare vidix-nginx vidix-deploy-hook');
  });

  it('keeps the plain names on a Raspberry Pi', () => {
    const result = spawnSync(
      'bash',
      ['-c', `source ${platform} && echo "$(vidix_service_name localshare) $(vidix_service_name nginx)"`],
      { encoding: 'utf8', env: { ...process.env, PREFIX: '' } },
    );
    expect(result.stdout.trim()).toBe('localshare nginx');
  });

  it('exports the runit environment the sv command needs', () => {
    const prefix = fakeTermuxPrefix();
    const result = spawnSync('bash', ['-c', `source ${platform} && echo "$SVDIR|$LOGDIR"`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: prefix },
    });
    // Without SVDIR the sv command refuses to work at all.
    const [svdir, logdir] = result.stdout.trim().split('|');
    expect(svdir).toBe(path.join(prefix, 'var', 'service'));
    expect(logdir).toBe(path.join(prefix, 'var', 'log'));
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

  it('knows the name the old chess service had on the phone', () => {
    const prefix = fakeTermuxPrefix();
    const result = spawnSync('bash', ['-c', `source ${platform} && vidix_service_name chess`], {
      encoding: 'utf8',
      env: { ...process.env, PREFIX: prefix },
    });
    // The service is gone, but a phone that was set up before still has it
    // under this name, and the name is needed to take it off.
    expect(result.stdout.trim()).toBe('vidix-chess');
  });

  it('takes the old chess service off the phone', () => {
    const prefix = fakeTermuxPrefix();
    const serviceDir = path.join(prefix, 'var', 'service', 'vidix-chess');
    const filesDir = path.join(prefix, 'var', 'lib', 'vidix', 'chess');
    fs.mkdirSync(serviceDir, { recursive: true });
    fs.writeFileSync(path.join(serviceDir, 'run'), '#!/bin/sh\nexec node server.mjs\n');
    fs.mkdirSync(filesDir, { recursive: true });
    fs.writeFileSync(path.join(filesDir, 'server.mjs'), '// the old service');

    // A fake sv stands in for the supervisor, so the test can see that the
    // service is taken out of it. It writes down what it was asked to do,
    // because the helper does not let its answer through.
    const fake = tempDir();
    const fakeSv = path.join(fake, 'sv');
    const svLog = path.join(fake, 'sv.log');
    fs.writeFileSync(fakeSv, `#!/bin/sh\necho "sv: $*" >> "${svLog}"\n`);
    fs.chmodSync(fakeSv, 0o755);

    const result = spawnSync(
      'bash',
      ['-c', `source ${platform} && vidix_remove_service chess "${filesDir}" ""`],
      {
        encoding: 'utf8',
        env: { ...process.env, PREFIX: prefix, PATH: fake + path.delimiter + process.env.PATH },
      }
    );
    expect(result.status, result.stderr).toBe(0);

    // The service is out of the supervisor, and nothing of it is left.
    const calls = fs.readFileSync(svLog, 'utf8');
    expect(calls).toContain('sv: disable vidix-chess');
    expect(calls).toContain('sv: down vidix-chess');
    expect(fs.existsSync(serviceDir)).toBe(false);
    expect(fs.existsSync(filesDir)).toBe(false);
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
    expect(source).toContain('sv-enable');
    expect(source).toContain('vidix-localshare');
    expect(source).toContain('vidix-nginx');
    // Termux has no systemd, so the script must not try to use it.
    expect(source).not.toMatch(/systemctl\s+(start|enable|restart)/);
  });

  it('uses the Termux service commands and not the runit ones', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // Only the lines that run a command matter. A comment that talks about
    // the difference is fine.
    const commands = source
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    // "sv enable" is a different command from "sv-enable". It does not
    // remove the down file, so the service would not come back after a
    // restart.
    expect(commands).not.toMatch(/\bsv\s+enable\b/);
    expect(commands).not.toMatch(/\bsv\s+disable\b/);
    expect(commands).toContain('sv-enable');
  });

  it('writes its own nginx configuration', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // The package's own nginx.conf has a server block that would answer on
    // the same port, and a package upgrade would put it back.
    expect(source).toContain('vidix-server.conf');
    expect(source).toContain('vidix.conf');
    expect(source).toContain('nginx -t');
  });

  it('makes the services come back after a restart', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // Termux:Boot runs the scripts in this folder when the phone starts.
    expect(source).toContain('.termux/boot');
    expect(source).toContain('00-vidix');
    expect(source).toContain('termux-wake-lock');
    // The supervisor is what starts the enabled services, so the boot
    // script has to start it.
    expect(source).toContain('start-services.sh');
  });

  it('exports the runit environment the sv command needs', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // The sv command refuses to work without SVDIR, and the profile script
    // only sets it for a new shell.
    expect(source).toContain('export SVDIR=');
    expect(source).toContain('export LOGDIR=');
  });

  it('runs the watchdog as a service and through cron', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // Android has no timers, so the cron daemon does the scheduling. The
    // service that waits between the checks is kept as well, because the
    // supervisor watches it, so the watchdog still runs if the crontab is
    // ever lost. Both of them run the same script.
    expect(source).toContain('vidix-watchdog');
    expect(source).toContain('sleep 300');
    expect(source).toContain('crontab');
    expect(source).toContain('scripts/watchdog.sh');
  });

  it('installs the cron daemon from the official package', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // cronie is an official Termux package, and it ships a runit service
    // called crond.
    expect(source).toContain('cronie');
    expect(source).toContain('sv-enable crond');
  });

  it('gives the cron job the environment it needs', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // A job started by cron gets almost nothing. The paths the script
    // needs have to be written into the crontab, because a job does not
    // know where Termux lives.
    expect(source).toMatch(/SHELL=\$PREFIX\/bin\/bash/);
    expect(source).toMatch(/PATH=\$PREFIX\/bin/);
    expect(source).toMatch(/PREFIX=\$PREFIX/);
    expect(source).toMatch(/SVDIR=\$SERVICE_DIR/);
    expect(source).toMatch(/LOGDIR=\$LOG_DIR/);
    expect(source).toMatch(/\*\/5 \* \* \* \* \$PREFIX\/bin\/bash/);
  });

  it('replaces its own crontab block instead of piling them up', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // Running the setup twice must not leave two watchdog jobs behind, so
    // the block is marked at both ends and the old one is taken out.
    expect(source).toContain('# vidix-watchdog:start');
    expect(source).toContain('# vidix-watchdog:end');
    expect(source).toContain('awk');
  });

  it('says plainly that the tunnel did not start', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // The tunnel is reported as running only when it really was started.
    // Saying so when it was not leaves the person looking in the wrong
    // place for the fault.
    expect(source).not.toContain('sv-enable cloudflared 2>/dev/null || true');
    expect(source).toContain('The tunnel did not start');
    expect(source).toContain('pkg install cloudflared');
  });

  it('checks that the token holds a token', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // A file that was never filled in, or that holds something else, is
    // noticed here rather than much later by the daemon.
    expect(source).toContain('does not hold a Cloudflare token');
    expect(source).toContain('"$TOKEN_FILE"');
  });

  it('warns when the shell does not know where the services are', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // The sv command reads SVDIR, and the profile only sets it when a
    // shell starts. A shell opened before the packages were installed
    // looks in /var/service, which does not exist on Android.
    expect(source).toContain('start-services.sh');
    expect(source).toMatch(/if \[\[ -z "\$\{SVDIR:-\}" \]\]/);
  });

  it('writes a crontab that cronie can read', () => {
    // The crontab is checked here with the rules of cronie itself, the
    // daemon that reads it. The daemon was read to find them: a line that
    // is not a comment is either an environment line of the form
    // NAME=value, or a job of five fields and a command. Anything else
    // makes the daemon refuse the whole file.
    const source = fs.readFileSync(setupTermux, 'utf8');
    const block = source.slice(
      source.indexOf('cat > "$CRONTAB_FILE" << EOF'),
      source.indexOf('# vidix-watchdog:end'),
    );

    const lines = block
      .split('\n')
      .map((line) => line.replace(/^\s*cat > "\$CRONTAB_FILE" << EOF$/, ''))
      .filter((line) => line.trim() && !line.trim().startsWith('#'));

    expect(lines.length).toBeGreaterThan(0);

    for (const line of lines) {
      const environment = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
      if (environment) continue;

      const fields = line.trim().split(/\s+/);
      expect(fields.length).toBeGreaterThanOrEqual(6);
      for (const field of fields.slice(0, 5)) {
        expect(field).toMatch(/^[\d*,\-/]+$/);
      }
    }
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

describe('the tunnel step of the setup', () => {
  // The step is taken out of the script and run on its own, so that each
  // of the things that can go wrong is checked with the real text.
  function tunnelStep() {
    const source = fs.readFileSync(setupTermux, 'utf8');
    const start = source.indexOf('if [[ -n "${VIDIX_CLOUDFLARE_TOKEN:-}" ]]');
    const end = source.indexOf('# 7. Start everything and make it survive a reboot.');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // The step uses the path of the token, which the script works out at
    // the top, so it is worked out here as well. It also uses the helper
    // that starts a service, which is written in the step before.
    const helperStart = source.indexOf('wait_for_supervisor() {');
    const helperEnd = source.indexOf('# The relay listens on the loopback interface only');
    expect(helperStart).toBeGreaterThan(-1);
    expect(helperEnd).toBeGreaterThan(helperStart);
    return (
      'TOKEN_FILE="${VIDIX_CLOUDFLARE_TOKEN_FILE:-$HOME/.cloudflared/token}"\n' +
      source.slice(helperStart, helperEnd) +
      source.slice(start, end)
    );
  }

  // A stand-in for the Termux command that starts a service. It does
  // nothing, and it fails when the test says it should.
  function fakeSvEnable(fails) {
    const dir = tempDir();
    const script = path.join(dir, 'sv-enable');
    fs.writeFileSync(
      script,
      `#!/usr/bin/env bash\nif [[ "${fails ? 'true' : 'false'}" == "true" ]]; then\n  echo "fail: cloudflared: unable to change to service directory" >&2\n  exit 1\nfi\nexit 0\n`,
      { mode: 0o755 },
    );
    return dir;
  }

  // A stand-in for the cloudflared program, so that the step can tell it
  // is there.
  function fakeCloudflared() {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'cloudflared'), '#!/usr/bin/env bash\nexit 0\n', {
      mode: 0o755,
    });
    return dir;
  }

  function runTunnelStep({ token, program = true, fails = false } = {}) {
    const home = tempDir();
    const prefix = path.join(home, 'prefix');
    const serviceDir = path.join(prefix, 'var', 'service');
    const logDir = path.join(prefix, 'var', 'log');
    fs.mkdirSync(logDir, { recursive: true });
    fs.mkdirSync(serviceDir, { recursive: true });

    // The service of the tunnel, with the folder the supervisor puts in it.
    // Without it the setup would wait for the supervisor, which is what
    // happens on a phone where the service was just written.
    const service = path.join(serviceDir, 'vidix-cloudflared');
    fs.mkdirSync(path.join(service, 'supervise'), { recursive: true });
    fs.writeFileSync(path.join(service, 'supervise', 'ok'), '');

    if (token !== undefined) {
      fs.mkdirSync(path.join(home, '.cloudflared'), { recursive: true });
      fs.writeFileSync(path.join(home, '.cloudflared', 'token'), token);
    }

    const bin = fakeSvEnable(fails);
    const pathDirs = program ? `${fakeCloudflared()}:${bin}` : bin;
    const script = path.join(home, 'step.sh');
    fs.writeFileSync(script, tunnelStep());

    const result = spawnSync('bash', [script], {
      encoding: 'utf8',
      timeout: 60000,
      env: {
        ...process.env,
        HOME: home,
        PREFIX: prefix,
        SVDIR: serviceDir,
        LOGDIR: logDir,
        LOG_DIR: logDir,
        SERVICE_DIR: serviceDir,
        HTTP_PORT: '8080',
        PATH: `${pathDirs}:${process.env.PATH}`,
      },
    });
    return result;
  }

  it('says the tunnel is running when it started', () => {
    const result = runTunnelStep({ token: 'eyJhIjoiabc' });
    expect(result.stdout).toContain('The tunnel is running');
  });

  it('says the tunnel did not start when it did not', () => {
    const result = runTunnelStep({ token: 'eyJhIjoiabc', fails: true });
    // The old text claimed the tunnel was running even when the command
    // had failed, which sent the person looking in the wrong place.
    expect(result.stdout).not.toContain('The tunnel is running');
    expect(result.stderr).toContain('The tunnel did not start');
    // The reason the command gave is passed on.
    expect(result.stderr).toContain('unable to change to service directory');
  });

  it('says when there is no token at all', () => {
    const result = runTunnelStep({});
    expect(result.stdout).toContain('No tunnel token found');
  });

  it('says when the token file is empty', () => {
    const result = runTunnelStep({ token: '' });
    expect(result.stdout).toContain('is empty');
    expect(result.stdout).not.toContain('The tunnel is running');
  });

  it('says when the file holds something that is not a token', () => {
    const result = runTunnelStep({ token: 'real token' });
    expect(result.stderr).toContain('does not hold a Cloudflare token');
    expect(result.stdout).not.toContain('The tunnel is running');
  });

  it('says when the cloudflared program is not installed', () => {
    const result = runTunnelStep({ token: 'eyJhIjoiabc', program: false });
    expect(result.stderr).toContain('The cloudflared program is not installed');
    expect(result.stderr).toContain('pkg install cloudflared');
    expect(result.stdout).not.toContain('The tunnel is running');
  });
});

describe('the tunnel service', () => {
  it('is written by the setup and not taken from the package', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // The cloudflared package of version 2026.6.1 installs the program and
    // nothing else, so there was no service to start and no tunnel. The
    // service is written here so that it is there on every version.
    expect(source).toContain('vidix-cloudflared');
    expect(source).toContain('exec $PREFIX/bin/cloudflared');
    expect(source).toContain('--token-file $TOKEN_FILE');
    // The service of the package is turned off, so that two connectors do
    // not fight over the same tunnel.
    expect(source).toContain('sv-disable cloudflared');
  });

  it('turns the update check off', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // The program replaces its own file with a Linux build when it finds a
    // new version, and that build cannot run on Android. The flag is the
    // one Cloudflare's own Linux service uses.
    expect(source).toContain('cloudflared --no-autoupdate tunnel run');
  });

  it('writes its output through the logger like the other services', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    expect(source).toMatch(/for service in .*vidix-cloudflared/);
  });
});

describe('starting the services', () => {
  // The supervisor does not watch the service folder for changes. It looks
  // through it every few seconds, and only when it has found a service does
  // the "supervise" folder appear inside it. Until then there is nothing
  // for "sv up" to talk to, and it says:
  //
  //     warning: <service>: unable to open supervise/ok: file does not exist
  //
  // A service that was just written therefore has to be waited for before
  // it is started. Without the wait, a service that is new fails to start
  // while the ones that were there already start, and the difference looks
  // random.
  function helpers() {
    const source = fs.readFileSync(setupTermux, 'utf8');
    const start = source.indexOf('wait_for_supervisor() {');
    const end = source.indexOf('# The relay listens on the loopback interface only');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return source.slice(start, end);
  }

  // The helpers are taken out of the script and run on their own, so that
  // each of the things that can go wrong is checked with the real text.
  function runHelper(body, { supervised = true } = {}) {
    const home = tempDir();
    const prefix = path.join(home, 'prefix');
    const serviceDir = path.join(prefix, 'var', 'service');
    const service = path.join(serviceDir, 'vidix-cloudflared');
    fs.mkdirSync(service, { recursive: true });

    if (supervised) {
      fs.mkdirSync(path.join(service, 'supervise'), { recursive: true });
      fs.writeFileSync(path.join(service, 'supervise', 'ok'), '');
    }

    // A stand-in for the Termux command that starts a service. It leaves a
    // mark behind, so the test can tell whether it was called at all.
    const bin = tempDir();
    const marker = path.join(bin, 'called');
    fs.writeFileSync(
      path.join(bin, 'sv-enable'),
      `#!/usr/bin/env bash\necho called > ${marker}\nexit 0\n`,
      { mode: 0o755 },
    );

    const script = path.join(home, 'helper.sh');
    fs.writeFileSync(script, `SERVICE_DIR=${serviceDir}\n` + helpers() + '\n' + body);

    const result = spawnSync('bash', [script], {
      encoding: 'utf8',
      timeout: 60000,
      env: {
        ...process.env,
        HOME: home,
        PREFIX: prefix,
        SVDIR: serviceDir,
        VIDIX_SUPERVISOR_TRIES: '2',
        PATH: `${bin}:${process.env.PATH}`,
      },
    });
    return { result, called: fs.existsSync(marker) };
  }

  it('waits for the supervisor to take up a new service', () => {
    const { result } = runHelper(
      'if wait_for_supervisor vidix-cloudflared; then echo "supervised"; else echo "not supervised"; fi\n',
    );
    expect(result.stdout).toContain('supervised');
    expect(result.stdout).not.toContain('not supervised');
  });

  it('gives up when the supervisor never takes the service up', () => {
    const { result } = runHelper(
      'if wait_for_supervisor vidix-cloudflared; then echo "supervised"; else echo "not supervised"; fi\n',
      { supervised: false },
    );
    expect(result.stdout).toContain('not supervised');
  });

  it('starts a service that the supervisor has taken up', () => {
    const { result, called } = runHelper(
      'if enable_service vidix-cloudflared; then echo "enabled"; else echo "not enabled"; fi\n',
    );
    expect(result.stdout).toContain('enabled');
    // The command that starts the service was run.
    expect(called).toBe(true);
  });

  it('does not start a service the supervisor has not taken up yet', () => {
    // This is the failure that was seen on the phone:
    //
    //     warning: vidix-cloudflared: unable to open supervise/ok: ...
    //
    // The service was new, so the supervisor had not looked at it yet.
    const { result, called } = runHelper(
      'if enable_service vidix-cloudflared; then echo "enabled"; else echo "not enabled"; fi\n',
      { supervised: false },
    );
    expect(result.stdout).toContain('not enabled');
    expect(result.stderr).toContain('has not taken up');
    // The command that starts the service was not run, because it would
    // have failed.
    expect(called).toBe(false);
  });

  it('is used for every service the setup starts', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // Every service goes through the same helper, so that none of them
    // depends on the order the supervisor happens to look in.
    expect(source).toContain('enable_service() {');
    expect(source).toMatch(/enable_service vidix-cloudflared/);
    expect(source).toMatch(/enable_service "\$service"/);
  });

  it('says so when the supervisor is not running at all', () => {
    const source = fs.readFileSync(setupTermux, 'utf8');
    // The supervisor is started when a Termux session opens. A shell that
    // was opened before the packages were installed does not have it, and
    // then no service can start at all.
    expect(source).toContain('supervisor_running()');
    expect(source).toContain('The service supervisor is not running');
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
    const render = path.join(scriptDir, 'nginx', 'render.sh');
    const result = spawnSync(
      'bash',
      [
        '-c',
        `source ${render} && vidix_render_nginx_server 8080 '' /tmp/www > ${filled}`,
      ],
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
    // apart. Both write it through the same helper.
    expect(setup).toContain('scripts/nginx/render.sh');
    expect(setup).toContain('vidix_render_nginx_server');
  });

  it('answers on port 8080 on the Raspberry Pi as well', () => {
    const setup = fs.readFileSync(path.join(repoRoot, 'setup.sh'), 'utf8');
    // The tunnel sends everything to one address, and that address is
    // written down once for the whole tunnel, not once for each machine.
    // The phone cannot use port 80, because an app on Android is not
    // allowed to take a port below 1024, so the address of the tunnel has
    // to be http://localhost:8080. For that to work on the Pi as well, the
    // Pi has to answer on 8080 too.
    // The extra port is passed on to the helper that writes the file.
    expect(setup).toContain('EXTRA_LISTEN');
    expect(setup).toContain('listen 8080;');
    expect(setup).toContain('listen [::]:8080;');
    expect(setup).toContain('vidix_render_nginx_server 80 "$EXTRA_LISTEN"');
  });

  it('leaves the extra port empty on the phone', () => {
    const setup = fs.readFileSync(setupTermux, 'utf8');
    // The phone already answers on 8080, and that is the port the tunnel
    // is pointed at, so there is nothing to add. The empty string is
    // handed to the helper that writes the file.
    expect(setup).toContain('vidix_render_nginx_server "$HTTP_PORT" ""');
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

  it('says plainly when the branch does not hold the site', () => {
    // Without the lock file npm has nothing to install from, and the error
    // it prints is long and hard to read. The scripts have to say what is
    // really wrong.
    for (const script of [setupTermux, path.join(repoRoot, 'setup.sh'), deploy]) {
      const source = fs.readFileSync(script, 'utf8');
      expect(source).toContain('package-lock.json');
      expect(source).toMatch(/does not hold the site/);
    }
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

describe('the watchdog', () => {
  const watchdog = path.join(scriptDir, 'watchdog.sh');

  function runWatchdog(extra = {}) {
    const dir = tempDir();
    const logFile = path.join(dir, 'watchdog.log');
    const result = spawnSync('bash', [watchdog], {
      encoding: 'utf8',
      timeout: 60000,
      env: {
        ...process.env,
        PREFIX: '',
        VIDIX_WATCHDOG_LOG: logFile,
        VIDIX_WATCHDOG_RELAY_URL: 'http://127.0.0.1:59999/health',
        VIDIX_WATCHDOG_SITE_URL: 'http://127.0.0.1:59998/',
        ...extra,
      },
    });
    return { result, logFile };
  }

  it('runs the checks when nothing else is running', () => {
    const { result } = runWatchdog();
    expect(result.stdout).toContain('The relay is not answering');
  });

  it('takes a lock while it works, and gives it back', () => {
    const dir = tempDir();
    const lockDir = path.join(dir, 'watchdog.lock');
    const { result } = runWatchdog({ VIDIX_WATCHDOG_LOCK: lockDir });
    expect(result.stdout).toContain('The relay is not answering');
    // The lock is not left behind, or the watchdog would never run again.
    expect(fs.existsSync(lockDir)).toBe(false);
  });

  it('does nothing when another copy is already running', () => {
    const dir = tempDir();
    const lockDir = path.join(dir, 'watchdog.lock');
    fs.mkdirSync(lockDir);
    const { result } = runWatchdog({ VIDIX_WATCHDOG_LOCK: lockDir });
    // The cron job and the service can fire in the same second. The copy
    // that finds the lock has to stop, not work on top of the other one.
    expect(result.stdout).toContain('Another watchdog run is already going');
    expect(result.stdout).not.toContain('The relay is not answering');
    expect(result.status).toBe(0);
  });

  it('takes the lock away from a copy that was killed', () => {
    const dir = tempDir();
    const lockDir = path.join(dir, 'watchdog.lock');
    fs.mkdirSync(lockDir);
    // A lock that is left behind by a killed copy would keep the watchdog
    // silent for good, so an old one is cleared.
    const old = Date.now() / 1000 - 7200;
    fs.utimesSync(lockDir, old, old);
    const { result } = runWatchdog({
      VIDIX_WATCHDOG_LOCK: lockDir,
      VIDIX_WATCHDOG_LOCK_STALE_SECONDS: '3600',
    });
    expect(result.stdout).toContain('The relay is not answering');
  });

  it('goes on without a lock when none can be made', () => {
    const dir = tempDir();
    // The parent of the lock does not exist, so the lock cannot be made.
    // A watchdog that never runs is worse than two that run at once.
    const lockDir = path.join(dir, 'no-such-folder', 'watchdog.lock');
    const { result } = runWatchdog({ VIDIX_WATCHDOG_LOCK: lockDir });
    expect(result.stdout).toContain('The relay is not answering');
  });

  it('keeps the lock inside the Termux prefix on Android', () => {
    const prefix = fakeTermuxPrefix();
    fs.mkdirSync(path.join(prefix, 'tmp'), { recursive: true });
    const result = spawnSync('bash', [watchdog], {
      encoding: 'utf8',
      timeout: 60000,
      env: {
        ...process.env,
        PREFIX: prefix,
        VIDIX_WATCHDOG_LOG: path.join(prefix, 'var', 'log', 'watchdog.log'),
        VIDIX_WATCHDOG_RELAY_URL: 'http://127.0.0.1:59999/health',
        VIDIX_WATCHDOG_SITE_URL: 'http://127.0.0.1:59998/',
      },
    });
    // The lock has to be somewhere the Termux user may write, and that is
    // inside the prefix. /tmp does not exist on Android.
    expect(result.stdout).toContain('The relay is not answering');
    expect(fs.existsSync(path.join(prefix, 'tmp', 'vidix-watchdog.lock'))).toBe(false);
  });
});
