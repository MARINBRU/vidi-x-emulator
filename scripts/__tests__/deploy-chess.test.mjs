import { describe, expect, it, beforeAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * The tests of the way the chess page is put on a machine that does not
 * have it yet.
 *
 * The deploy script is the one that runs on the server, so the tests run it
 * as well. The commands that belong to the machine are replaced by small
 * programs that only write down what they were asked to do, so the script
 * can be watched without a Raspberry Pi and without root.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The copy of the repository the deploy script is run on. */
let repoCopy;
/** The folder the test works in. It is thrown away when the test is over. */
let workDir;
/** The folder with the small programs that stand in for the machine. */
let binDir;
/** The file the small programs write down what they were asked to do in. */
let logFile;

/**
 * A copy of the repository that the deploy script may do anything to.
 *
 * The deploy script fetches the branch and resets the checkout to it, so it
 * is given a copy of its own with a remote of its own.
 */
function copyOfTheRepository() {
  const copy = path.join(workDir, 'repo');
  fs.cpSync(repoRoot, copy, {
    recursive: true,
    filter: (source) => {
      const name = path.basename(source);
      return name !== 'node_modules' && name !== '.git' && name !== 'dist';
    },
  });

  const git = (...args) => spawnSync('git', args, { cwd: copy, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('add', '-A');
  git('commit', '-q', '-m', 'The site');

  // The remote of the copy is a bare folder next to it, so the deploy
  // script finds the branch it wants to publish.
  const remote = path.join(workDir, 'origin.git');
  spawnSync('git', ['init', '-q', '--bare', remote], { encoding: 'utf8' });
  git('remote', 'add', 'origin', remote);
  git('push', '-q', 'origin', 'main');

  // The build is skipped, so the folder the build writes into is made by
  // hand. The deploy script publishes what is in it.
  fs.mkdirSync(path.join(copy, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(copy, 'dist', 'index.html'), '<!doctype html><title>The site</title>');

  return copy;
}

/**
 * A small program that stands in for a command of the machine.
 *
 * It writes down that it was called, and it does what it was asked to do
 * when the command is one that only touches files.
 */
function fakeCommand(name, body) {
  const file = path.join(binDir, name);
  fs.writeFileSync(file, `#!/usr/bin/env bash\necho "${name} $*" >> "${logFile}"\n${body}\n`);
  fs.chmodSync(file, 0o755);
}

/** The commands of the machine that the deploy script uses. */
function installFakeCommands({ nginxFails = false } = {}) {
  // The root of the machine is faked as well, so the script may write the
  // files that belong to the root without being the root.
  fakeCommand('sudo', 'exec "$@"');
  fakeCommand('systemctl', 'exit 0');
  fakeCommand('nginx', nginxFails ? 'echo "nginx: configuration file is broken" >&2\nexit 1' : 'exit 0');
  fakeCommand('sv', 'exit 0');
  fakeCommand('sv-enable', 'exit 0');
  // The files keep their permissions, and the owner is left alone, because
  // there is no web server user in this test.
  //
  // The real chmod is called by its own path. The name would find this
  // program again, and the two would call each other for ever.
  fakeCommand('chmod', '/bin/chmod "$@"');
  fakeCommand('chown', 'exit 0');
}

/**
 * Run the deploy script on the copy, with the commands of the machine
 * replaced.
 */
function runDeploy(extra = {}) {
  return spawnSync('bash', ['scripts/deploy.sh', '--skip-build'], {
    cwd: repoCopy,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH}`,
      // The script must not touch the machine it runs on.
      VIDIX_WEB_ROOT: path.join(workDir, 'www'),
      VIDIX_APP_DIR: path.join(workDir, 'app'),
      VIDIX_CHESS_DIR: path.join(workDir, 'chess'),
      VIDIX_NGINX_SITE_CONF: path.join(workDir, 'nginx-site.conf'),
      VIDIX_CHESS_UNIT: path.join(workDir, 'chess.service'),
      // The search engines are not part of this test.
      INDEXNOW_DRYRUN: '1',
      // The programs of the test do not need much memory, and the machine
      // that runs the tests has other work to do.
      NODE_OPTIONS: '--max-old-space-size=256',
      ...extra,
    },
  });
}

/** The web server configuration of a machine that does not know the chess page. */
function oldWebServerConfiguration() {
  return `server {
    listen 80 default_server;
    listen [::]:80 default_server;
    listen 8080;
    listen [::]:8080;

    server_name marinbrusic.from.hr www.marinbrusic.from.hr _;
    root /var/www/html;
    index index.html;

    location / {
        try_files $uri $uri/ =404;
    }
}
`;
}

beforeAll(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vidix-deploy-'));
  binDir = path.join(workDir, 'bin');
  fs.mkdirSync(binDir);
  logFile = path.join(workDir, 'calls.log');
  fs.writeFileSync(logFile, '');
  repoCopy = copyOfTheRepository();
});

beforeEach(() => {
  fs.writeFileSync(logFile, '');
  for (const name of ['www', 'app', 'chess']) {
    fs.rmSync(path.join(workDir, name), { recursive: true, force: true });
  }
  fs.rmSync(path.join(workDir, 'chess.service'), { force: true });
  fs.rmSync(path.join(workDir, 'nginx-site.conf'), { force: true });
});

afterEach(() => {
  installFakeCommands();
});

describe('the deploy of the chess page on a machine that does not have it', () => {
  it('installs the service, puts its files in place, and publishes the page', () => {
    installFakeCommands();

    const result = runDeploy();
    expect(result.status, result.stderr).toBe(0);

    // The unit of the service is written and turned on.
    const unit = fs.readFileSync(path.join(workDir, 'chess.service'), 'utf8');
    expect(unit).toContain('ExecStart=');
    expect(unit).toContain(path.join(workDir, 'chess', 'server.mjs'));
    expect(unit).toContain('Environment=CHESS_PORT=3081');
    expect(unit).toContain('Environment=CHESS_HOST=127.0.0.1');
    // It runs as the web server user, and not as root.
    expect(unit).toContain('User=www-data');

    // The files of the service are where the unit looks for them, and the
    // page itself is in the web root.
    expect(fs.existsSync(path.join(workDir, 'chess', 'server.mjs'))).toBe(true);
    expect(fs.existsSync(path.join(workDir, 'chess', 'chess-rules.js'))).toBe(true);
    for (const file of ['index.html', 'style.css', 'app.js', 'chess-rules.js']) {
      expect(fs.existsSync(path.join(workDir, 'www', 'chess', file))).toBe(true);
    }

    const calls = fs.readFileSync(logFile, 'utf8');
    expect(calls).toContain('systemctl enable chess.service');
    expect(calls).toContain('systemctl restart chess.service');
  });

  it('puts a unit that is out of date right again', () => {
    installFakeCommands();
    const unit = path.join(workDir, 'chess.service');

    // A unit that was written by an earlier version of the deploy script
    // may point at a node that the service cannot run.
    fs.writeFileSync(
      unit,
      '[Service]\nExecStart=/home/pi/.nvm/versions/node/v20.0.0/bin/node /opt/chess/server.mjs\n',
    );

    const result = runDeploy();
    expect(result.status, result.stderr).toBe(0);

    const text = fs.readFileSync(unit, 'utf8');
    expect(text).not.toContain('/home/pi/.nvm');

    // The program the unit runs has to be one that is really there.
    const execStart = text.match(/^ExecStart=(\S+)/m);
    expect(execStart).toBeTruthy();
    expect(fs.existsSync(execStart[1])).toBe(true);

    // The home folder is only hidden from the service when the program
    // does not live there.
    if (execStart[1].startsWith('/home/')) {
      expect(text).toContain('ProtectHome=false');
    } else {
      expect(text).toContain('ProtectHome=true');
    }
    expect(fs.readFileSync(logFile, 'utf8')).toContain('systemctl daemon-reload');
  });

  it('says when the service does not answer', () => {
    installFakeCommands();
    // The stand-in for the machine has no chess service running, so the
    // deploy has to say so, with the reason.
    const result = runDeploy();
    expect(result.stderr).toContain('The chess service does not answer on 127.0.0.1:3081.');
  });

  it('tells the web server about the chess routes', () => {
    installFakeCommands();
    const conf = path.join(workDir, 'nginx-site.conf');
    fs.writeFileSync(conf, oldWebServerConfiguration());

    runDeploy();

    const text = fs.readFileSync(conf, 'utf8');
    expect(text).toContain('location /chess/');
    expect(text).toContain('proxy_pass http://127.0.0.1:3081/chess/api/;');
    // The port and the web root of the machine are kept as they were.
    expect(text).toContain('listen 80 default_server;');
    expect(text).toContain('listen 8080;');
    expect(text).toContain('root /var/www/html;');
  });

  it('keeps the old configuration when the web server refuses the new one', () => {
    installFakeCommands({ nginxFails: true });
    const conf = path.join(workDir, 'nginx-site.conf');
    const before = oldWebServerConfiguration();
    fs.writeFileSync(conf, before);

    const result = runDeploy();

    // The site keeps working, even though the chess page is not served yet.
    expect(fs.readFileSync(conf, 'utf8')).toBe(before);
    expect(result.stderr).toContain('The web server did not take the new configuration');
  });

  it('leaves the configuration alone when it already knows the chess page', () => {
    installFakeCommands();
    const conf = path.join(workDir, 'nginx-site.conf');
    fs.writeFileSync(conf, oldWebServerConfiguration());

    runDeploy();
    const after = fs.readFileSync(conf, 'utf8');
    expect(after).toContain('location /chess/');

    // A second deploy does not touch it.
    runDeploy();
    expect(fs.readFileSync(conf, 'utf8')).toBe(after);
  });
});
