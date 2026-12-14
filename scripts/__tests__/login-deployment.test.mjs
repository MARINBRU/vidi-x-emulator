import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PAGES } from '../seo/pages.mjs';

/**
 * The tests of the way the sign-in page and its service are put on the
 * site.
 *
 * The page itself is a static page, like the others. The service behind it
 * is not: it holds the accounts, so it runs on the machine that serves the
 * site, and it listens on the loopback interface of that machine and
 * nowhere else.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

const nginx = read('scripts', 'nginx', 'server.conf');
const setup = read('setup.sh');
const setupTermux = read('setup-termux.sh');
const deploy = read('scripts', 'deploy.sh');
const watchdog = read('scripts', 'watchdog.sh');
const platform = read('scripts', 'platform.sh');
const service = read('scripts', 'login-service.sh');
const vite = read('vite.config.ts');

/** The files the page is made of. */
const PAGE_FILES = ['index.html', 'style.css', 'app.js'];
/** The files the service is made of. */
const SERVICE_FILES = ['server.mjs', 'accounts.mjs'];

describe('the sign-in page in the repository', () => {
  it('holds the files that the page needs', () => {
    for (const file of PAGE_FILES) {
      expect(fs.existsSync(path.join(repoRoot, 'login', file))).toBe(true);
    }
  });

  it('holds the files that the service needs', () => {
    for (const file of SERVICE_FILES) {
      expect(fs.existsSync(path.join(repoRoot, 'login', file))).toBe(true);
    }
  });

  it('asks the service of the site and nowhere else', () => {
    const app = read('login', 'app.js');
    expect(app).toContain("const API = '/login/api'");
    expect(app).not.toContain('marinbrusic.from.hr');
    // The page must not keep a password of its own.
    expect(app).not.toMatch(/localStorage\.setItem\([^)]*password/i);
  });
});

describe('the sign-in service', () => {
  it('is installed on the machine that serves the site', () => {
    // The setup of both kinds of machine writes it, so that a machine that
    // was set up before has it as well.
    expect(setup).toContain('scripts/login-service.sh" install');
    expect(setupTermux).toContain('scripts/login-service.sh" install');
    expect(service).toContain('vidix-login');
  });

  it('listens on the loopback interface of the machine and nowhere else', () => {
    // The accounts are on the machine, so nothing outside it may reach
    // them.
    expect(read('login', 'server.mjs')).toContain("process.env.LOGIN_HOST || '127.0.0.1'");
    expect(service).toContain('export LOGIN_HOST=127.0.0.1');
  });

  it('keeps the database away from the web root', () => {
    // The files of the page are published, the program of the service is
    // not: it belongs in the place of the program of the machine.
    expect(deploy).toContain('login/{index.html,style.css,app.js}');
    expect(deploy).not.toMatch(/WEB_ROOT"\/login\/\{[^}]*server\.mjs/);
    expect(platform).toContain('VIDIX_LOGIN_DIR');
    expect(platform).toContain('VIDIX_LOGIN_DATA');
  });

  it('keeps the passwords out of the database', () => {
    // What is written down is a hash, never the password itself.
    const accounts = read('login', 'accounts.mjs');
    expect(accounts).toContain('scryptSync');
    expect(accounts).toContain('timingSafeEqual');
  });

  it('is looked after by the watchdog', () => {
    expect(watchdog).toContain('vidix_restart_service login');
    expect(watchdog).toContain('3082/login/api/health');
  });
});

describe('the deploy of the sign-in service', () => {
  it('publishes the program and puts the service to work', () => {
    expect(deploy).toContain('scripts/login-service.sh" install');
  });

  it('keeps the accounts of the machine that are already there', () => {
    // The database is not touched by the deploy. The accounts of the site
    // must survive every publish.
    expect(service).not.toMatch(/rm -rf .*login\.db/);
    expect(service).not.toMatch(/rm -rf .*VIDIX_LOGIN_DATA/);
  });
});

describe('the web server and the sign-in page', () => {
  it('sends the short address to the page', () => {
    expect(nginx).toMatch(/location = \/login \{\s*return 301 \/login\/;/);
  });

  it('serves the page itself', () => {
    expect(nginx).toMatch(/location \/login\/ \{[\s\S]*?try_files \$uri \$uri\/ \/login\/index\.html;/);
  });

  it('passes the requests of the page to the service', () => {
    expect(nginx).toMatch(/location \/login\/api\/ \{[\s\S]*?proxy_pass http:\/\/127\.0\.0\.1:3082\/login\/api\//);
  });

  it('carries the version of the template', () => {
    // The deploy writes the configuration of the machine again when the one
    // on it was written from an older template. The version is what tells
    // it to, so it has to be there.
    expect(nginx).toMatch(/vidix-config-version: [0-9]+/);
  });
});

describe('the place of the sign-in page on the site', () => {
  it('is not in the sitemap', () => {
    // The page asks for nothing yet, so it is not a page of the site that
    // a search engine has to know about. It says so itself as well.
    expect(PAGES.find((page) => page.path === '/login/')).toBeFalsy();
    const html = read('login', 'index.html');
    expect(html).toContain('<meta name="robots" content="noindex, follow" />');
  });

  it('is served by the development server as well', () => {
    // The page has to be there while it is worked on, not only when it is
    // published.
    expect(vite).toContain("'/login/': ['login/index.html'");
    expect(vite).toContain("'/login/style.css': ['login/style.css'");
    expect(vite).toContain("'/login/app.js': ['login/app.js'");
  });
});

describe('the name of the service', () => {
  it('is the same on both kinds of machine', () => {
    // The callers use the short name, and the helper knows the real one.
    const names = spawnSync(
      'bash',
      ['-c', `source ${path.join(repoRoot, 'scripts', 'platform.sh')} && vidix_service_name login`],
      { encoding: 'utf8' },
    );
    expect(names.status).toBe(0);
    expect(names.stdout.trim()).toBe('vidix-login');
  });
});
