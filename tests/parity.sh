#!/bin/sh
# heightAt/biomeAt must be bit-identical between client JS and server Python.
# Run after ANY change to noise.js, heightAt, or biomeAt.
set -e
cd "$(dirname "$0")/.."
node tests/parity_sample.js > /tmp/parity_js.txt
server/.venv/bin/python tests/parity_sample.py > /tmp/parity_py.txt
diff /tmp/parity_js.txt /tmp/parity_py.txt
echo "PARITY OK ($(wc -l < /tmp/parity_js.txt) samples)"
