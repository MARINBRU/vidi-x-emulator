#!/usr/bin/env bash
# Checks that the running services answer, and restarts the ones that do not.
#
# A Raspberry Pi runs unattended, so nothing is watching the box except this.
# It looks at the relay and at the public site, and it restarts whatever is
# not answering.
#
# On a phone with Termux the same script runs from crond, because Android has
# no systemd timers. The service it restarts is the runit service, so the
# platform helper picks the right command.
#
# The checks are local where they can be. The public check goes out to the
# internet, so it only runs when the local ones passed.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/platform.sh"

LOG_FILE="${VIDIX_WATCHDOG_LOG:-$VIDIX_LOG_DIR/vidix-watchdog.log}"
RELAY_URL="${VIDIX_WATCHDOG_RELAY_URL:-http://127.0.0.1:3080/health}"
SITE_URL="${VIDIX_WATCHDOG_SITE_URL:-http://127.0.0.1:$VIDIX_HTTP_PORT/}"

log() {
  local line
  line="[$(date --iso-8601=seconds)] $*"
  echo "$line"
  # The log is trimmed so it cannot fill the disk over the months. The new
  # line goes first and the old ones follow, so nothing is lost. The old
  # lines are read with a check, because tail fails on a file that is not
  # there yet, and that failure would otherwise swallow the new line too.
  {
    echo "$line"
    if [[ -f "$LOG_FILE" ]]; then
      tail -n 199 "$LOG_FILE" 2>/dev/null || true
    fi
  } > "$LOG_FILE.new" 2>/dev/null && mv "$LOG_FILE.new" "$LOG_FILE" 2>/dev/null
  return 0
}

# The relay is what the sharing pages need. If it stopped answering, it is
# restarted.
if curl -fsS --max-time 10 "$RELAY_URL" >/dev/null 2>&1; then
  log "The relay is answering."
else
  log "The relay is not answering. Restarting it."
  vidix_restart_service localshare 2>/dev/null || log "Could not restart the relay."
fi

# The web server has to answer as well.
if curl -fsS --max-time 10 "$SITE_URL" >/dev/null 2>&1; then
  log "The site is answering."
else
  log "The site is not answering. Restarting nginx."
  vidix_reload_web 2>/dev/null || log "Could not restart nginx."
fi
