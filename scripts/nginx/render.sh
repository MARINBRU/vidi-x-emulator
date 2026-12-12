#!/usr/bin/env bash
# Write the server block of the web server, with the paths of this machine
# filled in.
#
# The template in scripts/nginx/server.conf holds placeholders, because the
# same site runs on a Raspberry Pi and on a phone with Termux, and the two
# differ in the port they answer on and in the web root the pages are
# published to.
#
# This is the one place that turns the template into a file, so the setup
# scripts and the deploy script can never write different configurations.
#
# Usage:
#   source scripts/nginx/render.sh
#   vidix_render_nginx_server 80 "$EXTRA_LISTEN" /var/www/html > server.conf
#
# Arguments:
#   1  The port the web server answers on.
#   2  The extra listen lines, or an empty string when there are none.
#   3  The web root the pages are published to.

# vidix_render_nginx_server writes the server block to the standard output.
vidix_render_nginx_server() {
  local port="$1"
  local extra="$2"
  local root="$3"
  local template
  template="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/server.conf"

  awk -v port="$port" -v extra="$extra" -v root="$root" '
    {
      line = $0
      gsub(/__LISTEN_PORT__/, port, line)
      gsub(/__EXTRA_LISTEN__/, extra, line)
      gsub(/__WEB_ROOT__/, root, line)
      print line
    }
  ' "$template"
}
