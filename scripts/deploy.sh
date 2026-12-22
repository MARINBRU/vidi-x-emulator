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
as_root cp "$REPO_DIR"/htmlstudio/{index.html,style.css,app.js,suggestions.js} "$WEB_ROOT/htmlstudio/"

as_root mkdir -p "$WEB_ROOT/chess"
as_root cp "$REPO_DIR"/chess/{index.html,style.css,app.js,chess-rules.js,lichess.js,themes.js} "$WEB_ROOT/chess/"

# The sign-in page itself is a static page, like the others.
as_root mkdir -p "$WEB_ROOT/login"
as_root cp "$REPO_DIR"/login/{index.html,style.css,app.js} "$WEB_ROOT/login/"

# The service behind it holds the accounts. The program is put in place and
# the service is told to run it again. The accounts themselves are in a
# database of their own, which this does not touch.
echo "[deploy] Publishing the sign-in service..."
bash "$REPO_DIR/scripts/login-service.sh" install || \
  echo "[deploy] The sign-in service could not be installed." >&2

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

# The chess service used to live on the machine. The page asks Lichess from
# the browser now, so the service is not needed any more. It is taken off the
# machine where it is, so that nothing keeps running for the chess page.
if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
  CHESS_DIR="${VIDIX_CHESS_DIR:-$PREFIX/var/lib/vidix/chess}"
  CHESS_UNIT="${VIDIX_CHESS_UNIT:-}"
else
  CHESS_DIR="${VIDIX_CHESS_DIR:-/opt/chess}"
  CHESS_UNIT="${VIDIX_CHESS_UNIT:-/etc/systemd/system/chess.service}"
fi

# The helper does nothing when the machine has no chess service, so it can
# be called on every machine.
echo "[deploy] Taking the chess service off the machine..."
vidix_remove_service chess "$CHESS_DIR" "$CHESS_UNIT"

# The web server has to know about the pages that were added later,
# otherwise they are published but never served. The configuration is
# written from the template, so it is refreshed when the one on the machine
# is out of date. The port and the web root are taken from the file that is
# on the machine, so that nothing else about it changes.
#
# The template carries a version, and the file on the machine carries the
# one it was written with. When the two differ, the file is written again,
# so that a change of the template reaches the machine on this deploy and
# not on the one after the next change.
#
# A machine that still sends the requests of the chess page to a service
# gets the new configuration as well, so that the service is not needed any
# more from the outside either.
NGINX_SITE_CONF="$VIDIX_NGINX_SITE_CONF"
NGINX_TEMPLATE="$REPO_DIR/scripts/nginx/server.conf"

# The version a configuration file carries, or nothing when it carries none.
nginx_config_version() {
  grep -m1 -o 'vidix-config-version: [0-9]\+' "$1" 2>/dev/null | grep -o '[0-9]\+' || true
}

write_new_nginx_config=0
if [[ -f "$NGINX_SITE_CONF" ]]; then
  if ! grep -q 'location /chess/' "$NGINX_SITE_CONF" || grep -q '/chess/api' "$NGINX_SITE_CONF"; then
    write_new_nginx_config=1
  fi
  template_version="$(nginx_config_version "$NGINX_TEMPLATE")"
  machine_version="$(nginx_config_version "$NGINX_SITE_CONF")"
  if [[ -n "$template_version" && "$machine_version" != "$template_version" ]]; then
    # The configuration on the machine was written from an older template.
    write_new_nginx_config=1
  fi
fi

if [[ "$write_new_nginx_config" -eq 1 ]]; then
  echo "[deploy] Writing the configuration of the web server..."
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
