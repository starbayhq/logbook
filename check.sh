#!/bin/sh
# Builds Logbook and runs every check. Parts that do not depend on each other run together.
set -e
cd "$(dirname "$0")"
start=$(date +%s)
(cd website && mise exec -- node scripts/sync.mjs --check)
(cd web && mise exec -- pnpm build --logLevel warn)
CGO_ENABLED=0 mise exec -- go build -trimpath -ldflags "-s -w" -o bin/logbook .
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
(cd web && mise exec -- pnpm check) >"$out/types" 2>&1 & types=$!
(cd web && mise exec -- pnpm test) >"$out/units" 2>&1 & units=$!
(
  files=$(mise exec -- gofmt -l main.go main_test.go internal web/embed.go)
  if [ -n "$files" ]; then echo "Run gofmt on these files"; echo "$files"; exit 1; fi
  # Use the same build for the full set of vet checks and the race detector.
  mise exec -- go test -race -vet=all . ./internal/... ./web
) >"$out/go" 2>&1 & go=$!
(sh desktop/check.sh && sh desktop/check-quick-log.sh) >"$out/desktop" 2>&1 & desktop=$!
failed=0
(cd web && mise exec -- pnpm exec playwright test "$@") || failed=1
report() {
  if wait "$2"; then echo "$1: passed"; else failed=1; echo "$1: FAILED"; cat "$out/$1"; fi
}
report types "$types"
report units "$units"
report go "$go"
report desktop "$desktop"
echo "Checks took $(($(date +%s) - start))s (local target under 60s)"
exit $failed
