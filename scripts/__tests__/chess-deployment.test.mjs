import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES } from '../seo/pages.mjs';

/**
 * The tests of the way the chess page is put on the site.
 *
 * The page is a static page. Everything it needs it asks Lichess for from
 * the browser, so the site has nothing to run for it: no service, no
 * proxy, no port. These tests hold that in place, so the chess service
 * cannot creep back in.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

const nginx = read('scripts', 'nginx', 'server.conf');
const setup = read('setup.sh');
const setupTermux = read('setup-termux.sh');
const deploy = read('scripts', 'deploy.sh');
const platform = read('scripts', 'platform.sh');
const watchdog = read('scripts', 'watchdog.sh');

/** The files the page is made of. */
const PAGE_FILES = ['index.html', 'style.css', 'app.js', 'chess-rules.js', 'lichess.js', 'themes.js'];

describe('the chess page on the Raspberry Pi', () => {
  it('is only published as files', () => {
    expect(setup).toContain('sudo mkdir -p /var/www/html/chess');
    expect(setup).toContain(
      'chess/{index.html,style.css,app.js,chess-rules.js,lichess.js,themes.js}'
    );
  });

  it('runs no service of its own', () => {
    // There is no chess service on the machine any more, so nothing may
    // put one there or wait for one.
    expect(setup).not.toMatch(/ExecStart=.*chess/);
    expect(setup).not.toMatch(/CHESS_DIR/);
    expect(setup).not.toMatch(/chess\/server\.mjs/);
    expect(setup).not.toMatch(/systemctl enable.*chess/);
  });

  it('takes the old chess service off the machine', () => {
    // A machine that was set up before still has the service. It is
    // stopped and removed, so that nothing keeps running for the page.
    expect(setup).toContain('systemctl stop chess.service');
    expect(setup).toContain('systemctl disable chess.service');
    expect(setup).toContain('rm -f /etc/systemd/system/chess.service');
    expect(setup).toContain('rm -rf /opt/chess');
  });

  it('asks the site for nothing but the files of the page', () => {
    expect(setup).not.toMatch(/\/chess\/api/);
  });
});

describe('the chess page on the phone', () => {
  it('is only published as files', () => {
    expect(setupTermux).toContain('mkdir -p "$WEB_ROOT/chess"');
    expect(setupTermux).toContain(
      'chess/{index.html,style.css,app.js,chess-rules.js,lichess.js,themes.js}'
    );
  });

  it('runs no service of its own', () => {
    // Termux has no systemd, so the script must not try to use it, and it
    // must not put a runit service for the chess page there either.
    expect(setupTermux).not.toMatch(/systemctl\s+(start|enable|restart)/);
    expect(setupTermux).not.toMatch(/mkdir -p "\$SERVICE_DIR\/vidix-chess"/);
    expect(setupTermux).not.toMatch(/\/chess\/api/);
  });

  it('takes the old chess service off the phone', () => {
    expect(setupTermux).toContain('sv down vidix-chess');
    expect(setupTermux).toContain('rm -rf "$SERVICE_DIR/vidix-chess"');
  });
});

describe('the web server and the chess page', () => {
  it('sends the short address to the page', () => {
    expect(nginx).toMatch(/location = \/chess \{\s*return 301 \/chess\/;/);
  });

  it('serves the page itself', () => {
    expect(nginx).toMatch(/location \/chess\/ \{[\s\S]*?try_files \$uri \$uri\/ \/chess\/index\.html;/);
  });

  it('does not let a visitor keep an old copy of the files of the page', () => {
    // The files of the page are replaced when the site is published. A
    // visitor that kept an old one would run a page that is half old and
    // half new, so nothing is kept.
    expect(nginx).toMatch(/location \/chess\/ \{[\s\S]*?Cache-Control "no-store"/);
  });

  it('does not send any request to a chess service', () => {
    // The browser asks Lichess itself, so the web server has nothing to
    // pass on.
    expect(nginx).not.toContain('3081');
    expect(nginx).not.toMatch(/proxy_pass[^;]*chess/);
  });

  it('refuses the requests of the old chess API', () => {
    // The site holds no chess API, so a request for one is refused
    // instead of being answered with the page.
    expect(nginx).toMatch(/location \/chess\/api\/ \{\s*return 404;/);
  });

  it('does not send the rest of the site anywhere but the relay and the sign-in service', () => {
    // Only the addresses of the relay, of the text sharing and of the
    // sign-in service are proxies. Everything else is a plain file of the
    // web root, and none of them has anything to do with chess.
    const proxies = nginx.match(/proxy_pass[^;]+;/g) || [];
    expect(proxies).toHaveLength(3);
    expect(proxies.join(' ')).toContain('3080/localshare/ws');
    expect(proxies.join(' ')).toContain('3080/textshare/ws');
    expect(proxies.join(' ')).toContain('3082/login/api/');
    expect(proxies.join(' ')).not.toMatch(/chess/i);
  });
});

describe('the deploy of the chess page', () => {
  it('publishes the files of the page', () => {
    expect(deploy).toContain('mkdir -p "$WEB_ROOT/chess"');
    expect(deploy).toContain(
      'chess/{index.html,style.css,app.js,chess-rules.js,lichess.js,themes.js}'
    );
  });

  it('starts and stops no chess service', () => {
    expect(deploy).not.toMatch(/systemctl (start|enable|restart) chess/);
    expect(deploy).not.toContain('vidix_restart_service chess');
    expect(deploy).not.toContain('3081');
  });

  it('takes the old chess service off the machine', () => {
    // A machine that was set up before still has the service, and it has
    // to go, so that nothing keeps running for the chess page.
    expect(deploy).toContain('vidix_remove_service chess');
    expect(deploy).toContain('VIDIX_CHESS_UNIT:-/etc/systemd/system/chess.service');
    expect(deploy).toContain('VIDIX_CHESS_DIR:-/opt/chess');
  });

  it('takes the old route of the chess page off the web server', () => {
    // A machine whose configuration still sends the requests of the chess
    // page to a service gets the new configuration, so the route is gone.
    expect(deploy).toContain("grep -q '/chess/api'");
  });

  it('tells the web server about the chess routes', () => {
    // Without the routes the page is published but never served.
    expect(deploy).toContain("location /chess/' \"$NGINX_SITE_CONF\"");
    // And the configuration of the web server is written again when the
    // template has changed, so that the change reaches the machine.
    expect(deploy).toContain('vidix-config-version');
    expect(deploy).toContain('vidix_render_nginx_server');
    // The old configuration is put back when the web server refuses the
    // new one, so a mistake cannot take the whole site down.
    expect(deploy).toContain('The web server did not take the new configuration');
  });

  it('publishes the files of the page on the phone as well', () => {
    expect(setupTermux).toContain('mkdir -p "$WEB_ROOT/chess"');
    expect(setupTermux).toContain(
      'chess/{index.html,style.css,app.js,chess-rules.js,lichess.js,themes.js}'
    );
  });
});

describe('the helper of the platform', () => {
  it('knows no chess service of its own', () => {
    // The helper knows the services of the site. The chess page is not one
    // of them any more: nothing starts it and nothing watches over it.
    expect(platform).not.toMatch(/systemctl (start|enable|restart) .*chess/);
    expect(platform).not.toMatch(/vidix_restart_service.*chess/);
  });

  it('knows the name the old chess service had on the phone', () => {
    // A phone that was set up before still has the service under this
    // name, and the name is needed to take it off.
    expect(platform).toMatch(/chess\) echo "vidix-chess" ;;/);
  });

  it('can take a service off the machine', () => {
    // The helper is the one place that knows how a service is run on both
    // kinds of machine, so it is the one that removes one as well.
    expect(platform).toContain('vidix_remove_service()');
    expect(platform).toContain('sv disable');
    expect(platform).toContain('sv down');
    expect(platform).toContain('systemctl stop');
    expect(platform).toContain('systemctl disable');
  });
});

describe('the watchdog', () => {
  it('watches no chess service', () => {
    expect(watchdog).not.toMatch(/chess/i);
    expect(watchdog).not.toContain('/chess/api');
  });
});

describe('the place of the chess page on the site', () => {
  it('is in the sitemap', () => {
    const chess = PAGES.find((page) => page.path === '/chess/');
    expect(chess).toBeTruthy();
    expect(chess.title).toContain('Chess');
    expect(chess.description).toContain('Lichess');
  });

  it('is a button on the home page', () => {
    // The home page is a menu now, and the names on it carry what they
    // need, so the button is looked for with the parts of it that matter.
    const home = read('site', 'home.html');
    expect(home).toMatch(/<a href="\/chess\/"[^>]*>\s*(<span[^>]*>)?Chess/);
  });
});

describe('the chess page in the repository', () => {
  it('holds the files that the page needs', () => {
    for (const file of PAGE_FILES) {
      expect(fs.existsSync(path.join(repoRoot, 'chess', file))).toBe(true);
    }
  });

  it('holds no service of its own', () => {
    expect(fs.existsSync(path.join(repoRoot, 'chess', 'server.mjs'))).toBe(false);
  });

  it('asks Lichess from the browser', () => {
    // The browser talks to Lichess itself, so the site is not in the way
    // and no key of the API is needed.
    const app = read('chess', 'app.js');
    expect(app).toContain('lichess.js');
    const module = read('chess', 'lichess.js');
    expect(module).toContain("export const LICHESS = 'https://lichess.org'");
    expect(module).toContain('${LICHESS}/api/puzzle/next');
    expect(module).toContain('${LICHESS}/api/cloud-eval');
    expect(module).toContain("export const TABLEBASE = 'https://tablebase.lichess.org'");
  });

  it('does not ask the site for anything', () => {
    const app = read('chess', 'app.js');
    expect(app).not.toContain('/chess/api');
    expect(app).not.toContain('marinbrusic.from.hr');
  });

  it('judges the moves of the visitor in the browser', () => {
    // The line of the puzzle is in the memory of the browser, and the page
    // tells at once when a move is not the wanted one.
    const app = read('chess', 'app.js');
    expect(app).toContain('state.solution');
    expect(app).toContain('Wrong move');
  });
});
