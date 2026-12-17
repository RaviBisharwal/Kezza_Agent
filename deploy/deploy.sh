#!/usr/bin/env bash
# Sends Kezza to its server. Run it on your own computer, with the server's address:
#
#   export KEZZA_SERVER=root@203.0.113.10
#   bash deploy/deploy.sh setup    once, to prepare a new server
#   bash deploy/deploy.sh          every time you want the latest commit to go live
#   bash deploy/deploy.sh build    builds and checks the release here without sending it
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
action="${1:-release}"
server="${KEZZA_SERVER:-}"

if [[ "$action" != build && -z "$server" ]]; then
  echo "Set the server's address first, for example: export KEZZA_SERVER=root@203.0.113.10" >&2
  exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

case "$action" in
  setup)
    COPYFILE_DISABLE=1 tar -czf - -C deploy server |
      ssh "$server" 'rm -rf /root/kezza-setup && mkdir /root/kezza-setup && tar -xzf - -C /root/kezza-setup --no-same-owner'
    ssh -t "$server" 'bash /root/kezza-setup/server/setup.sh'
    exit
    ;;
  release | build) ;;
  *)
    echo "Unknown action: $action. Use setup, build, or nothing." >&2
    exit 1
    ;;
esac

# Only committed files are released, so a release always matches a commit on GitHub and holds no .env file.
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Commit your changes first. Only committed files are released." >&2
  exit 1
fi
name="$(git log -1 --format=%cd --date=format:%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"

echo "Checking the code…"
npm run --silent typecheck
npm run --silent lint
(cd backend && .venv/bin/python -m pytest -q)

echo "Building the app…"
mkdir "$work/$name"
# The website calls the API on its own address, so the build holds no server name.
EXPO_PUBLIC_API_URL=/api/v1 EXPO_PUBLIC_DEV_API_PORT='' npx expo export --clear --platform web --output-dir "$work/$name/web" > "$work/build.log" 2>&1 ||
  { tail -30 "$work/build.log" >&2; exit 1; }
git archive HEAD backend ':(exclude)backend/app/tests' ':(exclude)backend/test_db.py' | tar -xf - -C "$work/$name"

# Nothing private or local may reach a public web folder.
if [[ -n "$(find "$work/$name" \( -name '.env' -o -name '*.map' -o -name '*.pem' -o -name '*.key' -o -name '*.kezzabackup' \) -print)" ]] ||
  grep -rqE '192\.168\.[0-9]+\.[0-9]+|/Users/' "$work/$name/web"; then
  echo "The build holds a private file or a local address, so it was not sent." >&2
  exit 1
fi
[[ -s "$work/$name/web/index.html" && -s "$work/$name/backend/serve.py" ]] || { echo "The build is incomplete." >&2; exit 1; }

if [[ "$action" == build ]]; then
  echo "$name builds correctly. Nothing was sent."
  exit
fi

echo "Sending $name…"
COPYFILE_DISABLE=1 tar -czf - -C "$work" "$name" |
  ssh "$server" "rm -rf '/srv/kezza/releases/$name.partial' && mkdir '/srv/kezza/releases/$name.partial' &&
    tar -xzf - -C '/srv/kezza/releases/$name.partial' --strip-components=1 --no-same-owner &&
    { [ -e '/srv/kezza/releases/$name' ] && rm -rf '/srv/kezza/releases/$name.partial' || mv '/srv/kezza/releases/$name.partial' '/srv/kezza/releases/$name'; }"
ssh -t "$server" "kezza release '$name'"
