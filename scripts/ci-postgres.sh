#!/usr/bin/env bash
# The Forgejo runner uses a fixed Docker network. Start the service on that
# network with a temporary data directory and no host-published port.
set -euo pipefail

network="${ATLAS_TEST_DOCKER_NETWORK:?pass the Docker network for the test runner}"
database="atlas-pg-test-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-$$"
container=$(docker run -d --rm --network "$network" --name "$database" \
  --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=atlas -e POSTGRES_PASSWORD=atlas_test -e POSTGRES_DB=atlas_test \
  postgis/postgis:17-3.5-alpine)
trap 'docker stop "$container" >/dev/null' EXIT

for ((attempt = 1; attempt <= 30; attempt++)); do
  # TCP readiness waits for the final server, after the init-only Unix socket.
  if docker exec "$container" pg_isready -q -h 127.0.0.1 -U atlas -d atlas_test; then
    ATLAS_REQUIRE_TEST_DATABASE=1 \
      ATLAS_TEST_DATABASE_URL="postgres://atlas:atlas_test@$database:5432/atlas_test" \
      npm test -w @atlas/backend -- src/pg.test.ts
    exit 0
  fi
  sleep 1
done

docker logs "$container" >&2 || true
echo 'PostGIS did not become ready for the sync integration tests' >&2
exit 1
