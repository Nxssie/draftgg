#!/usr/bin/env bash
# Common docker compose workflows for draftgg local dev.
# Usage: ./scripts/compose.sh <command> [service...]
set -euo pipefail
cd "$(dirname "$0")/.."

cmd="${1:-}"
shift || true

case "$cmd" in
  up)
    docker compose up -d "$@"
    ;;
  down)
    docker compose down "$@"
    ;;
  clean)
    # Full clean rebuild: no cache, force-recreate everything.
    docker compose build --no-cache "$@"
    docker compose up -d --force-recreate "$@"
    ;;
  rebuild)
    # Rebuild + recreate specific service(s) without touching cache.
    if [ "$#" -eq 0 ]; then
      echo "Usage: $0 rebuild <service...>" >&2
      exit 1
    fi
    docker compose build "$@"
    docker compose up -d --force-recreate "$@"
    ;;
  restart)
    docker compose restart "$@"
    ;;
  logs)
    docker compose logs -f --tail 100 "$@"
    ;;
  ps|status)
    docker compose ps
    ;;
  migrate)
    docker compose up -d postgres
    bun run db:migrate
    ;;
  *)
    cat <<EOF
Usage: $0 <command> [service...]

Commands:
  up [service...]        Start (or update) services in the background
  down [service...]      Stop and remove containers
  clean [service...]     Full rebuild: --no-cache build + --force-recreate up
  rebuild <service...>   Rebuild + recreate specific service(s), cache allowed
  restart [service...]   Restart running containers
  logs [service...]      Follow logs (last 100 lines)
  ps | status            Show container status
  migrate                Start postgres and run pending DB migrations

Examples:
  $0 up
  $0 clean
  $0 rebuild worker
  $0 logs worker
EOF
    exit 1
    ;;
esac
