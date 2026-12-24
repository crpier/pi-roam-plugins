#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
pi-roam plugin check ../plugin
b=$(mktemp -d); trap 'rm -rf "$b"' EXIT
cp -r ../plugin tests *.py "$b/"; cd "$b"
ln -s "${PI_ROAM_NODE_MODULES:?Point to the Pi Roam SDK node_modules directory}" .
export HEALTH_ZONE=Europe/Helsinki
sed -i "s|/run/raccoon-analysis.sock|$b/test.sock|" plugin/worker.ts dataset.py
tsc -p plugin --skipLibCheck --noEmit
python3 -m unittest discover -s tests
node --test tests/*.test.ts
