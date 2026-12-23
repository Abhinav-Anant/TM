#!/usr/bin/env bash
# One file to install a firm's server from, for a machine that cannot reach GitHub.
#   bash scripts/package.sh                       -> dist/taskmanager-<version>.tar.gz
# Then on the firm's server:
#   sudo PACKAGE=/root/taskmanager-<version>.tar.gz EDITION=jewellery LOCAL=true bash install.sh
# It holds the committed code only: no .env, database, uploads or phone app.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(git rev-parse --short HEAD)
mkdir -p dist
out="dist/taskmanager-$version.tar.gz"
git archive --format=tar.gz -o "$out" HEAD -- . ':(exclude)docs' ':(exclude)graphify-out' ':(exclude)mobile' ':(exclude).github' ':(exclude)server/test.*.js'
echo "$out"
