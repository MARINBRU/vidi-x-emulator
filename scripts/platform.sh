#!/usr/bin/env bash
# Shared helpers that tell a normal Linux server apart from Termux on
# Android.
#
# The site has to run on two very different machines:
#
#   * a Raspberry Pi with Raspberry Pi OS, where systemd owns the services and
#     root is reached with sudo;
#   * an Android phone with Termux, where runit owns the services, there is no
#     systemd, and the Termux user already owns every file it needs.
#
# Both machines get the same nginx configuration, the same relay, and the same
# deploy script. This file is the only place that knows which one it is on.
#
# Usage:  source "$(dirname "$0")/platform.sh"

# Termux always defines PREFIX, and its prefix lives inside the app's own
# private directory. Nothing else looks like that, so the check is safe.
if [[ -n "${PREFIX:-}" && -d "${PREFIX:-}" && "${PREFIX:-}" == */com.termux/files/usr* ]]; then
  VIDIX_PLATFORM="termux"
else
  VIDIX_PLATFORM="linux"
fi

# The web root, the log directory, and the place where the relay lives follow
# the platform. They can still be overridden from the outside, which is what
# the tests do.
if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
  : "${VIDIX_WEB_ROOT:=$PREFIX/var/www/html}"
  : "${VIDIX_LOG_DIR:=$PREFIX/var/log}"
  : "${VIDIX_APP_DIR:=$PREFIX/var/lib/vidix}"
else
  : "${VIDIX_WEB_ROOT:=/var/www/html}"
  : "${VIDIX_LOG_DIR:=/var/log}"
  : "${VIDIX_APP_DIR:=/opt/localshare}"
fi
export VIDIX_PLATFORM VIDIX_WEB_ROOT VIDIX_LOG_DIR VIDIX_APP_DIR

# The configuration of the web server. On Linux it is the file that the
# package of nginx reads, and on the phone it is the file that the main
# configuration of nginx includes.
if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
  : "${VIDIX_NGINX_SITE_CONF:=$PREFIX/etc/nginx/vidix-server.conf}"
else
  : "${VIDIX_NGINX_SITE_CONF:=/etc/nginx/sites-available/default}"
fi
export VIDIX_NGINX_SITE_CONF

# The chess service runs from a directory of its own, the same way the relay
# runs from one. The files of the page and the files of the service are kept
# apart, because the page is published to the web root and the service runs
# from the copy that belongs to it.
if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
  : "${VIDIX_CHESS_DIR:=$PREFIX/var/lib/vidix/chess}"
else
  : "${VIDIX_CHESS_DIR:=/opt/chess}"
fi
export VIDIX_CHESS_DIR

# The unit of the chess service. The name of the unit is chess.service, and
# the file it is written to is the one systemd reads.
if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
  VIDIX_CHESS_UNIT=""
else
  : "${VIDIX_CHESS_UNIT:=/etc/systemd/system/chess.service}"
fi
export VIDIX_CHESS_UNIT

# The runit supervisor needs these two, and the sv command refuses to work
# without them. The profile script sets them for every new Termux shell, but
# a script can also be run from somewhere that never sourced it.
if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
  : "${SVDIR:=$PREFIX/var/service}"
  : "${LOGDIR:=$PREFIX/var/log}"
  export SVDIR LOGDIR
  # The folder where runit keeps the services of the phone.
  : "${VIDIX_SERVICE_DIR:=$SVDIR}"
else
  VIDIX_SERVICE_DIR=""
fi
export VIDIX_SERVICE_DIR

# The port the web server listens on.
#
# On Linux nginx owns port 80, because it runs as root.
# On Android an app cannot bind a port below 1024 without root, so nginx
# listens on 8080 there.
#
# The Cloudflare Tunnel does not have a port per machine. It has one
# address for the whole tunnel, and every connector of that tunnel uses it.
# So when two machines are in the same tunnel, both of them have to answer
# on the port of that address. The Pi answers on 80 and on 8080 for that
# reason, and the tunnel points at 8080.
if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
  : "${VIDIX_HTTP_PORT:=8080}"
else
  : "${VIDIX_HTTP_PORT:=80}"
fi
export VIDIX_HTTP_PORT

# as_root runs a command with the rights it needs.
#
# On Linux the web root and the system directories belong to root, so sudo is
# used. On Termux everything lives inside the app's own directory, which the
# Termux user owns, so there is nothing to elevate and sudo is not even
# installed.
as_root() {
  if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
    "$@"
  else
    sudo "$@"
  fi
}

# vidix_service_name gives the name a service really has on this platform.
#
# The relay is called localshare.service on Linux and vidix-localshare in
# Termux, and the web server is nginx on Linux and vidix-nginx in Termux.
# The callers use the short name, and the mapping happens here.
vidix_service_name() {
  local name="$1"
  if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
    case "$name" in
      localshare) echo "vidix-localshare" ;;
      chess) echo "vidix-chess" ;;
      deploy-hook) echo "vidix-deploy-hook" ;;
      nginx) echo "vidix-nginx" ;;
      *) echo "$name" ;;
    esac
  else
    echo "$name"
  fi
}

# vidix_restart_service restarts a service by its name.
#
# The Linux units are called localshare.service, while the runit services in
# Termux are called vidix-localshare. The name is mapped here so the callers
# do not have to care.
vidix_restart_service() {
  local name
  name="$(vidix_service_name "$1")"
  if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
    sv restart "$name"
  else
    as_root systemctl restart "${name}.service"
  fi
}

# vidix_reload_web reloads nginx with its new configuration.
#
# On Linux nginx is a systemd unit. On Termux it is a runit service, and
# nginx reloads itself when it gets the hang up signal, which is what runit
# sends for a reload.
#
# A web server that is not running is not reloaded. There is nothing to
# reload, and the error message would only be noise.
vidix_reload_web() {
  if ! vidix_service_running nginx; then
    return 0
  fi
  local name
  name="$(vidix_service_name nginx)"
  if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
    sv reload "$name" 2>/dev/null || sv restart "$name"
  else
    as_root systemctl reload nginx
  fi
}

# vidix_service_running tells whether a service is up. It returns 0 when the
# service answers, and 1 when it does not.
vidix_service_running() {
  local name
  name="$(vidix_service_name "$1")"
  if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
    sv status "$name" >/dev/null 2>&1
  else
    systemctl is-active --quiet "${name}.service"
  fi
}
