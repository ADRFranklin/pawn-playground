#!/usr/bin/env bash
set -euo pipefail

image=${1:?Pass the packaged image tag}
work=$(mktemp -d)
container=
cleanup() {
  local status=$?
  if [[ -n $container ]]; then
    if (( status != 0 )); then
      cat "$work/headers" >&2
      docker logs "$container" >&2 || true
    fi
    docker rm -f "$container" >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

touch "$work/headers"
container=$(docker run -d --tmpfs /data:mode=1777 "$image")
fetch() {
  docker exec "$container" wget -T 2 -S -O- \
    --header='Origin: https://open.mp' "http://127.0.0.1:7070$1" \
    >"$work/body" 2>"$work/headers"
}
header() {
  grep -Eiq "^[[:space:]]+$1" "$work/headers"
}

deadline=$((SECONDS + 30))
until fetch /; do
  if (( SECONDS >= deadline )) ||
    [[ $(docker inspect -f '{{.State.Running}}' "$container") != true ]]; then
    echo 'Pawn Playground did not start in the packaged container.' >&2
    exit 1
  fi
  sleep 1
done
header 'X-Frame-Options: DENY[[:space:]]*$'
if header 'Access-Control-Allow-Origin:'; then exit 1; fi
docker exec "$container" test -s /data/playground.db

fetch /open
header 'X-Frame-Options: DENY[[:space:]]*$'

fetch /embed
header 'Content-Security-Policy: .*frame-ancestors https://open\.mp https://packages\.open\.mp https://forum\.open\.mp[[:space:]]*$'
if header 'X-Frame-Options:'; then exit 1; fi
if header 'Access-Control-Allow-Origin:'; then exit 1; fi
prefix=$(sed -n 's/.*content="\(\/embed-assets\/[a-f0-9]*\)\/js\/".*/\1/p' "$work/body")
test -n "$prefix"

fetch /v1/embed.js
header 'Content-Type: text/javascript'
header 'Access-Control-Allow-Origin: \*[[:space:]]*$'
fetch /v1/embed.d.ts
header 'Content-Type: text/plain'
header 'Access-Control-Allow-Origin: \*[[:space:]]*$'

fetch "$prefix/wasm/pawncc.wasm"
header 'Content-Type: application/wasm'
test -s "$work/body"
echo "Packaged image passed startup, storage, route and header checks."
