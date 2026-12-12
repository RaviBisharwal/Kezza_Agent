#!/usr/bin/env bash
set -euo pipefail

backend_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
env_file="${KEZZA_BACKEND_ENV:-$backend_dir/.env}"
if [[ "$env_file" != /* ]]; then
  env_file="$PWD/$env_file"
fi
if [[ ! -f "$env_file" ]]; then
  echo "Backend environment file not found: $env_file" >&2
  echo "Copy backend/.env.example to backend/.env and configure the database." >&2
  exit 1
fi
export KEZZA_BACKEND_ENV="$env_file"
cd "$backend_dir"

if [[ ! -x .venv/bin/python ]]; then
  echo "Backend dependencies are not installed. Create backend/.venv and install backend/requirements.txt." >&2
  exit 1
fi

exec .venv/bin/python serve.py
