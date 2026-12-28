#!/bin/sh
# Checks that the local infrastructure (docker-compose.yml) is up and reachable.
# Usage: sh infra/local/check.sh   (or `pnpm run infra:check` in BE-backend)
fail=0

check() {
  name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    echo "ok    $name"
  else
    echo "FAIL  $name"
    fail=1
  fi
}

http_status_in() {
  code=$(curl -s -o /dev/null -w '%{http_code}' "$1")
  echo "$2" | grep -qw "$code"
}

check "mongo   127.0.0.1:27017" docker compose exec -T mongo mongosh --quiet --eval 'db.adminCommand({ ping: 1 }).ok'
check "s3      127.0.0.1:9000 (RustFS)" http_status_in http://127.0.0.1:9000/ "200 403"
check "sqs     127.0.0.1:9324 (ElasticMQ)" http_status_in "http://127.0.0.1:9324/?Action=ListQueues" "200"
check "mail    127.0.0.1:8025 (Mailpit)" http_status_in http://127.0.0.1:8025/api/v1/info "200"

if [ "$fail" -ne 0 ]; then
  echo
  echo "Start it with: docker compose up -d   (from the repository root)"
  echo "Troubleshooting: docs/INFRASTRUCTURE_PLAN.md"
  exit 1
fi
