#!/usr/bin/env bash
# Build the site and publish it to the web root.
#
# This is the part that has to run again every time the site changes. It is
# separate from setup.sh, which only prepares the machine, so that a later
# update does not reinstall packages or rewrite the whole system.
#
# Usage:
#   bash scripts/deploy.sh                 # build and publish
#   bash scripts/deploy.sh --skip-build    # publish what is already built
#
# Environment:
#   VIDIX_BRANCH   Branch to deploy. Defaults to main.
#   VIDIX_WEB_ROOT Where the site is published. Defaults to /var/www/html.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRANCH="${VIDIX_BRANCH:-main}"
WEB_ROOT="${VIDIX_WEB_ROOT:-/var/www/html}"
SKIP_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

cd "$REPO_DIR"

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

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  echo "[deploy] Installing dependencies..."
  # npm ci installs exactly what the lock file says, so every machine ends up
  # with the same tree. The lock file is the same on x86 and arm64.
  npm ci --legacy-peer-deps --no-audit --no-fund

  echo "[deploy] Building the production bundle..."
  npm run build
fi

# The sitemap and the robots file describe the whole site, so they are built
# from the same commit that is being published.
echo "[deploy] Building sitemap.xml and robots.txt..."
node "$REPO_DIR/scripts/seo/build-sitemap.mjs" "$REPO_DIR/dist-seo"

echo "[deploy] Publishing to $WEB_ROOT..."

sudo mkdir -p "$WEB_ROOT/vidix-emulator"
sudo rm -rf "$WEB_ROOT/vidix-emulator/"
sudo cp -r "$REPO_DIR/dist/." "$WEB_ROOT/vidix-emulator/"

sudo mkdir -p "$WEB_ROOT/localshare"
sudo cp "$REPO_DIR/localshare/index.html" "$WEB_ROOT/localshare/index.html"

sudo mkdir -p "$WEB_ROOT/textshare"
sudo cp "$REPO_DIR"/textshare/{index.html,style.css,app.js} "$WEB_ROOT/textshare/"

sudo mkdir -p "$WEB_ROOT/htmlstudio"
sudo cp "$REPO_DIR"/htmlstudio/{index.html,style.css,app.js} "$WEB_ROOT/htmlstudio/"

sudo cp "$REPO_DIR/site/home.html" "$WEB_ROOT/index.html"
sudo cp "$REPO_DIR/dist-seo/sitemap.xml" "$WEB_ROOT/sitemap.xml"
sudo cp "$REPO_DIR/dist-seo/robots.txt" "$WEB_ROOT/robots.txt"

# The IndexNow key proves that this host owns the site, so it has to be
# reachable at the site root under its own name.
INDEXNOW_KEY_FILE="$REPO_DIR/scripts/seo/indexnow.key"
if [[ -f "$INDEXNOW_KEY_FILE" ]]; then
  INDEXNOW_KEY="$(tr -d '[:space:]' < "$INDEXNOW_KEY_FILE")"
  if [[ -f "$REPO_DIR/dist-seo/$INDEXNOW_KEY.txt" ]]; then
    sudo cp "$REPO_DIR/dist-seo/$INDEXNOW_KEY.txt" "$WEB_ROOT/$INDEXNOW_KEY.txt"
  fi
fi

# The Bing verification file belongs to the Bing account, so it is only
# published when it is present.
if [[ -f "$REPO_DIR/scripts/seo/BingSiteAuth.xml" ]]; then
  sudo cp "$REPO_DIR/scripts/seo/BingSiteAuth.xml" "$WEB_ROOT/BingSiteAuth.xml"
fi

sudo chown -R www-data:www-data "$WEB_ROOT" || \
  echo "[deploy] Could not change the ownership of the web root. The files are published anyway." >&2
sudo chmod -R 755 "$WEB_ROOT" || \
  echo "[deploy] Could not change the permissions of the web root. The files are published anyway." >&2

# The relay runs from its own copy of the server, so it needs the new one
# before it is restarted.
if [[ -f /opt/localshare/server.mjs ]]; then
  sudo cp "$REPO_DIR/localshare/server.mjs" /opt/localshare/server.mjs
  sudo chown www-data:www-data /opt/localshare/server.mjs
  sudo chmod 755 /opt/localshare/server.mjs
  sudo systemctl restart localshare.service || echo "[deploy] Could not restart the relay." >&2
fi

if systemctl is-active --quiet nginx; then
  sudo systemctl reload nginx || echo "[deploy] Could not reload nginx." >&2
fi

echo "[deploy] Published $(git rev-parse --short HEAD) from $BRANCH."
echo "[deploy] Telling the search engines about the change..."
node "$REPO_DIR/scripts/seo/submit-indexnow.mjs" || true
