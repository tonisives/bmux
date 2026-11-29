#!/bin/sh
set -eu
image="${BMUX_TEST_IMAGE:-bmux-test:local}"
suffix="$$"
database="bmux-test-db-${suffix}"
turn="bmux-test-turn-${suffix}"
browser="bmux-test-browser-${suffix}"
results="${BMUX_TEST_RESULTS:-test-results/linux}"
core_limit=0
diagnostic_capability=
if [ "${BMUX_NATIVE_CRASH_DIAGNOSTICS:-0}" = 1 ]; then
  core_limit=-1
  diagnostic_capability=--cap-add=SYS_PTRACE
fi
mkdir -p "$results"
cleanup() {
  docker cp "$browser:/tmp/results/." "$results/" >/dev/null 2>&1 || true
  docker rm -f "$browser" "$turn" "$database" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM
docker run -d --name "$database" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
attempt=0
until docker exec "$database" pg_isready -U postgres >/dev/null 2>&1; do
  attempt=$((attempt + 1)); test "$attempt" -lt 30; sleep 1
done
docker run -d --name "$turn" --network "container:${database}" coturn/coturn:4.6.3 \
  --no-cli --no-tls --no-dtls --fingerprint --use-auth-secret --static-auth-secret=fixture \
  --realm=bmux-fixture --allow-loopback-peers --no-multicast-peers >/dev/null
docker run --name "$browser" --network "container:${database}" --shm-size="${BMUX_TEST_SHM_SIZE:-1g}" \
  --cpus="${BMUX_TEST_CPU_LIMIT:-0}" --memory="${BMUX_TEST_MEMORY_LIMIT:-0}" \
  $diagnostic_capability \
  --ulimit core="$core_limit" \
  --security-opt seccomp=containers/chromium-seccomp.json \
  -e BMUX_NATIVE_CRASH_DIAGNOSTICS="${BMUX_NATIVE_CRASH_DIAGNOSTICS:-0}" \
  -e BMUX_TEST_WINDOW_MANAGER="${BMUX_TEST_WINDOW_MANAGER:-openbox}" \
  -e BMUX_DISK_SHARED_MEMORY="${BMUX_TEST_DISK_SHARED_MEMORY:-0}" \
  -e BMUX_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres \
  "$image" node_modules/.bin/playwright test tests/remote-host.electron.test.ts tests/remote-capture.electron.test.ts tests/remote-layout.electron.test.ts tests/remote-workspace.electron.test.ts tests/host-proxy.electron.test.ts tests/startup-restore.electron.test.ts tests/remote-scroll.electron.test.ts tests/account-mobility.electron.test.ts tests/account-seals.electron.test.ts --output=/tmp/results "$@"
docker run --rm --network "container:${database}" --entrypoint node \
  -e BMUX_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres \
  "$image" tests/remote-service.integration.mjs
