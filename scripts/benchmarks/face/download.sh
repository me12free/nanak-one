#!/usr/bin/env bash
# Downloads the public face benchmark data into $FACE_BENCH_DATA (an absolute directory outside the repo).
# Images of real people are never committed; the repo ships only scripts and numeric results.
set -euo pipefail

: "${FACE_BENCH_DATA:?set FACE_BENCH_DATA to an absolute directory outside the repo}"
case "$FACE_BENCH_DATA" in /*) ;; *) echo "FACE_BENCH_DATA must be absolute" >&2; exit 1 ;; esac

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
LFW_DIR="$FACE_BENCH_DATA/lfw"
mkdir -p "$LFW_DIR"

# LFW, scikit-learn figshare mirror (the official vis-www.cs.umass.edu host did not respond when this was built).
# Checksums match the ones pinned in scikit-learn's fetch_lfw_pairs.
PAIRS_URL="https://ndownloader.figshare.com/files/5976006"
PAIRS_SHA256="ea42330c62c92989f9d7c03237ed5d591365e89b3e649747777b70e692dc1592"
LFW_URL="https://ndownloader.figshare.com/files/5976018"
LFW_SHA256="055f7d9c632d7370e6fb4afc7468d40f970c34a80d4c6f50ffec63f5a8d536c0"

fetch() {
  local url="$1" out="$2" sha="$3"
  if [ -f "$out" ] && echo "$sha  $out" | sha256sum -c --status; then echo "ok (cached) $out"; return; fi
  curl -fsSL --retry 3 -o "$out.part" "$url"
  echo "$sha  $out.part" | sha256sum -c --status || { echo "checksum mismatch for $url" >&2; rm -f "$out.part"; exit 1; }
  mv "$out.part" "$out"
  echo "ok $out"
}

fetch "$PAIRS_URL" "$LFW_DIR/pairs.txt" "$PAIRS_SHA256"
fetch "$LFW_URL" "$LFW_DIR/lfw.tgz" "$LFW_SHA256"

if [ ! -d "$LFW_DIR/lfw" ]; then
  if tar -tzf "$LFW_DIR/lfw.tgz" | grep -Eq '(^/|\.\./)'; then echo "unsafe path in archive" >&2; exit 1; fi
  tar -xzf "$LFW_DIR/lfw.tgz" -C "$LFW_DIR" --no-same-owner --no-same-permissions --wildcards '*.jpg'
fi

# FairFace (CC BY 4.0): a balanced validation sample via the Hugging Face datasets-server API,
# pinned to one dataset revision; per-image SHA-256 is recorded in fairface/manifest.json.
cd "$APP_DIR"
npx tsx scripts/benchmarks/face/fetch-fairface.ts
