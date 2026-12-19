#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
dest="${1:?Provide a new absolute staging directory}"
case "$dest" in /*) ;; *) exit 2 ;; esac
test ! -e "$dest"
python3 -B -m unittest -q
mkdir -m 700 "$dest"
for file in publish.py prepare.py scan.py studio.py health.py n8n.json; do
    install -m 600 "$file" "$dest/$file"
done
cd "$dest"
python3 -B -c 'import publish, prepare, scan, studio, health'
printf '%s\n' 'Staged code only. No jobs enabled. WordPress target remains production.'
