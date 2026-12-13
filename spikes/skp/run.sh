#!/usr/bin/env bash
# Issue #29 spike: read the modern-house fixture with OpenSKP (TypeScript and
# Python packages) and skppy, write a textured .glb from each, render it in
# Blender from the saved scene's camera and overlay that on the thumbnail stored
# in the .skp. Free: no paid calls. The only network use is installing the exact
# versions, on the first run and whenever requirements.txt or
# node/package-lock.json changes (wheels checked against their hashes, npm
# packages against the lockfile's integrity, install scripts off). Python 3.13
# must already be installed; uv is told not to download one.
#
#   spikes/skp/run.sh            (from anywhere; needs uv, npm, Python 3.13 and Blender 5.3)
#
#   FIT=1 spikes/skp/run.sh     also fits the thumbnail's field of view (about a minute more)
#   DOCS=1 spikes/skp/run.sh    also copies the two overlays shown in docs/skp-reader.md
#                               into docs/skp-reader/ (same file names)
#
# Everything else it makes goes to spikes/skp/.venv, spikes/skp/node/node_modules
# and spikes/skp/work/ (none of them in git).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
BLENDER="${BLENDER_BIN:-/Applications/Blender.app/Contents/MacOS/Blender}"
FIXTURE="$ROOT/evals/fixtures/modern-house/modern-house-furnished.skp"
cd "$HERE"

# 1. Isolated environments: exact versions, every wheel checked against its hash, no source
# builds. Each is rebuilt when its pin file no longer matches the stamp written at install.
stamp() { shasum -a 256 "$1" | cut -d' ' -f1; }
if [ ! -x .venv/bin/python ] || [ "$(cat .venv/.requirements.sha256 2>/dev/null)" != "$(stamp requirements.txt)" ]; then
  rm -rf .venv
  uv venv -q --no-python-downloads --python 3.13 .venv
  uv pip install -q --python .venv/bin/python --no-deps --require-hashes --only-binary :all: -r requirements.txt
  stamp requirements.txt > .venv/.requirements.sha256
  echo "installed Python environment from requirements.txt"
fi
if [ ! -d node/node_modules ] || [ "$(cat node/node_modules/.lock.sha256 2>/dev/null)" != "$(stamp node/package-lock.json)" ]; then
  (cd node && npm ci --ignore-scripts --no-audit --no-fund --silent)
  stamp node/package-lock.json > node/node_modules/.lock.sha256
  echo "installed npm packages from node/package-lock.json"
fi
PY=(.venv/bin/python -I)

# 2. The fixture is from an unknown author: parse a copy in its own folder.
mkdir -p work/fixture work/container work/out/overlay
cp "$FIXTURE" work/fixture/
SKP=work/fixture/modern-house-furnished.skp
"${PY[@]}" -c "import sys, zipfile; open(sys.argv[2], 'wb').write(zipfile.ZipFile(sys.argv[1]).read('meta/model_thumbnail.png'))" \
  "$SKP" work/container/model_thumbnail.png

# 3. Readers.
"${PY[@]}" probe_openskp.py "$SKP" work/out/openskp
"${PY[@]}" probe_skppy.py "$SKP" work/out/skppy
node probe_openskp_ts.mjs "$SKP" work/out/openskp-ts

# 4. Blender: import each .glb, render Scene 1's camera, overlay on the thumbnail.
for reader in openskp-ts openskp skppy; do
  "$BLENDER" -b --factory-startup --python-exit-code 1 --python blender_view.py -- \
    "$HERE/work/out/$reader/model.glb" "$HERE/work/out/$reader/report.json" "$HERE/work/out/$reader/view.png" 800 \
    | grep -E '^\{'
  "${PY[@]}" make_overlay.py "work/out/$reader/view.png" work/container/model_thumbnail.png \
    "work/out/overlay/overlay-$reader.jpg" "$reader"
done

# The TypeScript package's .glb with instancing kept (one node per placement).
"$BLENDER" -b --factory-startup --python-exit-code 1 --python blender_view.py -- \
  "$HERE/work/out/openskp-ts/model-instanced.glb" "$HERE/work/out/openskp-ts/report.json" \
  "$HERE/work/out/openskp-ts/view-instanced.png" 800 \
  | grep -E '^\{'
"${PY[@]}" make_overlay.py work/out/openskp-ts/view-instanced.png work/container/model_thumbnail.png \
  work/out/overlay/overlay-openskp-ts-instanced.jpg openskp-ts-instanced

if [ "${DOCS:-0}" = 1 ]; then
  cp work/out/overlay/overlay-openskp-ts.jpg work/out/overlay/overlay-skppy.jpg "$ROOT/docs/skp-reader/"
fi

# 5. Optional: which square field of view and shift make the thumbnail match best.
if [ "${FIT:-0}" = 1 ]; then
  "$BLENDER" -b --factory-startup --python-exit-code 1 --python blender_view.py -- \
    "$HERE/work/out/openskp-ts/model.glb" "$HERE/work/out/openskp-ts/report.json" "$HERE/work/out/openskp-ts/wide.png" 2048 1 0 80 \
    | grep -E '^\{"rendered'
  "${PY[@]}" fit_thumbnail.py work/out/openskp-ts/wide.png 80 work/container/model_thumbnail.png
fi
