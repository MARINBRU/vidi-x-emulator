#!/usr/bin/env bash
# Build the site and publish it to the web root.
#
# This is the part that has to run again every time the site changes. It is
# separate from setup.sh, which only prepares the machine, so that a later
# update does not reinstall packages or rewrite the whole system.
#
# It runs the same way on a Raspberry Pi and on a phone with Termux. The
# platform helper decides whether the files are written with sudo, and which
# command restarts a service.
#
# Usage:
#   bash scripts/deploy.sh                 # build and publish
#   bash scripts/deploy.sh --skip-build    # publish what is already built
#
# Environment:
#   VIDIX_BRANCH   Branch to deploy. Defaults to main.
#   VIDIX_WEB_ROOT Where the site is published. Defaults to /var/www/html,
#                  or to the Termux prefix on Android.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/platform.sh"
source "$REPO_DIR/scripts/nginx/render.sh"

BRANCH="${VIDIX_BRANCH:-main}"
WEB_ROOT="${VIDIX_WEB_ROOT}"
APP_DIR="${VIDIX_APP_DIR}"
SKIP_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

cd "$REPO_DIR"

echo "[deploy] Platform: $VIDIX_PLATFORM"
echo "[deploy] Branch: $BRANCH"

# The website is published from the branch that is asked for. The fetch comes
# first, because on a fresh clone the branch is not known yet and checking for
# it before the fetch would wrongly report it missing.
git fetch origin "$BRANCH" 2>/dev/null || git fetch origin || true

# A missing branch is a mistake worth stopping for, because deploying the
# wrong tree silently would put the wrong files online.
if git rev-parse --verify "origin/$BRANCH" >/dev/null 2>&1; then
  git checkout "$BRANCH"
  git reset --hard "origin/$BRANCH"
else
  echo "[deploy] Branch '$BRANCH' is not on the remote. Keeping the current checkout." >&2
fi

# The build needs the lock file. Without it npm has nothing to install from,
# and the failure it reports is long and hard to read. This says plainly
# that the branch does not hold the code.
if [[ ! -f "$REPO_DIR/package-lock.json" ]]; then
  echo "[deploy] There is no package-lock.json in '$BRANCH'." >&2
  echo "[deploy] That branch does not hold the site, so there is nothing to publish." >&2
  echo "[deploy] Fetch it and try again, or set VIDIX_BRANCH to the branch you want." >&2
  exit 1
fi

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  echo "[deploy] Installing dependencies..."
  # npm ci installs exactly what the lock file says, so every machine ends up
  # with the same tree. The lock file is the same on x86 and arm64, and npm
  # picks the matching native build on its own.
  npm ci --legacy-peer-deps --no-audit --no-fund

  echo "[deploy] Building the production bundle..."
  npm run build
fi

# The sitemap and the robots file describe the whole site, so they are built
# from the same commit that is being published.
echo "[deploy] Building sitemap.xml and robots.txt..."
node "$REPO_DIR/scripts/seo/build-sitemap.mjs" "$REPO_DIR/dist-seo"

echo "[deploy] Publishing to $WEB_ROOT..."

as_root mkdir -p "$WEB_ROOT/vidix-emulator"
as_root rm -rf "$WEB_ROOT/vidix-emulator/"
as_root cp -r "$REPO_DIR/dist/." "$WEB_ROOT/vidix-emulator/"

as_root mkdir -p "$WEB_ROOT/localshare"
as_root cp "$REPO_DIR/localshare/index.html" "$WEB_ROOT/localshare/index.html"

as_root mkdir -p "$WEB_ROOT/textshare"
as_root cp "$REPO_DIR"/textshare/{index.html,style.css,app.js} "$WEB_ROOT/textshare/"

as_root mkdir -p "$WEB_ROOT/htmlstudio"
as_root cp "$REPO_DIR"/htmlstudio/{index.html,style.css,app.js} "$WEB_ROOT/htmlstudio/"

as_root mkdir -p "$WEB_ROOT/chess"
as_root cp "$REPO_DIR"/chess/{index.html,style.css,app.js,chess-rules.js} "$WEB_ROOT/chess/"

as_root cp "$REPO_DIR/site/home.html" "$WEB_ROOT/index.html"
as_root cp "$REPO_DIR/dist-seo/sitemap.xml" "$WEB_ROOT/sitemap.xml"
as_root cp "$REPO_DIR/dist-seo/robots.txt" "$WEB_ROOT/robots.txt"

# The IndexNow key proves that this host owns the site, so it has to be
# reachable at the site root under its own name.
INDEXNOW_KEY_FILE="$REPO_DIR/scripts/seo/indexnow.key"
if [[ -f "$INDEXNOW_KEY_FILE" ]]; then
  INDEXNOW_KEY="$(tr -d '[:space:]' < "$INDEXNOW_KEY_FILE")"
  if [[ -f "$REPO_DIR/dist-seo/$INDEXNOW_KEY.txt" ]]; then
    as_root cp "$REPO_DIR/dist-seo/$INDEXNOW_KEY.txt" "$WEB_ROOT/$INDEXNOW_KEY.txt"
  fi
fi

# The Bing verification file belongs to the Bing account, so it is only
# published when it is present.
if [[ -f "$REPO_DIR/scripts/seo/BingSiteAuth.xml" ]]; then
  as_root cp "$REPO_DIR/scripts/seo/BingSiteAuth.xml" "$WEB_ROOT/BingSiteAuth.xml"
fi

# On Linux the web root belongs to the web server user. On Termux the files
# belong to the Termux user already, and there is no second user, so the
# ownership is left alone.
if [[ "$VIDIX_PLATFORM" != "termux" ]]; then
  as_root chown -R www-data:www-data "$WEB_ROOT" || \
    echo "[deploy] Could not change the ownership of the web root. The files are published anyway." >&2
fi
as_root chmod -R 755 "$WEB_ROOT" || \
  echo "[deploy] Could not change the permissions of the web root. The files are published anyway." >&2

# The relay runs from its own copy of the server, so it needs the new one
# before it is restarted.
if [[ -f "$APP_DIR/server.mjs" ]]; then
  as_root cp "$REPO_DIR/localshare/server.mjs" "$APP_DIR/server.mjs"
  # On Linux the relay runs as the web server user, so the file has to
  # belong to that user. On Termux the file already belongs to the only user
  # there is.
  if [[ "$VIDIX_PLATFORM" != "termux" ]]; then
    as_root chown www-data:www-data "$APP_DIR/server.mjs" || true
  fi
  as_root chmod 755 "$APP_DIR/server.mjs"
  vidix_restart_service localshare || echo "[deploy] Could not restart the relay." >&2
fi

# The chess service runs from its own copy of the server, so it needs the
# new one before it is restarted.
#
# The service itself is installed when it is not on the machine yet. A
# server that was set up before the chess page existed gets it here, so a
# later change does not need the whole setup script again.
echo "[deploy] Publishing the chess service..."
as_root mkdir -p "$VIDIX_CHESS_DIR"
as_root cp "$REPO_DIR/chess/server.mjs" "$VIDIX_CHESS_DIR/server.mjs"
as_root cp "$REPO_DIR/chess/chess-rules.js" "$VIDIX_CHESS_DIR/chess-rules.js"
# On Linux the service runs as the web server user, so the files have to
# belong to that user. On Termux they belong to the only user there is.
if [[ "$VIDIX_PLATFORM" != "termux" ]]; then
  as_root chown www-data:www-data "$VIDIX_CHESS_DIR/server.mjs" || true
  as_root chown www-data:www-data "$VIDIX_CHESS_DIR/chess-rules.js" || true
fi
as_root chmod 755 "$VIDIX_CHESS_DIR/server.mjs"
as_root chmod 644 "$VIDIX_CHESS_DIR/chess-rules.js"

if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
  # The phone runs the services with runit, so the service is a small script
  # in the folder of the runit supervisor.
  run_file="$(mktemp)"
  cat > "$run_file" << EOF
#!$PREFIX/bin/sh
export CHESS_HOST=127.0.0.1
export CHESS_PORT=3081
exec $PREFIX/bin/node $VIDIX_CHESS_DIR/server.mjs
EOF
  if [[ ! -f "$VIDIX_SERVICE_DIR/vidix-chess/run" ]] || ! cmp -s "$run_file" "$VIDIX_SERVICE_DIR/vidix-chess/run"; then
    echo "[deploy] Writing the service of the chess page for the phone..."
    as_root mkdir -p "$VIDIX_SERVICE_DIR/vidix-chess"
    as_root cp "$run_file" "$VIDIX_SERVICE_DIR/vidix-chess/run"
    as_root chmod 700 "$VIDIX_SERVICE_DIR/vidix-chess/run"
    sv-enable vidix-chess || true
  fi
  rm -f "$run_file"
else
  # The Raspberry Pi runs the services with systemd, so the service is a
  # unit of its own. It listens on the loopback interface only, so it is
  # not reachable from the network without the tunnel.
  #
  # The service runs as the web server user, and that user cannot reach
  # the programs of one user. The node of the system is used when there is
  # one, so the service does not depend on the account that published the
  # site. A node that was installed in a home folder is a last resort.
  NODE_BIN="/usr/bin/node"
  if [[ ! -x "$NODE_BIN" ]]; then
    NODE_BIN="$(command -v node)"
  fi
  # The home folder is hidden from the service, so a program that lives
  # there cannot be run. When node was installed there, the home folder
  # has to stay open.
  PROTECT_HOME="ProtectHome=true"
  case "$NODE_BIN" in
    /home/*) PROTECT_HOME="ProtectHome=false" ;;
  esac

  unit_file="$(mktemp)"
  cat > "$unit_file" << EOF
[Unit]
Description=Chess Puzzle Service
After=network.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=${VIDIX_CHESS_DIR}
Environment=CHESS_HOST=127.0.0.1
Environment=CHESS_PORT=3081
ExecStart=${NODE_BIN} ${VIDIX_CHESS_DIR}/server.mjs
Restart=always
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
${PROTECT_HOME}

[Install]
WantedBy=multi-user.target
EOF

  # The unit is written when it is not there, and also when it is not the
  # one this script writes. A unit that is out of date is often why the
  # service does not start, and it has to be put right without asking
  # anybody to go and look for it.
  if [[ ! -f "$VIDIX_CHESS_UNIT" ]] || ! cmp -s "$unit_file" "$VIDIX_CHESS_UNIT"; then
    echo "[deploy] Writing the unit of the chess service..."
    as_root cp "$unit_file" "$VIDIX_CHESS_UNIT"
    as_root systemctl daemon-reload
    as_root systemctl enable chess.service
  fi
  rm -f "$unit_file"
fi
vidix_restart_service chess || echo "[deploy] Could not restart the chess service." >&2

# The service is asked whether it answers. A service that does not start is
# reported here, with the reason, instead of on the page of every visitor.
if [[ "$VIDIX_PLATFORM" != "termux" ]]; then
  sleep 1
  if ! curl -fsS --max-time 5 "http://127.0.0.1:3081/chess/api/health" >/dev/null 2>&1; then
    echo "[deploy] The chess service does not answer on 127.0.0.1:3081." >&2
    echo "[deploy] The journal of the service says why:" >&2
    as_root journalctl -u chess.service -n 20 --no-pager >&2 || true
  fi
fi

# The web server has to know about the chess page, otherwise the page is
# published but never served. The configuration is written from the
# template, so it is refreshed when the one on the machine does not have the
# chess routes yet. The port and the web root are taken from the file that
# is on the machine, so that nothing else about it changes.
NGINX_SITE_CONF="$VIDIX_NGINX_SITE_CONF"

if [[ -f "$NGINX_SITE_CONF" ]] && ! grep -q 'location /chess/' "$NGINX_SITE_CONF"; then
  echo "[deploy] Adding the chess routes to the web server..."
  listen_port="$(sed -n 's/^[[:space:]]*listen[[:space:]]\{1,\}\([0-9]\{1,\}\)[[:space:]]*default_server;.*/\1/p' "$NGINX_SITE_CONF" | head -1)"
  web_root="$(sed -n 's/^[[:space:]]*root[[:space:]]\{1,\}\([^;]*\);.*/\1/p' "$NGINX_SITE_CONF" | head -1)"
  # The lines that listen on a port besides the main one, such as the port
  # the tunnel is pointed at. They are kept as they are.
  extra_listen="$(grep -E '^[[:space:]]*listen[[:space:]]' "$NGINX_SITE_CONF" | grep -v 'default_server' | sed 's/^[[:space:]]*/    /' | paste -sd'\n' -)"

  if [[ -n "$listen_port" && -n "$web_root" ]]; then
    old_conf="$(mktemp)"
    as_root cp "$NGINX_SITE_CONF" "$old_conf"
    vidix_render_nginx_server "$listen_port" "$extra_listen" "$web_root" | \
      as_root tee "$NGINX_SITE_CONF" > /dev/null

    # The new configuration is checked before the web server is told about
    # it. A configuration it refuses would leave the whole site down, so
    # the old one is put back when that happens.
    nginx_ok=0
    if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
      nginx -t -c "$PREFIX/etc/nginx/vidix.conf" > /dev/null 2>&1 || nginx_ok=1
    else
      as_root nginx -t > /dev/null 2>&1 || nginx_ok=1
    fi
    if [[ "$nginx_ok" -ne 0 ]]; then
      as_root cp "$old_conf" "$NGINX_SITE_CONF"
      echo "[deploy] The web server did not take the new configuration, so the old one was kept." >&2
    fi
    rm -f "$old_conf"
  else
    echo "[deploy] The web server configuration could not be read, so it was left alone." >&2
  fi
fi

# The web server is told about the new files. On Linux it reloads its
# configuration. On Termux nginx is a runit service, and it is reloaded the
# same way.
vidix_reload_web || echo "[deploy] Could not reload the web server." >&2

echo "[deploy] Published $(git rev-parse --short HEAD) from $BRANCH."
echo "[deploy] Telling the search engines about the change..."
node "$REPO_DIR/scripts/seo/submit-indexnow.mjs" || true
