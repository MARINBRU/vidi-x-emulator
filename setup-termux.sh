#!/usr/bin/env bash
# Set up the site on an Android phone running Termux.
#
# This is the phone counterpart of setup.sh. It does the same job on a
# machine that has no systemd and no root: it installs the packages, builds
# the site, publishes it, and starts the services.
#
# What is different from a Raspberry Pi, and why:
#
#   * The package manager is `pkg`, not `apt`.
#   * The services are runit services, not systemd units. termux-services
#     provides the runit supervisor and the sv commands.
#   * There is no sudo and no root. Everything lives inside the Termux
#     prefix, which the Termux user owns, so the site is published there.
#   * nginx cannot listen on port 80 without root, because Android does not
#     let an ordinary app bind a port below 1024. It listens on 8080
#     instead, and the Cloudflare Tunnel points at that port.
#
# Before running this, install Termux and Termux:Boot from F-Droid or the
# Termux GitHub releases, and run `termux-setup-storage` once so the script
# can read the shared storage.
#
# Usage:
#   bash setup-termux.sh
#
# Environment:
#   VIDIX_BRANCH        Branch to publish. Defaults to main.
#   VIDIX_HTTP_PORT     Port for nginx. Defaults to 8080.
#   VIDIX_WEB_ROOT      Where the site is published.
#   VIDIX_CLOUDFLARE_TOKEN_FILE
#                       File that holds the Cloudflare Tunnel token. When it
#                       is missing the tunnel stays off.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/scripts/platform.sh"

if [[ "$VIDIX_PLATFORM" != "termux" ]]; then
  echo "This script only runs in Termux on Android." >&2
  echo "On a Raspberry Pi, use setup.sh instead." >&2
  exit 1
fi

DEPLOY_BRANCH="${VIDIX_BRANCH:-main}"
HTTP_PORT="${VIDIX_HTTP_PORT:-8080}"
WEB_ROOT="${VIDIX_WEB_ROOT:-$PREFIX/var/www/html}"
APP_DIR="${VIDIX_APP_DIR:-$PREFIX/var/lib/vidix}"
LOG_DIR="$PREFIX/var/log"
SERVICE_DIR="$PREFIX/var/service"

echo "============================================================"
echo " marinbrusic.from.hr — Termux Setup on Android"
echo "   host    : $(uname -a)"
echo "   prefix  : $PREFIX"
echo "   port    : $HTTP_PORT"
echo "============================================================"

# 1. Install the packages.
#
# nginx, cloudflared, and nodejs-lts are all official Termux packages, so
# they are built for Android and do not need a compiler or a root.
echo "[1/7] Installing packages..."
pkg update -y
pkg install -y git curl ca-certificates nginx cloudflared nodejs-lts termux-services cronie termux-tools

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is still missing after the installation." >&2
  exit 1
fi

# 2. Fetch the code and build the production bundle.
cd "$SCRIPT_DIR"

echo "[2/7] Fetching the code and building..."
git fetch origin "$DEPLOY_BRANCH" 2>/dev/null || git fetch origin || true
if git rev-parse --verify "origin/$DEPLOY_BRANCH" >/dev/null 2>&1; then
  git checkout "$DEPLOY_BRANCH"
  git reset --hard "origin/$DEPLOY_BRANCH"
else
  echo "Branch '$DEPLOY_BRANCH' is not on the remote. Keeping the current checkout." >&2
fi

# npm installs the Android ARM64 builds of the native parts on its own, so
# nothing has to be compiled on the phone.
npm ci --legacy-peer-deps --no-audit --no-fund
npm run build
node "$SCRIPT_DIR/scripts/seo/build-sitemap.mjs" "$SCRIPT_DIR/dist-seo"

# 3. Publish the site.
#
# The whole site goes into the Termux prefix. The phone has no separate web
# root and no second user, so the Termux user is the only one that reads the
# files, and it owns all of them.
echo "[3/7] Publishing the site to $WEB_ROOT..."
mkdir -p "$WEB_ROOT/vidix-emulator"
rm -rf "$WEB_ROOT/vidix-emulator/"
cp -r "$SCRIPT_DIR/dist/." "$WEB_ROOT/vidix-emulator/"

mkdir -p "$WEB_ROOT/localshare"
cp "$SCRIPT_DIR/localshare/index.html" "$WEB_ROOT/localshare/index.html"

mkdir -p "$WEB_ROOT/textshare"
cp "$SCRIPT_DIR"/textshare/{index.html,style.css,app.js} "$WEB_ROOT/textshare/"

mkdir -p "$WEB_ROOT/htmlstudio"
cp "$SCRIPT_DIR"/htmlstudio/{index.html,style.css,app.js} "$WEB_ROOT/htmlstudio/"

cp "$SCRIPT_DIR/site/home.html" "$WEB_ROOT/index.html"
cp "$SCRIPT_DIR/dist-seo/sitemap.xml" "$WEB_ROOT/sitemap.xml"
cp "$SCRIPT_DIR/dist-seo/robots.txt" "$WEB_ROOT/robots.txt"

INDEXNOW_KEY_FILE="$SCRIPT_DIR/scripts/seo/indexnow.key"
if [[ -f "$INDEXNOW_KEY_FILE" ]]; then
  INDEXNOW_KEY="$(tr -d '[:space:]' < "$INDEXNOW_KEY_FILE")"
  if [[ -f "$SCRIPT_DIR/dist-seo/$INDEXNOW_KEY.txt" ]]; then
    cp "$SCRIPT_DIR/dist-seo/$INDEXNOW_KEY.txt" "$WEB_ROOT/$INDEXNOW_KEY.txt"
  fi
fi

if [[ -f "$SCRIPT_DIR/scripts/seo/BingSiteAuth.xml" ]]; then
  cp "$SCRIPT_DIR/scripts/seo/BingSiteAuth.xml" "$WEB_ROOT/BingSiteAuth.xml"
  echo "Published BingSiteAuth.xml for Bing Webmaster Tools verification."
fi

chmod -R 755 "$WEB_ROOT" 2>/dev/null || true

# 4. Configure nginx.
#
# The configuration is the same one the Raspberry Pi uses. Only the listen
# port and the web root change, because Android does not let the app bind
# port 80 and because the files live inside the Termux prefix.
echo "[4/7] Configuring nginx..."
mkdir -p "$LOG_DIR/nginx" "$PREFIX/var/lib/nginx" "$PREFIX/tmp"

sed -e "s|__LISTEN_PORT__|$HTTP_PORT|g" \
    -e "s|__WEB_ROOT__|$WEB_ROOT|g" \
    "$SCRIPT_DIR/scripts/nginx/server.conf" > "$PREFIX/etc/nginx/vidix.conf"

# Termux keeps its own nginx.conf with the paths that the package expects.
# The site configuration is pulled in from that file, so the paths that
# Termux sets up stay untouched.
VIRTUAL_HOST_CONF="$PREFIX/etc/nginx/vidix.conf"
if ! grep -q "include $VIRTUAL_HOST_CONF" "$PREFIX/etc/nginx/nginx.conf" 2>/dev/null; then
  # The include goes inside the http block, right before its closing brace.
  python3 - "$PREFIX/etc/nginx/nginx.conf" "$VIRTUAL_HOST_CONF" << 'PYEOF'
import re
import sys

config_path, include_path = sys.argv[1], sys.argv[2]
with open(config_path, encoding='utf-8') as handle:
    text = handle.read()

if 'include ' + include_path in text:
    sys.exit(0)

# The last closing brace of the file closes the http block.
index = text.rstrip().rfind('}')
if index == -1:
    raise SystemExit('The nginx configuration has no closing brace.')

text = text[:index] + '    include ' + include_path + ';\n' + text[index:]
with open(config_path, 'w', encoding='utf-8') as handle:
    handle.write(text)
PYEOF
fi

nginx -t -c "$PREFIX/etc/nginx/nginx.conf" 2>&1 | sed 's/^/    /' || true

# 5. Install the runit services.
#
# Termux keeps the services in $PREFIX/var/service. A directory with a run
# script is a service, and termux-services starts and supervises it.
echo "[5/7] Installing the services..."
mkdir -p "$APP_DIR"
cp "$SCRIPT_DIR/localshare/server.mjs" "$APP_DIR/server.mjs"
cp "$SCRIPT_DIR/localshare/index.html" "$APP_DIR/index.html"
chmod 755 "$APP_DIR/server.mjs"

mkdir -p "$SERVICE_DIR/vidix-localshare"
cat > "$SERVICE_DIR/vidix-localshare/run" << EOF
#!$PREFIX/bin/sh
exec $PREFIX/bin/node $APP_DIR/server.mjs
EOF
chmod 700 "$SERVICE_DIR/vidix-localshare/run"

# The relay listens on the loopback interface only, so it is not reachable
# from the network without the tunnel.
mkdir -p "$SERVICE_DIR/vidix-localshare/log"
cat > "$SERVICE_DIR/vidix-localshare/log/run" << EOF
#!$PREFIX/bin/sh
exec $PREFIX/share/termux-services/svlogger -t $LOG_DIR/vidix-localshare
EOF
chmod 700 "$SERVICE_DIR/vidix-localshare/log/run"

# The deploy hook is the same program as on the Raspberry Pi. It only listens
# on the loopback interface and only accepts a request with the right
# signature.
if [[ -n "${VIDIX_DEPLOY_HOOK_SECRET:-}" ]]; then
  mkdir -p "$PREFIX/var/lib/vidix"
  printf 'DEPLOY_HOOK_SECRET=%s\n' "$VIDIX_DEPLOY_HOOK_SECRET" > "$PREFIX/var/lib/vidix/deploy-hook.env"
  chmod 600 "$PREFIX/var/lib/vidix/deploy-hook.env"

  mkdir -p "$SERVICE_DIR/vidix-deploy-hook"
  cat > "$SERVICE_DIR/vidix-deploy-hook/run" << EOF
#!$PREFIX/bin/sh
export DEPLOY_HOOK_SECRET="\$(cat $PREFIX/var/lib/vidix/deploy-hook.env | sed 's/^DEPLOY_HOOK_SECRET=//')"
export DEPLOY_HOOK_PORT=3090
export DEPLOY_HOOK_BRANCH=$DEPLOY_BRANCH
export DEPLOY_HOOK_REPO=$SCRIPT_DIR
export DEPLOY_HOOK_LOG=$SCRIPT_DIR/deploy.log
exec $PREFIX/bin/node $SCRIPT_DIR/scripts/deploy-webhook.mjs
EOF
  chmod 700 "$SERVICE_DIR/vidix-deploy-hook/run"
  echo "The deploy hook is configured on 127.0.0.1:3090."
else
  echo "No VIDIX_DEPLOY_HOOK_SECRET given, so the deploy hook stays off."
fi

# 6. The Cloudflare Tunnel.
#
# The tunnel is what puts the site on the internet. It is the only part that
# needs the Cloudflare account, so it stays off until the token is given.
echo "[6/7] Configuring the Cloudflare Tunnel..."
TOKEN_FILE="${VIDIX_CLOUDFLARE_TOKEN_FILE:-$HOME/.cloudflared/token}"
if [[ -n "${VIDIX_CLOUDFLARE_TOKEN:-}" ]]; then
  mkdir -p "$HOME/.cloudflared"
  printf '%s' "$VIDIX_CLOUDFLARE_TOKEN" > "$TOKEN_FILE"
  chmod 600 "$TOKEN_FILE"
fi

if [[ -f "$TOKEN_FILE" ]]; then
  # The cloudflared package in Termux already ships a service that reads the
  # token from this file, so it only has to be started.
  sv enable cloudflared 2>/dev/null || true
  rm -f "$SERVICE_DIR/cloudflared/down"
  sv up cloudflared 2>/dev/null || true
  echo "The tunnel is running against $TOKEN_FILE."
  echo "Point the tunnel at http://localhost:$HTTP_PORT."
else
  echo "No tunnel token found at $TOKEN_FILE, so the tunnel stays off."
  echo "Put the token there, then run: sv up cloudflared"
fi

# 7. Start everything and make it survive a reboot.
echo "[7/7] Starting the services..."
for service in vidix-localshare vidix-deploy-hook; do
  if [[ -d "$SERVICE_DIR/$service" ]]; then
    sv enable "$service" 2>/dev/null || true
    sv up "$service" 2>/dev/null || true
  fi
done

# The nginx package ships its own service. It is enabled here, and the
# configuration above is what it reads.
sv enable nginx 2>/dev/null || true
rm -f "$SERVICE_DIR/nginx/down"
sv up nginx 2>/dev/null || true

# The watchdog checks the services every five minutes. On Linux a systemd
# timer does that. Termux has no timers, so crond does it instead.
mkdir -p "$PREFIX/etc/cron.d" "$PREFIX/var/spool/cron"
CRON_TAB="$PREFIX/etc/cron.d/vidix"
cat > "$CRON_TAB" << EOF
# The VIDI X watchdog. It restarts the services that stopped answering.
*/5 * * * * $PREFIX/bin/bash $SCRIPT_DIR/scripts/watchdog.sh
EOF
chmod 600 "$CRON_TAB"
sv enable crond 2>/dev/null || true
rm -f "$SERVICE_DIR/crond/down"
sv up crond 2>/dev/null || true

# The site has to come back after the phone is restarted. Termux:Boot runs
# the scripts in this folder when the phone starts.
BOOT_DIR="$HOME/.termux/boot"
mkdir -p "$BOOT_DIR"
cat > "$BOOT_DIR/00-vidix" << EOF
#!$PREFIX/bin/sh
# Started by Termux:Boot when the phone comes back.
#
# The services are started in the background, because the boot script is not
# allowed to block.
termux-wake-lock >/dev/null 2>&1 || true
$PREFIX/bin/sv up nginx >/dev/null 2>&1 || true
$PREFIX/bin/sv up vidix-localshare >/dev/null 2>&1 || true
$PREFIX/bin/sv up vidix-deploy-hook >/dev/null 2>&1 || true
$PREFIX/bin/sv up cloudflared >/dev/null 2>&1 || true
$PREFIX/bin/sv up crond >/dev/null 2>&1 || true
EOF
chmod 700 "$BOOT_DIR/00-vidix"

# The wake lock keeps the CPU awake while the services run. Without it Android
# puts the phone to sleep and the services stop answering.
termux-wake-lock >/dev/null 2>&1 || true

# The search engines are told about the change.
node "$SCRIPT_DIR/scripts/seo/submit-indexnow.mjs" || true

echo "============================================================"
echo " DONE! The site is running on this phone:"
echo "   • http://localhost:$HTTP_PORT/vidix-emulator"
echo "   • http://localhost:$HTTP_PORT/localshare"
echo "   • http://localhost:$HTTP_PORT/textshare"
echo "   • http://localhost:$HTTP_PORT/htmlstudio"
echo "============================================================"
echo " To publish a later change:"
echo "   bash scripts/deploy.sh"
echo " To watch the services:"
echo "   sv status nginx vidix-localshare"
echo "============================================================"
echo " Two things still need your hands:"
echo "   1. Turn off the battery optimisation for Termux in the Android"
echo "      settings, or Android will stop the services when the phone is"
echo "      idle."
echo "   2. Put the Cloudflare Tunnel token in $TOKEN_FILE"
echo "      and point the tunnel at http://localhost:$HTTP_PORT."
echo "============================================================"
