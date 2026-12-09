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

NODE_BIN="$(command -v node)"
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
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now localshare.service
sudo systemctl restart localshare.service

# 7. Configure Nginx for the home page, emulator, LocalShare, and TextShare.
echo "[7/8] Configuring Nginx..."
sudo tee /etc/nginx/sites-available/default > /dev/null << 'EOF'
server {
    listen 80 default_server;
    listen [::]:80 default_server;

    server_name marinbrusic.from.hr www.marinbrusic.from.hr _;
    root /var/www/html;
    index index.html;

    client_header_buffer_size 64k;
    large_client_header_buffers 8 64k;

    gzip on;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;

    # 1. VIDI X Emulator (/vidix-emulator)
    location = /vidix-emulator {
        return 301 /vidix-emulator/;
    }

    location /vidix-emulator/ {
        try_files $uri $uri/ /vidix-emulator/index.html;
    }

    # 2. LocalShare (/localshare) + WebSocket signaling (/localshare/ws)
    location = /localshare {
        return 301 /localshare/;
    }

    location = /localshare/ws {
        proxy_pass http://127.0.0.1:3080/localshare/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";
        proxy_set_header Host $host;
        proxy_set_header CF-Connecting-IP $http_cf_connecting_ip;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location /localshare/ {
        try_files $uri $uri/ /localshare/index.html;
    }

    # 3. TextShare (/textshare) uses the same LocalShare relay and rooms.
    location = /textshare {
        return 301 /textshare/;
    }

    location = /textshare/ws {
        proxy_pass http://127.0.0.1:3080/textshare/ws;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";
        proxy_set_header Host $host;
        proxy_set_header CF-Connecting-IP $http_cf_connecting_ip;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    location /textshare/ {
        add_header Cache-Control "no-cache";
        try_files $uri $uri/ /textshare/index.html;
    }

    # 4. HTML Studio (/htmlstudio) is a static page with no websocket.
    location = /htmlstudio {
        return 301 /htmlstudio/;
    }

    location /htmlstudio/ {
        add_header Cache-Control "no-cache";
        try_files $uri $uri/ /htmlstudio/index.html;
    }

    # 5. Root Home Page (/)
    location / {
        try_files $uri $uri/ =404;
    }

    # 6. The files that the search engines fetch from the site root. The
    #    content types are set explicitly, so they do not depend on whether
    #    mime.types is included in the main nginx configuration.
    location = /sitemap.xml {
        types { }
        default_type application/xml;
        try_files $uri =404;
    }

    location = /robots.txt {
        types { }
        default_type text/plain;
        try_files $uri =404;
    }

    location = /BingSiteAuth.xml {
        types { }
        default_type application/xml;
        try_files $uri =404;
    }

    # The IndexNow key file. Its name changes with the key, so the location
    # matches any key shaped .txt file at the root.
    location ~ ^/[A-Za-z0-9-]{8,128}\.txt$ {
        types { }
        default_type text/plain;
        try_files $uri =404;
    }
}
EOF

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
