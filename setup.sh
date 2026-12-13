#!/usr/bin/env bash
set -euo pipefail

echo "============================================================"
echo " marinbrusic.from.hr — Automated Ubuntu Server Setup"
echo "   • /vidix-emulator  (VIDI X Hardware Emulator)"
echo "   • /localshare      (Local Network File & Text Sharing)"
echo "   • /textshare       (Local Network Text Sharing)"
echo "   • /htmlstudio      (Live HTML Editor)"
echo "============================================================"

# Package metadata is time-sensitive; unattended upgrades can also hold apt locks.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/scripts/apt-lock.sh"
source "$SCRIPT_DIR/scripts/system-clock.sh"
source "$SCRIPT_DIR/scripts/nginx/render.sh"

# The chess service runs from a directory of its own. The same path is used
# by the deploy script, so the two never drift apart.
CHESS_DIR="${VIDIX_CHESS_DIR:-/opt/chess}"

# The branch that gets published. It is a variable so the same script works on
# a server that follows main and on one that follows a fork.
DEPLOY_BRANCH="${VIDIX_BRANCH:-main}"

# 1. Install system packages (git, curl, nginx, ufw)
echo "[1/8] Installing system packages (git, curl, nginx, ufw)..."
vidix_sync_system_clock
echo "Waiting for automatic updates if the package manager is busy (up to 15 minutes)."
apt_get_with_lock_wait update -y
apt_get_with_lock_wait upgrade -y
apt_get_with_lock_wait install -y git curl ca-certificates nginx ufw

# 2. Install Node.js 22 LTS if not already installed
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt 20 ]]; then
  echo "[2/8] Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  apt_get_with_lock_wait install -y nodejs
else
  echo "[2/8] Node.js $(node -v) already installed."
fi

# 3. Install Cloudflare Tunnel (cloudflared) if not already installed
if ! command -v cloudflared >/dev/null 2>&1; then
  echo "[3/8] Installing Cloudflare Tunnel (cloudflared)..."
  # The download has to match the processor. A Raspberry Pi is arm64, an x86
  # server is amd64, and the wrong one fails to run.
  case "$(uname -m)" in
    aarch64|arm64) CLOUDFLARED_ARCH="arm64" ;;
    armv7l) CLOUDFLARED_ARCH="arm" ;;
    *) CLOUDFLARED_ARCH="amd64" ;;
  esac
  curl -fsSL --output /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$CLOUDFLARED_ARCH.deb"
  apt_get_with_lock_wait install -y /tmp/cloudflared.deb
  rm -f /tmp/cloudflared.deb
else
  echo "[3/8] cloudflared already installed."
fi

# 4. Fetch latest code and build VIDI X Emulator
cd "$SCRIPT_DIR"

echo "[4/8] Fetching latest code and building production bundle..."
# The fetch comes first, because on a fresh clone the branch is not known yet
# and checking for it before the fetch would wrongly report it missing.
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

npm install --legacy-peer-deps
npm run build

# Build sitemap.xml and robots.txt. They go to the site root, not into the
# emulator folder, because they describe the whole site.
node "$SCRIPT_DIR/scripts/seo/build-sitemap.mjs" "$SCRIPT_DIR/dist-seo"

# 5. Deploy VIDI X Emulator to /var/www/html/vidix-emulator
echo "[5/8] Deploying /vidix-emulator, /localshare, /textshare, and /htmlstudio static files..."
sudo mkdir -p /var/www/html/vidix-emulator
sudo rm -rf /var/www/html/vidix-emulator/*
sudo cp -r "$SCRIPT_DIR/dist/"* /var/www/html/vidix-emulator/

# Deploy LocalShare static frontend to /var/www/html/localshare
sudo mkdir -p /var/www/html/localshare
sudo cp "$SCRIPT_DIR/localshare/index.html" /var/www/html/localshare/index.html

# Deploy TextShare; it uses the same signaling service as LocalShare.
sudo mkdir -p /var/www/html/textshare
sudo cp "$SCRIPT_DIR"/textshare/{index.html,style.css,app.js} /var/www/html/textshare/

# Deploy HTML Studio; it is a static page with no server side.
sudo mkdir -p /var/www/html/htmlstudio
sudo cp "$SCRIPT_DIR"/htmlstudio/{index.html,style.css,app.js} /var/www/html/htmlstudio/

# Deploy the chess page. The page itself is static, and the moves are
# handled by the puzzle service that is installed below.
sudo mkdir -p /var/www/html/chess
sudo cp "$SCRIPT_DIR"/chess/{index.html,style.css,app.js,chess-rules.js} /var/www/html/chess/

# Publish the sitemap and robots.txt at the site root so every search engine
# can find the pages, and publish the IndexNow key file that proves ownership.
sudo cp "$SCRIPT_DIR/dist-seo/sitemap.xml" /var/www/html/sitemap.xml
sudo cp "$SCRIPT_DIR/dist-seo/robots.txt" /var/www/html/robots.txt

# The IndexNow key file proves ownership of the host, so it has to be
# reachable at the site root under its own name.
INDEXNOW_KEY_FILE="$SCRIPT_DIR/scripts/seo/indexnow.key"
if [[ -f "$INDEXNOW_KEY_FILE" ]]; then
  INDEXNOW_KEY="$(tr -d '[:space:]' < "$INDEXNOW_KEY_FILE")"
  if [[ -f "$SCRIPT_DIR/dist-seo/$INDEXNOW_KEY.txt" ]]; then
    sudo cp "$SCRIPT_DIR/dist-seo/$INDEXNOW_KEY.txt" "/var/www/html/$INDEXNOW_KEY.txt"
  fi
fi

# Publish the Bing site verification file when one is present. It is not in the
# repository because it belongs to the Bing account.
if [[ -f "$SCRIPT_DIR/scripts/seo/BingSiteAuth.xml" ]]; then
  sudo cp "$SCRIPT_DIR/scripts/seo/BingSiteAuth.xml" /var/www/html/BingSiteAuth.xml
  echo "Published BingSiteAuth.xml for Bing Webmaster Tools verification."
fi

# Update root homepage /var/www/html/index.html
# The home page lives in the repository, so a later update can replace it
# without touching this script.
sudo cp "$SCRIPT_DIR/site/home.html" /var/www/html/index.html

sudo chown -R www-data:www-data /var/www/html
sudo chmod -R 755 /var/www/html

# 6. Install and start the sandboxed LocalShare WebSocket signaling service on 127.0.0.1:3080
echo "[6/8] Configuring LocalShare signaling service (127.0.0.1:3080)..."
sudo mkdir -p /opt/localshare
sudo cp "$SCRIPT_DIR/localshare/server.mjs" /opt/localshare/server.mjs
sudo cp "$SCRIPT_DIR/localshare/index.html" /opt/localshare/index.html
sudo chown -R www-data:www-data /opt/localshare
sudo chmod 755 /opt/localshare/server.mjs

# The chess service runs as the web server user, and that user cannot reach
# the programs of one user. The node of the system is used when there is
# one, so the service does not depend on the account that published the
# site. A node that was installed in a home folder is a last resort.
NODE_BIN="/usr/bin/node"
if [[ ! -x "$NODE_BIN" ]]; then
  NODE_BIN="$(command -v node)"
fi
# The home folder is hidden from the service, so a program that lives there
# cannot be run. When node was installed there, the home folder has to stay
# open.
PROTECT_HOME="ProtectHome=true"
case "$NODE_BIN" in
  /home/*) PROTECT_HOME="ProtectHome=false" ;;
esac
sudo tee /etc/systemd/system/localshare.service > /dev/null << EOF
[Unit]
Description=LocalShare Zero-Storage LAN Signaling Server
After=network.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/opt/localshare
Environment=LOCALSHARE_HOST=127.0.0.1
Environment=LOCALSHARE_PORT=3080
ExecStart=${NODE_BIN} /opt/localshare/server.mjs
Restart=always
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
${PROTECT_HOME}

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now localshare.service
sudo systemctl restart localshare.service

# 6b. Install and start the chess puzzle service on 127.0.0.1:3081.
#
# The service fetches the puzzles from the public database of Lichess and
# keeps the solution on the server, so that the page can tell the visitor
# at once whether a move is the wanted one.
echo "[6/8] Configuring the chess puzzle service (127.0.0.1:3081)..."
sudo mkdir -p "$CHESS_DIR"
sudo cp "$SCRIPT_DIR/chess/server.mjs" "$CHESS_DIR/server.mjs"
sudo cp "$SCRIPT_DIR/chess/chess-rules.js" "$CHESS_DIR/chess-rules.js"
sudo chown -R www-data:www-data "$CHESS_DIR"
sudo chmod 755 "$CHESS_DIR/server.mjs"
sudo chmod 644 "$CHESS_DIR/chess-rules.js"

sudo tee /etc/systemd/system/chess.service > /dev/null << EOF
[Unit]
Description=Chess Puzzle Service
After=network.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=${CHESS_DIR}
Environment=CHESS_HOST=127.0.0.1
Environment=CHESS_PORT=3081
ExecStart=${NODE_BIN} ${CHESS_DIR}/server.mjs
Restart=always
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
${PROTECT_HOME}

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now chess.service
sudo systemctl restart chess.service

# 7. Configure Nginx for the home page, emulator, LocalShare, and TextShare.
#
# The configuration file is shared with the phone setup, so the two machines
# can never drift apart. Only the port and the web root are filled in, and on
# a Raspberry Pi those are the usual ones.
#
# The Pi also answers on port 8080. The tunnel sends everything to one
# address, and the address is written down once for the whole tunnel, not
# once for each machine. The phone cannot use port 80, because an app on
# Android is not allowed to take a port below 1024, so the address of the
# tunnel has to be http://localhost:8080. For that to work on the Pi as
# well, the Pi has to answer on 8080 too.
echo "[7/8] Configuring Nginx..."
EXTRA_LISTEN=$'    listen 8080;\n    listen [::]:8080;'
vidix_render_nginx_server 80 "$EXTRA_LISTEN" /var/www/html | \
  sudo tee /etc/nginx/sites-available/default > /dev/null

sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl restart nginx

# 7b. Notify the IndexNow participants (Bing, Yandex, Naver, Seznam, Yep) that
#     the pages changed. Google does not take part in the protocol and reads
#     the sitemap instead, so both channels are needed.
echo "[7b/8] Submitting the sitemap to the IndexNow participants..."
node "$SCRIPT_DIR/scripts/seo/submit-indexnow.mjs" || true

# 7c. Set up the remote update hook, so a push can publish the site without
#      anybody logging in. It is only started when a secret was given, because
#      a hook without one would accept anything that reaches the port.
echo "[7c/8] Configuring the remote deploy hook..."
sudo mkdir -p /etc/vidix
if [[ -n "${VIDIX_DEPLOY_HOOK_SECRET:-}" ]]; then
  printf 'DEPLOY_HOOK_SECRET=%s\n' "$VIDIX_DEPLOY_HOOK_SECRET" | sudo tee /etc/vidix/deploy-hook.env > /dev/null
  sudo chmod 600 /etc/vidix/deploy-hook.env
  # The unit is written out with the real paths, so the repository can live
  # anywhere on the machine.
  sudo tee /etc/systemd/system/vidix-deploy-hook.service > /dev/null << EOF
[Unit]
Description=VIDI X site deploy hook
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=$SCRIPT_DIR
Environment=DEPLOY_HOOK_PORT=3090
Environment=DEPLOY_HOOK_BRANCH=$DEPLOY_BRANCH
Environment=DEPLOY_HOOK_REPO=$SCRIPT_DIR
Environment=DEPLOY_HOOK_LOG=$SCRIPT_DIR/deploy.log
# The secret is read from a file that only root can read, so it never shows
# up in the process list.
EnvironmentFile=-/etc/vidix/deploy-hook.env
ExecStart=$(command -v node) $SCRIPT_DIR/scripts/deploy-webhook.mjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  sudo systemctl enable --now vidix-deploy-hook.service
  sudo systemctl restart vidix-deploy-hook.service
  echo "The deploy hook is running on 127.0.0.1:3090."
else
  echo "No VIDIX_DEPLOY_HOOK_SECRET given, so the deploy hook stays off."
  echo "Set it and run this script again to turn the hook on."
fi

# 7d. The watchdog checks the services every few minutes and restarts the ones
#      that stopped answering. An unattended machine needs something to
#      notice a crash.
echo "[7d/8] Configuring the watchdog..."
sudo tee /etc/systemd/system/vidix-watchdog.service > /dev/null << EOF
[Unit]
Description=VIDI X site watchdog
After=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash $SCRIPT_DIR/scripts/watchdog.sh
EOF

sudo tee /etc/systemd/system/vidix-watchdog.timer > /dev/null << EOF
[Unit]
Description=Check the VIDI X site every five minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now vidix-watchdog.timer

# The journal and the nginx log would otherwise grow until the disk is full.
# On a small card that is what actually brings the machine down.
echo "     Limiting the log size..."
sudo mkdir -p /etc/systemd/journald.conf.d
sudo tee /etc/systemd/journald.conf.d/vidix-size-limit.conf > /dev/null << EOF
[Journal]
SystemMaxUse=200M
EOF
sudo systemctl restart systemd-journald || true

# The nginx log has to be rotated, or it fills the disk over the months. The
# default rule already rotates it, so it is only added when it is missing.
if [[ -f /etc/logrotate.d/nginx ]] && ! grep -q 'rotate' /etc/logrotate.d/nginx; then
  sudo tee /etc/logrotate.d/vidix-nginx > /dev/null << EOF
/var/log/nginx/*.log {
    daily
    rotate 7
    missingok
    notifempty
    compress
    delaycompress
    sharedscripts
    postrotate
        [ -f /var/run/nginx.pid ] && kill -USR1 \`cat /var/run/nginx.pid\` || true
    endscript
}
EOF
fi

# 8. Ensure UFW firewall remains locked down
echo "[8/8] Verifying UFW firewall..."
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw --force enable

echo "============================================================"
echo " DONE! Apps are deployed:"
echo "   • https://marinbrusic.from.hr/vidix-emulator"
echo "   • https://marinbrusic.from.hr/localshare"
echo "   • https://marinbrusic.from.hr/textshare"
echo "   • https://marinbrusic.from.hr/htmlstudio"
echo "============================================================"
echo " To publish a later change:"
echo "   bash scripts/deploy.sh"
echo "============================================================"
