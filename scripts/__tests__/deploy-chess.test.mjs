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
 *
 * The chess page is a static page, so the deploy has only to publish the
 * files of it. It must not start a chess service, and it must not ask the
 * web server to pass any request on.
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
      VIDIX_NGINX_SITE_CONF: path.join(workDir, 'nginx-site.conf'),
      // Where the old chess service kept its files, so the deploy can
      // take it off the machine that is faked here.
      VIDIX_CHESS_DIR: path.join(workDir, 'chess'),
      VIDIX_CHESS_UNIT: path.join(workDir, 'chess.service'),
      // The sign-in service is installed by the deploy as well, so it
      // stays inside the folder of the test and touches nothing else.
      VIDIX_LOGIN_DIR: path.join(workDir, 'login'),
      VIDIX_LOGIN_DATA: path.join(workDir, 'login-data'),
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
  it('publishes the page and starts nothing', () => {
    installFakeCommands();

    const result = runDeploy();
    expect(result.status, result.stderr).toBe(0);

    // The files of the page are in the web root.
    for (const file of [
      'index.html',
      'style.css',
      'app.js',
      'chess-rules.js',
      'lichess.js',
      'themes.js',
    ]) {
      expect(fs.existsSync(path.join(workDir, 'www', 'chess', file))).toBe(true);
    }

    // There is no chess service on the machine, and none is started.
    expect(fs.existsSync(path.join(workDir, 'chess'))).toBe(false);
    const calls = fs.readFileSync(logFile, 'utf8');
    expect(calls).not.toContain('systemctl start chess.service');
    expect(calls).not.toContain('systemctl enable chess.service');
    expect(calls).not.toContain('systemctl restart chess.service');
    expect(calls).not.toContain('chess/server.mjs');
  });

  it('takes the old chess service off the machine', () => {
    installFakeCommands();

    // A machine that was set up before the chess page became a static
    // page still has the service. It has to go, so that nothing keeps
    // running for the page.
    const unit = path.join(workDir, 'chess.service');
    fs.writeFileSync(unit, '[Service]\nExecStart=/usr/bin/node /opt/chess/server.mjs\n');
    fs.mkdirSync(path.join(workDir, 'chess'), { recursive: true });
    fs.writeFileSync(path.join(workDir, 'chess', 'server.mjs'), '// the old service');

    const result = runDeploy();
    expect(result.status, result.stderr).toBe(0);

    // The unit is gone, and the service was stopped and turned off before.
    expect(fs.existsSync(unit)).toBe(false);
    const calls = fs.readFileSync(logFile, 'utf8');
    expect(calls).toContain('systemctl stop chess.service');
    expect(calls).toContain('systemctl disable chess.service');
    expect(calls).toContain('systemctl daemon-reload');
  });

  it('takes the old route of the chess page off the web server', () => {
    installFakeCommands();
    const conf = path.join(workDir, 'nginx-site.conf');

    // A machine that was set up before the chess page became a static
    // page still sends the requests of the page to the service.
    fs.writeFileSync(
      conf,
      `${oldWebServerConfiguration()}
    location /chess/api/ {
        proxy_pass http://127.0.0.1:3081/chess/api/;
    }
`
    );

    runDeploy();

    const text = fs.readFileSync(conf, 'utf8');
    expect(text).toContain('location /chess/');
    // The route to the service is gone, and the requests for it are
    // refused instead of being passed on.
    expect(text).not.toContain('3081');
    expect(text).not.toMatch(/proxy_pass[^;]*chess/);
    expect(text).toMatch(/location \/chess\/api\/ \{\s*return 404;/);
  });

  it('tells the web server about the chess routes', () => {
    installFakeCommands();
    const conf = path.join(workDir, 'nginx-site.conf');
    fs.writeFileSync(conf, oldWebServerConfiguration());

    runDeploy();

    const text = fs.readFileSync(conf, 'utf8');
    expect(text).toContain('location /chess/');
    // The page is static, so nothing is passed on to a service.
    expect(text).not.toContain('3081');
    expect(text).not.toMatch(/proxy_pass[^;]*chess/);
    // The port and the web root of the machine are kept as they were.
    expect(text).toContain('listen 80 default_server;');
    expect(text).toContain('listen 8080;');
    expect(text).toContain('root /var/www/html;');
  });

  it('writes the configuration again when the template has changed', () => {
    installFakeCommands();
    const conf = path.join(workDir, 'nginx-site.conf');
    fs.writeFileSync(conf, oldWebServerConfiguration());

    runDeploy();
    const after = fs.readFileSync(conf, 'utf8');
    expect(after).toContain('vidix-config-version:');

    // A machine whose configuration was written from an older template gets
    // the new one, so that a change of the template reaches the machine.
    fs.writeFileSync(conf, after.replace(/vidix-config-version: [0-9]+/, 'vidix-config-version: 1'));
    runDeploy();
    const rewritten = fs.readFileSync(conf, 'utf8');
    expect(rewritten).not.toContain('vidix-config-version: 1');
    expect(rewritten).toContain('vidix-config-version:');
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
