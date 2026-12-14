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
LOGIN_URL="${VIDIX_WATCHDOG_LOGIN_URL:-http://127.0.0.1:3082/login/api/health}"
SITE_URL="${VIDIX_WATCHDOG_SITE_URL:-http://127.0.0.1:$VIDIX_HTTP_PORT/}"

# Only one copy of the watchdog runs at a time.
#
# The phone starts the watchdog in two ways: the cron job and the service
# that loops and waits. They can fire in the same second, and two copies
# restarting the same service at once is not good. A directory is used as
# the lock, because creating a directory is the one thing that cannot
# happen twice at the same time.
#
# The lock sits in the temporary directory of the platform, because that is
# the one place that is always writable: the Termux prefix on Android, and
# /tmp on a Raspberry Pi.
#
# A lock left behind by a copy that was killed is cleared once it is old
# enough, so the watchdog never stays silent for good.
if [[ -z "${VIDIX_WATCHDOG_LOCK:-}" ]]; then
  if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
    VIDIX_WATCHDOG_LOCK="$PREFIX/tmp/vidix-watchdog.lock"
  else
    VIDIX_WATCHDOG_LOCK="${TMPDIR:-/tmp}/vidix-watchdog.lock"
  fi
fi
LOCK_DIR="$VIDIX_WATCHDOG_LOCK"
LOCK_STALE_SECONDS="${VIDIX_WATCHDOG_LOCK_STALE_SECONDS:-3600}"

# take_lock gives back 0 when the lock was taken, 1 when another copy is
# running, and 2 when no lock could be made at all.
take_lock() {
  local mtime age
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    return 0
  fi
  if [[ ! -d "$LOCK_DIR" ]]; then
    # The directory could not be made, so nobody else is holding a lock
    # either. The checks go on without one, because a watchdog that never
    # runs is worse than two that run at the same time.
    return 2
  fi
  # Another copy is running, or a dead one left the lock behind.
  mtime="$(stat -c %Y "$LOCK_DIR" 2>/dev/null || true)"
  if [[ -z "$mtime" ]]; then
    # The age is unknown, so the lock is left alone.
    return 1
  fi
  age=$(( $(date +%s) - mtime ))
  if [[ "$age" -gt "$LOCK_STALE_SECONDS" ]]; then
    rmdir "$LOCK_DIR" 2>/dev/null || true
    mkdir "$LOCK_DIR" 2>/dev/null && return 0
    return 2
  fi
  return 1
}

take_lock
case "$?" in
  0)
    trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT
    ;;
  1)
    echo "Another watchdog run is already going. Nothing to do."
    exit 0
    ;;
  2)
    echo "The lock could not be made, so the checks go on without it."
    ;;
esac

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

# The sign-in service holds the accounts. If it stopped answering, the
# sign-in page cannot ask it anything, so it is restarted. A machine that
# does not have the service is not broken, so nothing is said about it.
if vidix_service_installed login; then
  if curl -fsS --max-time 10 "$LOGIN_URL" >/dev/null 2>&1; then
    log "The sign-in service is answering."
  else
    log "The sign-in service is not answering. Restarting it."
    vidix_restart_service login 2>/dev/null || log "Could not restart the sign-in service."
  fi
fi

# The web server has to answer as well.
if curl -fsS --max-time 10 "$SITE_URL" >/dev/null 2>&1; then
  log "The site is answering."
else
  log "The site is not answering. Restarting nginx."
  vidix_reload_web 2>/dev/null || log "Could not restart nginx."
fi
