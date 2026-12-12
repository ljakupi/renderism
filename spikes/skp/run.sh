#!/usr/bin/env bash
# Issue #29 spike: read the modern-house fixture with OpenSKP (TypeScript and
# Python packages) and skppy, write a textured .glb from each, render it in
# Blender from the saved scene's camera and overlay that on the thumbnail stored
# in the .skp. Free: no paid calls. The only network use is the first run's
# install of exact versions (wheels checked against requirements.txt hashes,
# npm packages against node/package-lock.json integrity, install scripts off).
#
#   spikes/skp/run.sh            (from anywhere; needs uv, npm and Blender 5.3)
#
#   FIT=1 spikes/skp/run.sh     also fits the thumbnail's field of view (about a minute more)
#
# Everything it makes goes to spikes/skp/.venv, spikes/skp/node/node_modules and
# spikes/skp/work/ (none of them in git).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
BLENDER="${BLENDER_BIN:-/Applications/Blender.app/Contents/MacOS/Blender}"
FIXTURE="$ROOT/evals/fixtures/modern-house/modern-house-furnished.skp"
cd "$HERE"

# 1. Isolated environment: exact versions, every wheel checked against its hash, no source builds.
if [ ! -x .venv/bin/python ]; then
  uv venv -q --python 3.13 .venv
  uv pip install -q --python .venv/bin/python --no-deps --require-hashes --only-binary :all: -r requirements.txt
fi
if [ ! -d node/node_modules ]; then
  (cd node && npm ci --ignore-scripts --no-audit --no-fund --silent)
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

# 5. Optional: which square field of view and shift make the thumbnail match best.
if [ "${FIT:-0}" = 1 ]; then
  "$BLENDER" -b --factory-startup --python-exit-code 1 --python blender_view.py -- \
    "$HERE/work/out/openskp-ts/model.glb" "$HERE/work/out/openskp-ts/report.json" "$HERE/work/out/openskp-ts/wide.png" 2048 1 0 80 \
    | grep -E '^\{"rendered'
  "${PY[@]}" fit_thumbnail.py work/out/openskp-ts/wide.png 80 work/container/model_thumbnail.png
fi
