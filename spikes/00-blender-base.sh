#!/usr/bin/env bash
# Spike 0: build the sample house and render base images, passes and panoramas.
set -euo pipefail
cd "$(dirname "$0")/.."
BLENDER_BIN="${BLENDER_BIN:-/Applications/Blender.app/Contents/MacOS/Blender}"
"$BLENDER_BIN" -b --factory-startup --python-exit-code 1 --python packages/blender/bpy/sample_house.py -- --out spikes/out "$@"
