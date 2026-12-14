import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES } from '../seo/pages.mjs';

/**
 * The tests of the way the sign-in page is put on the site.
 *
 * The page is a static page. There is no account service behind it, so
 * there is nothing to start, nothing to watch over, and no route to pass a
 * request on to. The page keeps what it can in the browser of the visitor.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

const nginx = read('scripts', 'nginx', 'server.conf');
const setup = read('setup.sh');
const setupTermux = read('setup-termux.sh');
const deploy = read('scripts', 'deploy.sh');
const watchdog = read('scripts', 'watchdog.sh');
const vite = read('vite.config.ts');

/** The files the page is made of. */
const PAGE_FILES = ['index.html', 'style.css', 'app.js'];

describe('the sign-in page in the repository', () => {
  it('holds the files that the page needs', () => {
    for (const file of PAGE_FILES) {
      expect(fs.existsSync(path.join(repoRoot, 'login', file))).toBe(true);
    }
  });

  it('holds no service of its own', () => {
    // There is no account service, so there is nothing to run and nothing
    // to install.
    expect(fs.existsSync(path.join(repoRoot, 'login', 'server.mjs'))).toBe(false);
    expect(watchdog).not.toMatch(/login/i);
  });

  it('asks the site for nothing', () => {
    // The page is static. It sends nothing to the site, and it has no
    // address of the site in it at all.
    const app = read('login', 'app.js');
    expect(app).not.toContain('marinbrusic.from.hr');
    expect(app).not.toContain('fetch(');
  });

  it('keeps the password nowhere', () => {
    // The password goes into the form and nowhere else. It is not kept in
    // the browser and it is not sent to the site.
    const app = read('login', 'app.js');
    expect(app).not.toMatch(/localStorage\.setItem\([^)]*password/i);
    expect(app).toContain('passwordInput.value = ');
  });
});

describe('the sign-in page on the Raspberry Pi', () => {
  it('is only published as files', () => {
    expect(setup).toContain('sudo mkdir -p /var/www/html/login');
    expect(setup).toContain('login/{index.html,style.css,app.js}');
  });

  it('runs no service of its own', () => {
    expect(setup).not.toMatch(/ExecStart=.*login/);
    expect(setup).not.toMatch(/systemctl enable.*login/);
  });
});

describe('the sign-in page on the phone', () => {
  it('is only published as files', () => {
    expect(setupTermux).toContain('mkdir -p "$WEB_ROOT/login"');
    expect(setupTermux).toContain('login/{index.html,style.css,app.js}');
  });

  it('runs no service of its own', () => {
    // Termux has no systemd, so the script must not try to use it, and it
    // must not put a runit service for the page there either.
    expect(setupTermux).not.toMatch(/systemctl\s+(start|enable|restart)/);
    expect(setupTermux).not.toMatch(/mkdir -p "\$SERVICE_DIR\/vidix-login"/);
  });
});

describe('the deploy of the sign-in page', () => {
  it('publishes the files of the page', () => {
    expect(deploy).toContain('mkdir -p "$WEB_ROOT/login"');
    expect(deploy).toContain('login/{index.html,style.css,app.js}');
  });

  it('starts and stops no service', () => {
    expect(deploy).not.toMatch(/systemctl (start|enable|restart) login/);
    expect(deploy).not.toContain('vidix_restart_service login');
  });
});

describe('the web server and the sign-in page', () => {
  it('sends the short address to the page', () => {
    expect(nginx).toMatch(/location = \/login \{\s*return 301 \/login\/;/);
  });

  it('serves the page itself', () => {
    expect(nginx).toMatch(/location \/login\/ \{[\s\S]*?try_files \$uri \$uri\/ \/login\/index\.html;/);
  });

  it('sends no request of the page to a service', () => {
    // The page asks nobody for anything, so the web server has nothing to
    // pass on.
    const proxies = nginx.match(/proxy_pass[^;]+;/g) || [];
    expect(proxies.join(' ')).not.toMatch(/login/i);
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
