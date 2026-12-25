#!/bin/sh
# Builds Logbook and runs every check. Parts that do not depend on each other run together.
set -e
cd "$(dirname "$0")"
(cd web && mise exec -- pnpm build --logLevel warn)
CGO_ENABLED=0 mise exec -- go build -trimpath -ldflags "-s -w" -o bin/logbook .
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
(cd web && mise exec -- pnpm check) >"$out/types" 2>&1 & types=$!
(cd web && mise exec -- pnpm test) >"$out/units" 2>&1 & units=$!
(test -z "$(mise exec -- gofmt -l main.go main_test.go internal web/embed.go)" && mise exec -- go vet . ./internal/... ./web && mise exec -- go test -race . ./internal/...) >"$out/go" 2>&1 & go=$!
(sh desktop/check.sh && sh desktop/check-quick-log.sh) >"$out/desktop" 2>&1 & desktop=$!
failed=0
for part in types units go desktop; do
  eval "pid=\$$part"
  if wait "$pid"; then echo "$part: passed"; else failed=1; echo "$part: FAILED"; cat "$out/$part"; fi
done
(cd web && mise exec -- pnpm exec playwright test "$@") || failed=1
exit $failed
