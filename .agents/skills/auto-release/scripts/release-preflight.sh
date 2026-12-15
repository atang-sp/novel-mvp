#!/usr/bin/env bash
set -euo pipefail

export CI=true

ROOT_DIR="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT_DIR"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
HEAD_SHA="$(git rev-parse --short HEAD)"

echo "=== Release Preflight ==="
echo "BRANCH=$BRANCH"
echo "HEAD=$HEAD_SHA"
echo ""

echo "--- Working Tree Status ---"
STATUS_LINES="$(git status --short)"
if [ -n "$STATUS_LINES" ]; then
  echo "$STATUS_LINES"
else
  echo "(clean)"
fi
echo ""

UNTRACKED_FILES="$(git ls-files --others --exclude-standard)"
if [ -n "$UNTRACKED_FILES" ]; then
  echo "--- Untracked Files (inspect before git add; do NOT use blind 'git add .') ---"
  echo "$UNTRACKED_FILES"
  echo ""
fi

CHANGED_PATHS=()
while IFS= read -r line; do
  [ -z "$line" ] && continue
  path="${line:3}"
  if [[ "$path" == *" -> "* ]]; then
    path="${path##* -> }"
  fi
  path="${path%\"}"
  path="${path#\"}"
  CHANGED_PATHS+=("$path")
done < <(git status --porcelain)

if [ "$BRANCH" != "main" ] && git rev-parse --verify --quiet origin/main >/dev/null; then
  while IFS= read -r path; do
    [ -z "$path" ] && continue
    CHANGED_PATHS+=("$path")
  done < <(git diff --name-only origin/main...HEAD)
fi

HAS_DB_MIGRATIONS="no"
HAS_MOBILE_CHANGES="no"
MIGRATION_FILES=()
SEEN_MIGRATIONS="|"

for path in "${CHANGED_PATHS[@]:-}"; do
  [ -z "$path" ] && continue
  case "$path" in
    supabase/migrations/*.sql)
      HAS_DB_MIGRATIONS="yes"
      if [[ "$SEEN_MIGRATIONS" != *"|$path|"* ]]; then
        SEEN_MIGRATIONS="${SEEN_MIGRATIONS}${path}|"
        MIGRATION_FILES+=("$path")
      fi
      ;;
    mobile/*)
      HAS_MOBILE_CHANGES="yes"
      ;;
  esac
done

echo "--- Scope Detection ---"
echo "HAS_DB_MIGRATIONS=$HAS_DB_MIGRATIONS"
echo "HAS_MOBILE_CHANGES=$HAS_MOBILE_CHANGES"

if [ "$HAS_DB_MIGRATIONS" = "yes" ]; then
  echo "Detected migrations:"
  for mig in "${MIGRATION_FILES[@]}"; do
    base="$(basename "$mig")"
    if [ -f scripts/local-serial-db.cjs ] && grep -Fq "$base" scripts/local-serial-db.cjs; then
      echo "  [OK] $mig (registered in scripts/local-serial-db.cjs)"
    else
      echo "  [WARN] $mig (NOT found in scripts/local-serial-db.cjs)"
    fi
  done
fi
echo ""

LATEST_WEB_TAG="$(git tag --list 'web-v*' --sort=-v:refname | head -n 1 || true)"
NEXT_WEB_TAG="web-v1.0.0"
if [[ "$LATEST_WEB_TAG" =~ ^web-v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
  NEXT_WEB_TAG="web-v${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.$((BASH_REMATCH[3] + 1))"
elif [ -n "$LATEST_WEB_TAG" ]; then
  NEXT_WEB_TAG="(manual bump from $LATEST_WEB_TAG)"
fi

LATEST_APK_TAG="$(git tag --list 'v*' --sort=-v:refname | head -n 1 || true)"

echo "--- Release Tags ---"
echo "LATEST_WEB_TAG=${LATEST_WEB_TAG:-none}"
echo "SUGGESTED_NEXT_WEB_TAG=$NEXT_WEB_TAG"
echo "LATEST_APK_TAG=${LATEST_APK_TAG:-none} (Note: pushing 'v*' triggers .github/workflows/build-apk.yml)"
echo ""

echo "--- Tooling & Project Links ---"
if command -v gh >/dev/null 2>&1; then
  if gh auth status >/dev/null 2>&1; then
    echo "gh: installed and authenticated"
  else
    echo "gh: installed (not authenticated)"
  fi
else
  echo "gh: not installed"
fi

if command -v supabase >/dev/null 2>&1; then
  echo "supabase: installed ($(command -v supabase))"
elif [ -x node_modules/.bin/supabase ]; then
  echo "supabase: local node_modules/.bin/supabase"
else
  echo "supabase: not in PATH (use 'npx supabase' if needed)"
fi

if [ -f supabase/.temp/project-ref ]; then
  echo "supabase_project_ref: $(tr -d '[:space:]' < supabase/.temp/project-ref)"
else
  echo "supabase_project_ref: (not linked in supabase/.temp/project-ref)"
fi

if command -v vercel >/dev/null 2>&1; then
  echo "vercel: installed ($(command -v vercel))"
elif [ -x node_modules/.bin/vercel ]; then
  echo "vercel: local node_modules/.bin/vercel"
else
  echo "vercel: not in PATH (use 'npx vercel' or Git auto-deploy)"
fi

if [ -f .vercel/project.json ]; then
  VERCEL_PROJECT="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync('.vercel/project.json','utf8')).projectName||'')}catch{}" 2>/dev/null || true)"
  echo "vercel_project: ${VERCEL_PROJECT:-present}"
else
  echo "vercel_project: (not linked in .vercel/project.json)"
fi
