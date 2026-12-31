#!/bin/sh
# Builds georings and publishes it to the `sites` container on tron.
#   sh deploy/tron.sh          demo data (fixtures) included
#   sh deploy/tron.sh --real   only sites/
# First run also mounts the folder into the container and installs the nginx block.
set -eu
cd "$(dirname "$0")/.."
if [ "${1:-}" = "--real" ]; then node scripts/build.mjs; else node scripts/build.mjs --demo; fi
ssh tron 'mkdir -p ~/projects/georings/site'
rsync -a --delete dist/ tron:projects/georings/site/
ssh tron 'chmod -R a+rX ~/projects/georings/site'
ssh tron 'sh -s' <<'REMOTE'
set -eu
if ! incus config device get sites georings source >/dev/null 2>&1; then
  incus config device add sites georings disk source="$HOME/projects/georings/site" path=/srv/georings readonly=true
fi
REMOTE
scp -q deploy/nginx-georings.conf tron:projects/georings/nginx-georings.conf
ssh tron 'incus file push ~/projects/georings/nginx-georings.conf sites/etc/nginx/conf.d/georings.conf --mode 0644 &&
  incus exec sites -- nginx -t &&
  incus exec sites -- systemctl reload nginx &&
  curl -s -o /dev/null -w "georings via tunnel port: %{http_code}\n" -H "Host: georings.preview" http://127.0.0.1:8060/'
