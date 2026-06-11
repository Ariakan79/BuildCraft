#!/usr/bin/env bash
# Start the BuildCraft game server (serves the client too — open http://localhost:8080).
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d server/.venv ]; then
    python3 -m venv server/.venv
    server/.venv/bin/pip install -q -r server/requirements.txt
fi

exec server/.venv/bin/python server/main.py
