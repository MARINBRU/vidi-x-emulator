import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES } from '../seo/pages.mjs';

/**
 * The tests of the way the chess page is put on the site.
 *
 * The page is a static page, and the moves of the visitor and of the
 * opponent are handled by a small service. That service has to be there on
 * the Raspberry Pi and on the phone, and the web server has to send the
 * requests for it to that service and to nothing else.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

const nginx = read('scripts', 'nginx', 'server.conf');
const setup = read('setup.sh');
const setupTermux = read('setup-termux.sh');
const deploy = read('scripts', 'deploy.sh');
const platform = read('scripts', 'platform.sh');
const watchdog = read('scripts', 'watchdog.sh');

/** The port the chess service listens on. */
const PORT = '3081';

describe('the chess service on the Raspberry Pi', () => {
  it('is installed as a service of its own', () => {
    expect(setup).toContain('/etc/systemd/system/chess.service');
    expect(setup).toContain('ExecStart=${NODE_BIN} ${CHESS_DIR}/server.mjs');
    // The service runs as the web server user and not as root.
    expect(setup).toMatch(/chess\.service[\s\S]*?User=www-data/);
    expect(setup).toContain('chown -R www-data:www-data "$CHESS_DIR"');
  });

  it('listens on the loopback interface only', () => {
    expect(setup).toContain('Environment=CHESS_HOST=127.0.0.1');
    expect(setup).toContain(`Environment=CHESS_PORT=${PORT}`);
  });

  it('is started with the rest of the site', () => {
    expect(setup).toContain('systemctl enable --now chess.service');
    expect(setup).toContain('systemctl restart chess.service');
  });

  it('gets the rules of chess next to it', () => {
    // The service reads the rules from the file next to it.
    expect(setup).toContain('cp "$SCRIPT_DIR/chess/chess-rules.js" "$CHESS_DIR/chess-rules.js"');
  });
});

describe('the chess service on the phone', () => {
  it('is a runit service, because Termux has no systemd', () => {
    expect(setupTermux).toContain('mkdir -p "$SERVICE_DIR/vidix-chess"');
    expect(setupTermux).toContain('exec $PREFIX/bin/node $VIDIX_CHESS_DIR/server.mjs');
    // Termux has no systemd, so the script must not try to use it.
    expect(setupTermux).not.toMatch(/systemctl\s+(start|enable|restart)/);
  });

  it('listens on the loopback interface only', () => {
    expect(setupTermux).toContain('export CHESS_HOST=127.0.0.1');
    expect(setupTermux).toContain(`export CHESS_PORT=${PORT}`);
  });

  it('is started with the rest of the services', () => {
    expect(setupTermux).toMatch(/for service in [^\n]*vidix-chess/);
  });

  it('is watched by the supervisor', () => {
    expect(setupTermux).toMatch(/for service in [^\n]*vidix-chess/);
  });
});

describe('the web server and the chess page', () => {
  it('sends the short address to the page', () => {
    expect(nginx).toMatch(/location = \/chess \{\s*return 301 \/chess\/;/);
  });

  it('serves the page itself', () => {
    expect(nginx).toMatch(/location \/chess\/ \{[\s\S]*?try_files \$uri \$uri\/ \/chess\/index\.html;/);
  });

  it('sends the requests of the service to the chess service', () => {
    expect(nginx).toContain(`proxy_pass http://127.0.0.1:${PORT}/chess/api/;`);
  });

  it('does not send the rest of the site to the chess service', () => {
    // Only the address of the service is a proxy. Everything else is a
    // plain file of the web root.
    const proxies = nginx.match(/proxy_pass[^;]+;/g) || [];
    expect(proxies).toHaveLength(3);
    expect(proxies.join(' ')).toContain('3080/localshare/ws');
    expect(proxies.join(' ')).toContain(`${PORT}/chess/api/`);
  });
});

describe('the deploy of the chess page', () => {
  it('publishes the files of the page', () => {
    expect(deploy).toContain('mkdir -p "$WEB_ROOT/chess"');
    expect(deploy).toContain('chess/{index.html,style.css,app.js,chess-rules.js}');
  });

  it('gives the service its new files and restarts it', () => {
    // The service runs from a directory of its own, and that directory is
    // the same one the setup script uses. If the two were different, the
    // service would keep running the file of the last setup.
    expect(deploy).toContain('cp "$REPO_DIR/chess/server.mjs" "$VIDIX_CHESS_DIR/server.mjs"');
    expect(deploy).toContain('cp "$REPO_DIR/chess/chess-rules.js" "$VIDIX_CHESS_DIR/chess-rules.js"');
    expect(deploy).toContain('vidix_restart_service chess');
  });

  it('gives the service the node of the system, and not the one of a user', () => {
    // The service runs as the web server user, which cannot reach the
    // programs of one user. A node that was installed in a home folder
    // would keep the service from starting.
    expect(deploy).toContain('NODE_BIN="/usr/bin/node"');
    expect(setup).toContain('NODE_BIN="/usr/bin/node"');
    // And the home folder is only hidden when the program does not live
    // there.
    expect(deploy).toContain('PROTECT_HOME="ProtectHome=false"');
    expect(deploy).toContain('/home/*) PROTECT_HOME="ProtectHome=false" ;;');
  });

  it('says when the service does not answer', () => {
    // A service that does not start has to be reported where the deploy
    // happens, with the reason, and not on the page of every visitor.
    expect(deploy).toContain('http://127.0.0.1:3081/chess/api/health');
    expect(deploy).toContain('journalctl -u chess.service');
  });

  it('installs the service when the machine does not have it yet', () => {
    // A server that was set up before the chess page existed still has to
    // end up with the service, without the whole setup script again.
    expect(deploy).toContain('"$VIDIX_CHESS_UNIT"');
    expect(deploy).toContain('systemctl enable chess.service');
    expect(deploy).toContain('systemctl daemon-reload');
    // The unit is written where systemd reads it.
    expect(platform).toContain('/etc/systemd/system/chess.service');
    // The service of the phone is a script for the runit supervisor.
    expect(deploy).toContain('"$VIDIX_SERVICE_DIR/vidix-chess/run"');
  });

  it('tells the web server about the chess routes', () => {
    // Without the routes the page is published but never served.
    expect(deploy).toContain("location /chess/' \"$NGINX_SITE_CONF\"");
    expect(deploy).toContain('vidix_render_nginx_server');
    // The old configuration is put back when the web server refuses the
    // new one, so a mistake cannot take the whole site down.
    expect(deploy).toContain('The web server did not take the new configuration');
  });

  it('publishes the files of the page on the phone as well', () => {
    expect(setupTermux).toContain('mkdir -p "$WEB_ROOT/chess"');
    expect(setupTermux).toContain('chess/{index.html,style.css,app.js,chess-rules.js}');
  });
});

describe('the helper of the platform', () => {
  it('knows the name the chess service really has', () => {
    // The services on Android carry the vidix- prefix, because the names
    // have to stay clear of the ones the Termux packages bring.
    expect(platform).toMatch(/chess\) echo "vidix-chess" ;;/);
  });

  it('knows where the chess service keeps its files', () => {
    // The setup script and the deploy script have to use the same path,
    // or else the service would keep running the file of the last setup.
    expect(platform).toContain('VIDIX_CHESS_DIR');
    expect(setup).toContain('CHESS_DIR="${VIDIX_CHESS_DIR:-/opt/chess}"');
    expect(setupTermux).toContain('"$VIDIX_CHESS_DIR/server.mjs"');
  });
});

describe('the watchdog', () => {
  it('restarts the chess service when it stops answering', () => {
    expect(watchdog).toContain('http://127.0.0.1:3081/chess/api/health');
    expect(watchdog).toContain('vidix_restart_service chess');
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
    const home = read('site', 'home.html');
    expect(home).toContain('<a href="/chess/">Chess</a>');
  });
});

describe('the chess page in the repository', () => {
  it('holds the files that the page needs', () => {
    for (const file of ['index.html', 'style.css', 'app.js', 'chess-rules.js', 'server.mjs']) {
      expect(fs.existsSync(path.join(repoRoot, 'chess', file))).toBe(true);
    }
  });

  it('never gets the solution of the puzzle it is playing', () => {
    // The solution stays on the server. The page may not read it out of
    // the puzzle it was given, or else the answer would be in the browser
    // of the visitor. It is only asked for when the visitor gives up.
    const app = read('chess', 'app.js');
    expect(app).not.toMatch(/puzzle\.solution/);
    expect(app).not.toMatch(/answer\.solution/);
  });

  it('asks the service of the site and not the API of Lichess', () => {
    // The browser talks to the service of the site, and the service of the
    // site talks to Lichess. That keeps the key of the API, if there is
    // one, and the rate limits of the API out of the way of the visitors.
    const app = read('chess', 'app.js');
    expect(app).not.toContain('lichess.org');
    expect(app).not.toContain('tablebase.lichess.org');
  });
});
