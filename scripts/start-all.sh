#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
python="$project_dir/backend/.venv/bin/python"
if [[ ! -x "$python" ]]; then
  echo "Backend dependencies are not installed. Follow backend/README.md first." >&2
  exit 1
fi

exec "$python" "$project_dir/scripts/start-all.py" "$@"
