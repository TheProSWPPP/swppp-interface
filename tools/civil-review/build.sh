#!/bin/sh
set -eu
cd "$(dirname "$0")"
python3 -m pip install --disable-pip-version-check --only-binary=:all: --no-cache-dir --no-compile --target vendor -r requirements.txt
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$PWD/vendor" python3 -m unittest -q test_review
