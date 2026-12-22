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
source "$SCRIPT_DIR/scripts/nginx/render.sh"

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
NGINX_DIR="$PREFIX/etc/nginx"

# Where the Cloudflare Tunnel token is kept. The tunnel service needs the
# path, so it is worked out here and not in the step that reads the token.
TOKEN_FILE="${VIDIX_CLOUDFLARE_TOKEN_FILE:-$HOME/.cloudflared/token}"

# The runit supervisor needs these two. The profile script sets them for
# every new shell, but this script also runs from places where that has not
# happened yet.
export SVDIR="$SERVICE_DIR"
export LOGDIR="$LOG_DIR"

echo "============================================================"
echo " marinbrusic.from.hr — Termux Setup on Android"
echo "   host    : $(uname -a)"
echo "   prefix  : $PREFIX"
echo "   port    : $HTTP_PORT"
echo "============================================================"

# 1. Install the packages.
#
# nginx, cloudflared, nodejs-lts, and npm are all official Termux packages,
# so they are built for Android and do not need a compiler or a root.
# termux-tools brings the wake lock, and termux-services the runit
# supervisor. cronie brings the cron daemon, which is what runs the
# watchdog on the phone.
echo "[1/7] Installing packages..."
pkg update -y
pkg install -y git curl ca-certificates nginx cloudflared nodejs-lts npm termux-services termux-tools cronie

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is still missing after the installation." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is still missing after the installation." >&2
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

# The build needs the lock file. Without it npm has nothing to install from,
# and the failure it reports is long and hard to read. This says plainly
# that the branch does not hold the code.
if [[ ! -f "$SCRIPT_DIR/package-lock.json" ]]; then
  echo "" >&2
  echo "There is no package-lock.json in '$DEPLOY_BRANCH'." >&2
  echo "That branch does not hold the site, so there is nothing to build." >&2
  echo "Fetch it and try again, or set VIDIX_BRANCH to the branch you want:" >&2
  echo "  git fetch origin && git checkout <branch>" >&2
  exit 1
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
cp "$SCRIPT_DIR"/htmlstudio/{index.html,style.css,app.js,suggestions.js} "$WEB_ROOT/htmlstudio/"

mkdir -p "$WEB_ROOT/chess"
cp "$SCRIPT_DIR"/chess/{index.html,style.css,app.js,chess-rules.js,lichess.js,themes.js} "$WEB_ROOT/chess/"

mkdir -p "$WEB_ROOT/login"
cp "$SCRIPT_DIR"/login/{index.html,style.css,app.js} "$WEB_ROOT/login/"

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
# The site configuration is the same one the Raspberry Pi uses. Only the
# listen port and the web root change, because Android does not let the app
# bind port 80 and because the files live inside the Termux prefix.
#
# The whole nginx configuration is written here, with absolute paths, instead
# of the one the package installs. The package's own file has a server block
# that would answer on the same port, and a package upgrade would put it
# back.
echo "[4/7] Configuring nginx..."
mkdir -p "$LOG_DIR/nginx" "$NGINX_DIR" "$PREFIX/tmp"
mkdir -p "$PREFIX/var/lib/nginx/client-body" "$PREFIX/var/lib/nginx/proxy"
mkdir -p "$PREFIX/var/lib/nginx/fastcgi" "$PREFIX/var/lib/nginx/uwsgi"
mkdir -p "$PREFIX/var/lib/nginx/scgi"

# The extra port is left empty here, because the phone already answers on
# 8080 and that is the port the tunnel is pointed at. The Pi needs the
# extra lines, because it answers on port 80 as well.
vidix_render_nginx_server "$HTTP_PORT" "" "$WEB_ROOT" > "$NGINX_DIR/vidix-server.conf"

cat > "$NGINX_DIR/vidix.conf" << EOF
# The VIDI X site on Android.
#
# This file is written by setup-termux.sh. Every path in it is absolute, so
# the configuration does not depend on the directory nginx was started from.

worker_processes  1;
error_log  $LOG_DIR/nginx/error.log  warn;
pid        $PREFIX/tmp/nginx.pid;

events {
    worker_connections  1024;
}

http {
    include       $NGINX_DIR/mime.types;
    default_type  application/octet-stream;

    access_log  $LOG_DIR/nginx/access.log;

    client_body_temp_path $PREFIX/var/lib/nginx/client-body;
    proxy_temp_path       $PREFIX/var/lib/nginx/proxy;
    fastcgi_temp_path     $PREFIX/var/lib/nginx/fastcgi;
    uwsgi_temp_path       $PREFIX/var/lib/nginx/uwsgi;
    scgi_temp_path        $PREFIX/var/lib/nginx/scgi;

    sendfile        on;
    keepalive_timeout  65;

    include $NGINX_DIR/vidix-server.conf;
}
EOF

# The configuration is checked before anything is started, so a mistake here
# is reported instead of leaving a silent server.
if ! nginx -t -c "$NGINX_DIR/vidix.conf" 2>&1 | sed 's/^/    /'; then
  echo "The nginx configuration is not valid, so nothing was started." >&2
  exit 1
fi

# 5. Install the runit services.
#
# Termux keeps the services in $PREFIX/var/service. A directory with a run
# script is a service, and the supervisor starts and watches it.
echo "[5/7] Installing the services..."
mkdir -p "$APP_DIR"
cp "$SCRIPT_DIR/localshare/server.mjs" "$APP_DIR/server.mjs"
cp "$SCRIPT_DIR/localshare/index.html" "$APP_DIR/index.html"
chmod 755 "$APP_DIR/server.mjs"

# The supervisor does not watch the service directory for changes. It looks
# through it now and then, every few seconds, and only when it has found a
# service does the "supervise" folder appear inside it. Until then there is
# nothing for "sv up" to talk to, and it says so:
#
#     warning: <service>: unable to open supervise/ok: file does not exist
#
# So a service that was just written has to be waited for before it is
# started. Otherwise a service that is new fails to start, while the ones
# that were there already start, and the difference looks random.
wait_for_supervisor() {
  local service="$1"
  local tries="${2:-${VIDIX_SUPERVISOR_TRIES:-30}}"
  while (( tries > 0 )); do
    [[ -e "$SERVICE_DIR/$service/supervise/ok" ]] && return 0
    sleep 1
    (( tries-- ))
  done
  return 1
}

# The supervisor is the runsvdir process that watches the service folder.
# It is started when a Termux session opens, and without it no service can
# start at all. The check looks through the process list, because the
# package that holds the usual tools for this is not one of the ones the
# setup installs.
supervisor_running() {
  local pid
  for pid in /proc/[0-9]*; do
    [[ -r "$pid/cmdline" ]] || continue
    if tr '\0' '\n' < "$pid/cmdline" 2>/dev/null | grep -qx "runsvdir"; then
      return 0
    fi
  done
  return 1
}

# Starts a service and says whether it started. The waiting is done here,
# so that every service in the setup is started the same way.
enable_service() {
  local service="$1"
  if ! wait_for_supervisor "$service"; then
    echo "The supervisor has not taken up $service yet, so it is left off." >&2
    return 1
  fi
  sv-enable "$service"
}

# The relay listens on the loopback interface only, so it is not reachable
# from the network without the tunnel.
mkdir -p "$SERVICE_DIR/vidix-localshare"
cat > "$SERVICE_DIR/vidix-localshare/run" << EOF
#!$PREFIX/bin/sh
export LOCALSHARE_HOST=127.0.0.1
export LOCALSHARE_PORT=3080
exec $PREFIX/bin/node $APP_DIR/server.mjs
EOF
chmod 700 "$SERVICE_DIR/vidix-localshare/run"

# The sign-in service holds the accounts of the site. It listens on the
# loopback interface of the phone and nowhere else.
bash "$SCRIPT_DIR/scripts/login-service.sh" install

# The chess service used to run on the phone as well. The page asks Lichess
# from the browser now, so the service is not needed. A phone that was set up
# before still has it, so it is taken off here.
if [[ -d "$SERVICE_DIR/vidix-chess" || -d "$PREFIX/var/lib/vidix/chess" ]]; then
  echo "[setup] Taking the chess service off the phone..."
  sv-disable vidix-chess >/dev/null 2>&1 || true
  sv down vidix-chess >/dev/null 2>&1 || true
  rm -rf "$SERVICE_DIR/vidix-chess"
  rm -rf "$PREFIX/var/lib/vidix/chess"
fi

# nginx runs as a service of its own, with the configuration written above.
mkdir -p "$SERVICE_DIR/vidix-nginx"
cat > "$SERVICE_DIR/vidix-nginx/run" << EOF
#!$PREFIX/bin/sh
exec $PREFIX/bin/nginx -c $NGINX_DIR/vidix.conf -g "daemon off;"
EOF
chmod 700 "$SERVICE_DIR/vidix-nginx/run"

# The deploy hook is the same program as on the Raspberry Pi. It only listens
# on the loopback interface and only accepts a request with the right
# signature.
if [[ -n "${VIDIX_DEPLOY_HOOK_SECRET:-}" ]]; then
  mkdir -p "$APP_DIR"
  # The file holds the secret on its own, so the service script can read it
  # without having to pick a field out of it.
  printf '%s' "$VIDIX_DEPLOY_HOOK_SECRET" > "$APP_DIR/deploy-hook.secret"
  chmod 600 "$APP_DIR/deploy-hook.secret"

  mkdir -p "$SERVICE_DIR/vidix-deploy-hook"
  cat > "$SERVICE_DIR/vidix-deploy-hook/run" << EOF
#!$PREFIX/bin/sh
export DEPLOY_HOOK_SECRET="\$(cat $APP_DIR/deploy-hook.secret)"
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

# The watchdog checks the services every five minutes. On Linux a systemd
# timer does that. Android has no timers, so the cron daemon does it here.
#
# The watchdog runs twice over, and both ways are kept. The cron job is the
# scheduler that is asked for, and the service below is the one that is
# watched by the supervisor, so the watchdog still runs if the crontab is
# ever lost. The script itself takes a lock, so the two never work at the
# same time.
mkdir -p "$SERVICE_DIR/vidix-watchdog"
cat > "$SERVICE_DIR/vidix-watchdog/run" << EOF
#!$PREFIX/bin/sh
# The watchdog. It checks the services and restarts the ones that stopped
# answering, then waits five minutes and does it again.
#
# The runit supervisor watches this script, so it comes back on its own if it
# ever stops.
while true; do
  $PREFIX/bin/bash $SCRIPT_DIR/scripts/watchdog.sh
  sleep 300
done
EOF
chmod 700 "$SERVICE_DIR/vidix-watchdog/run"

# The cron daemon runs the watchdog every five minutes.
#
# The cronie package ships the daemon and a runit service for it, so all
# that is needed is a crontab that says when to run the watchdog.
#
# The crontab is installed with the crontab command, because that is what
# puts the file where the daemon looks for it and gives it the right owner.
# On Android the owner is the number of the app's own user, so the path
# cannot be written out by hand.
#
# A job started by cron gets almost no environment, so what the script
# needs is written into the crontab: where Termux lives, the shell to use,
# and where the tools are.
#
# The block below is marked at both ends. The marks are what lets the setup
# take the old block out again, so running it twice does not leave two of
# them behind.
CRONTAB_FILE="$PREFIX/tmp/vidix-crontab"
mkdir -p "$PREFIX/tmp"
cat > "$CRONTAB_FILE" << EOF
# vidix-watchdog:start
# The watchdog of the VIDI X site.
#
# This file is written by setup-termux.sh. Every path in it is absolute,
# because a job started by cron does not know where it is.
SHELL=$PREFIX/bin/bash
PATH=$PREFIX/bin:$PREFIX/sbin:/system/bin
PREFIX=$PREFIX
HOME=$HOME
SVDIR=$SERVICE_DIR
LOGDIR=$LOG_DIR

*/5 * * * * $PREFIX/bin/bash $SCRIPT_DIR/scripts/watchdog.sh
# vidix-watchdog:end
EOF

# The crontab command replaces the whole file, so what is already there is
# read first and the block is added to it. The old block is taken out by
# its marks, and the jobs that belong to the user are kept.
if crontab -l > "$CRONTAB_FILE.old" 2>/dev/null; then
  awk '/^# vidix-watchdog:start$/ { skip = 1; next }
       /^# vidix-watchdog:end$/   { skip = 0; next }
       !skip' "$CRONTAB_FILE.old" > "$CRONTAB_FILE.new"
  cat "$CRONTAB_FILE" >> "$CRONTAB_FILE.new"
  crontab "$CRONTAB_FILE.new"
else
  crontab "$CRONTAB_FILE"
fi
rm -f "$CRONTAB_FILE" "$CRONTAB_FILE.old" "$CRONTAB_FILE.new"

if crontab -l 2>/dev/null | grep -q "scripts/watchdog.sh"; then
  echo "The watchdog runs every five minutes through cron."
else
  echo "The crontab could not be read back, so cron may not run the watchdog." >&2
  echo "The watchdog service still does, so the site is looked after either way." >&2
fi

# The Cloudflare Tunnel runs as a service of its own.
#
# The service is written here instead of being taken from the package,
# because the package does not always bring one. The cloudflared package
# of version 2026.6.1 installs the program and nothing else, so there was
# no service to start and no tunnel. Later versions of the package bring
# one, but the command in it is not written down anywhere the setup can
# check, and this way the tunnel is the same on every version.
#
# The update check is turned off. The program looks for a new version of
# itself and replaces the file it is running from, and the file it would
# put there is a Linux program for a normal Linux system, which cannot run
# on Android. Without this the tunnel would stop working after the first
# update check.
mkdir -p "$SERVICE_DIR/vidix-cloudflared"
cat > "$SERVICE_DIR/vidix-cloudflared/run" << EOF
#!$PREFIX/bin/sh
exec $PREFIX/bin/cloudflared --no-autoupdate tunnel run --token-file $TOKEN_FILE
EOF
chmod 700 "$SERVICE_DIR/vidix-cloudflared/run"

# Every service writes its output through svlogger, which is what the other
# Termux packages use. It keeps the files in $LOGDIR/sv/<service>, and the
# sizes stay bounded.
for service in vidix-localshare vidix-nginx vidix-deploy-hook vidix-watchdog vidix-cloudflared; do
  [[ -d "$SERVICE_DIR/$service" ]] || continue
  mkdir -p "$SERVICE_DIR/$service/log"
  cat > "$SERVICE_DIR/$service/log/run" << EOF
#!$PREFIX/bin/sh
export SVDIR="$SERVICE_DIR"
export LOGDIR="$LOG_DIR"
svlogger="$PREFIX/share/termux-services/svlogger"
exec "\${svlogger}" "\$@"
EOF
  chmod 700 "$SERVICE_DIR/$service/log/run"
done

# 6. The Cloudflare Tunnel.
#
# The tunnel is what puts the site on the internet. It is the only part that
# needs the Cloudflare account, so it stays off until the token is given.
echo "[6/7] Configuring the Cloudflare Tunnel..."
if [[ -n "${VIDIX_CLOUDFLARE_TOKEN:-}" ]]; then
  mkdir -p "$HOME/.cloudflared"
  printf '%s' "$VIDIX_CLOUDFLARE_TOKEN" > "$TOKEN_FILE"
  chmod 600 "$TOKEN_FILE"
fi

if [[ -f "$TOKEN_FILE" ]]; then
  # The token is checked before the tunnel is started, because a token that
  # was never filled in fails later and further away from the cause. The
  # real one is a long string that starts with "ey", because that is how
  # the dashboard writes it.
  if [[ ! -s "$TOKEN_FILE" ]]; then
    echo "The file $TOKEN_FILE is empty, so the tunnel stays off."
    echo "Put the token from the dashboard in it, then run: sv-enable vidix-cloudflared"
  elif [[ "$(head -c 2 "$TOKEN_FILE")" != "ey" ]]; then
    echo "The file $TOKEN_FILE does not hold a Cloudflare token." >&2
    echo "A token from the dashboard is a long string that starts with \"ey\"." >&2
    echo "Check that the whole token was pasted in, then run: sv-enable vidix-cloudflared" >&2
  elif ! command -v cloudflared >/dev/null 2>&1; then
    # The program itself is not there, so there is nothing to run.
    echo "The cloudflared program is not installed, so the tunnel stays off." >&2
    echo "Install it with: pkg install cloudflared" >&2
    echo "Then run: sv-enable vidix-cloudflared" >&2
  else
    # The service of the tunnel was written with the other services, because
    # the package does not always bring one.
    #
    # sv-enable is the Termux command. It removes the "down" file, which is
    # what tells the supervisor not to start a service, and then starts it.
    # The plain "sv enable" is a different command and does not do this.
    #
    # What it says is read back, so a tunnel that did not start is not
    # reported as one that did.
    if TUNNEL_OUTPUT="$(enable_service vidix-cloudflared 2>&1)"; then
      echo "The tunnel is running against $TOKEN_FILE."
      echo "Point the tunnel at http://localhost:$HTTP_PORT."
    else
      echo "The tunnel did not start, so it stays off." >&2
      [[ -n "$TUNNEL_OUTPUT" ]] && echo "$TUNNEL_OUTPUT" | sed 's/^/    /' >&2
      echo "Read the log with: cat $LOG_DIR/sv/vidix-cloudflared/current" >&2
    fi
  fi
else
  echo "No tunnel token found at $TOKEN_FILE, so the tunnel stays off."
  echo "Put the token there, then run: sv-enable cloudflared"
fi

# 7. Start everything and make it survive a reboot.
echo "[7/7] Starting the services..."

# The nginx service that the package installs would answer on the same port
# as the one set up above, so it is turned off.
sv-disable nginx 2>/dev/null || true

# The tunnel service of the cloudflared package is turned off for the same
# reason. Newer versions of the package bring one, and two connectors for
# the same tunnel would fight over the connections. The service written by
# this script does the job on every version.
sv-disable cloudflared 2>/dev/null || true

# Without the supervisor nothing can start, and waiting for it on every
# service would only make the setup slow. So it is checked first.
if supervisor_running; then
  for service in vidix-nginx vidix-localshare vidix-deploy-hook vidix-watchdog vidix-cloudflared; do
    [[ -d "$SERVICE_DIR/$service" ]] || continue
    enable_service "$service" 2>/dev/null || true
  done
else
  echo "The service supervisor is not running, so the services were not started." >&2
  echo "It is started when a Termux session opens. Open a new session and" >&2
  echo "run this again, and the services will come up." >&2
fi

# The cron daemon comes from the cronie package, and it ships a service of
# its own. It is started with the same command as the others, which removes
# the down file and lets the supervisor start it.
sv-enable crond 2>/dev/null || true

# The sv command looks for the services in the place the supervisor uses,
# and that place is given by SVDIR. The profile sets it, but the profile is
# only read when a shell starts. A shell that was opened before the
# packages were installed does not have it, and then the sv command looks
# in /var/service, which is not there on Android.
if [[ -z "${SVDIR:-}" ]]; then
  echo ""
  echo " This shell was opened before the packages were installed, so it does"
  echo " not know where the services are. Open a new Termux session, or run:"
  echo "   . $PREFIX/etc/profile.d/start-services.sh"
fi

# The site has to come back after the phone is restarted. Termux:Boot runs
# the scripts in this folder when the phone starts.
#
# The important part is the runit supervisor. It is the thing that starts the
# enabled services, so it has to be running before anything else.
BOOT_DIR="$HOME/.termux/boot"
mkdir -p "$BOOT_DIR"
cat > "$BOOT_DIR/00-vidix" << EOF
#!$PREFIX/bin/sh
# Started by Termux:Boot when the phone comes back.

# The wake lock keeps the CPU awake. Without it Android puts the phone to
# sleep and the services stop answering.
termux-wake-lock >/dev/null 2>&1 || true

# The runit supervisor starts every service that was enabled with
# sv-enable. This is what the Termux services wiki recommends for the boot
# script.
$PREFIX/bin/sh -c ". $PREFIX/etc/profile.d/start-services.sh" >/dev/null 2>&1 || true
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
echo "   sv status vidix-nginx vidix-localshare vidix-cloudflared crond"
echo " To read the log of a service:"
echo "   cat $LOG_DIR/sv/vidix-nginx/current"
echo " To see the cron jobs of the phone:"
echo "   crontab -l"
echo "============================================================"
echo " Two things still need your hands:"
echo "   1. Turn off the battery optimisation for Termux in the Android"
echo "      settings, or Android will stop the services when the phone is"
echo "      idle."
echo "   2. Point the tunnel at http://localhost:$HTTP_PORT in the"
echo "      Cloudflare dashboard, under the tunnel's Public Hostnames."
echo "============================================================"
