#!/usr/bin/env bash
set -euo pipefail

REF="${1:-HEAD}"
SHA=$(git rev-parse --verify --end-of-options "$REF^{commit}")
CONCLUSION=$(gh run list --commit "$SHA" --workflow ci.yml --branch main --limit 1 --json conclusion -q '.[0].conclusion // "not found"')

if [ "$CONCLUSION" != "success" ]; then
  echo "CI has not passed for $SHA (status: ${CONCLUSION:-not found})"
  echo "Resolve the issue before releasing. To re-run:"
  echo "  gh workflow run ci.yml --ref main"
  exit 1
fi
echo "CI passed for $SHA"
