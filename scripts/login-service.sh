#!/usr/bin/env bash
# Installs the sign-in service on the machine.
#
# The service holds the accounts of the site. It is a small program that
# listens on the loopback interface only, and the web server passes the
# requests of the sign-in page to it. Nothing else can reach it.
#
# The program and the database live in two different places, because the
# program is replaced every time the site is published and the database
# must not be.
#
# Usage:
#   bash scripts/login-service.sh install
#   bash scripts/login-service.sh status
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_DIR/scripts/platform.sh"

PROGRAM_DIR="${VIDIX_LOGIN_DIR}"
DATA_DIR="${VIDIX_LOGIN_DATA}"
DB_FILE="$DATA_DIR/login.db"
# The port the service listens on. It is the same one as in the template
# of the web server, and if it is changed there it has to be changed here
# as well.
PORT=3082
SERVICE_NAME="vidix-login"

# publish_program puts the program of the service where it runs from.
publish_program() {
  mkdir -p "$PROGRAM_DIR"
  cp "$REPO_DIR/login/server.mjs" "$REPO_DIR/login/accounts.mjs" "$PROGRAM_DIR/"
  chmod 755 "$PROGRAM_DIR"/server.mjs "$PROGRAM_DIR"/accounts.mjs
}

# install_termux writes the runit service of the phone.
install_termux() {
  mkdir -p "$PROGRAM_DIR" "$DATA_DIR"
  publish_program
  chmod 700 "$DATA_DIR"

  mkdir -p "$VIDIX_SERVICE_DIR/$SERVICE_NAME"
  cat > "$VIDIX_SERVICE_DIR/$SERVICE_NAME/run" << EOF
#!$PREFIX/bin/sh
export LOGIN_HOST=127.0.0.1
export LOGIN_PORT=$PORT
export LOGIN_DB=$DB_FILE
exec $PREFIX/bin/node $PROGRAM_DIR/server.mjs
EOF
  chmod 700 "$VIDIX_SERVICE_DIR/$SERVICE_NAME/run"

  # The log of the service, when the tools for it are on the phone.
  if [[ -f "$PREFIX/share/termux-services/svlogger" ]]; then
    mkdir -p "$VIDIX_SERVICE_DIR/$SERVICE_NAME/log"
    cat > "$VIDIX_SERVICE_DIR/$SERVICE_NAME/log/run" << EOF
#!$PREFIX/bin/sh
export SVDIR="$VIDIX_SERVICE_DIR"
export LOGDIR="$VIDIX_LOG_DIR"
svlogger="$PREFIX/share/termux-services/svlogger"
exec "\${svlogger}" "\$@"
EOF
    chmod 700 "$VIDIX_SERVICE_DIR/$SERVICE_NAME/log/run"
  fi

  # The supervisor looks through the folder of the services every few
  # seconds, and only then is there something for "sv up" to talk to. A
  # service that was just written has to be waited for, or it looks as if
  # it had failed to start.
  local tries=20
  while (( tries > 0 )); do
    [[ -e "$VIDIX_SERVICE_DIR/$SERVICE_NAME/supervise/ok" ]] && break
    sleep 1
    (( tries-- ))
  done

  sv-enable "$SERVICE_NAME" >/dev/null 2>&1 || true
  sv up "$SERVICE_NAME" >/dev/null 2>&1 || true
}

# install_linux writes the systemd unit of the machine.
install_linux() {
  as_root mkdir -p "$PROGRAM_DIR" "$DATA_DIR"
  publish_program
  as_root chmod 755 "$PROGRAM_DIR"/server.mjs "$PROGRAM_DIR"/accounts.mjs

  # The unit runs as the web server user, so the database is its own and
  # nobody else can read it.
  as_root chown -R www-data:www-data "$PROGRAM_DIR"
  as_root chown www-data:www-data "$DATA_DIR"
  as_root chmod 700 "$DATA_DIR"

  if ! as_root tee "/etc/systemd/system/$SERVICE_NAME.service" > /dev/null << EOF
[Unit]
Description=Sign-in service of the site
After=network.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=$PROGRAM_DIR
Environment=LOGIN_HOST=127.0.0.1
Environment=LOGIN_PORT=$PORT
Environment=LOGIN_DB=$DB_FILE
ExecStart=$(command -v node) $PROGRAM_DIR/server.mjs
Restart=always
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
  then
    echo "The service file could not be written, so the service was not started." >&2
    return 0
  fi

  as_root systemctl daemon-reload
  as_root systemctl enable --now "$SERVICE_NAME.service"
  as_root systemctl restart "$SERVICE_NAME.service"
}

case "${1:-install}" in
  install)
    if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
      install_termux
    else
      install_linux
    fi
    echo "The sign-in service is installed. Its accounts are in $DB_FILE."
    ;;
  status)
    if [[ "$VIDIX_PLATFORM" == "termux" ]]; then
      sv status "$SERVICE_NAME" || true
    else
      systemctl status "$SERVICE_NAME.service" --no-pager || true
    fi
    ;;
  *)
    echo "Usage: bash scripts/login-service.sh [install|status]" >&2
    exit 2
    ;;
esac
