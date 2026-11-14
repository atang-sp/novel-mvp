#!/usr/bin/env bash
# ==============================================================================
# Script: scripts/build_android_apk.sh
# Purpose: Build Android APK on local PN51 host with thermal & concurrency limits
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
MOBILE_DIR="$REPO_ROOT/mobile"
ANDROID_DIR="$MOBILE_DIR/android"
OUTPUT_DIR="$REPO_ROOT/.test-artifacts/apk"

# Default configuration
BUILD_TYPE="release"
ARCH="arm64-v8a"
CLEAN_BUILD=false
FORCE_PREBUILD=false
AUTO_INSTALL=false
GRADLE_WORKERS="${GRADLE_WORKERS:-4}"
export CMAKE_BUILD_PARALLEL_LEVEL="${CMAKE_BUILD_PARALLEL_LEVEL:-4}"
export MAKEFLAGS="${MAKEFLAGS:--j4}"

# Parse command line options
while [[ $# -gt 0 ]]; do
  case "$1" in
    --type=*)
      BUILD_TYPE="${1#*=}"
      shift
      ;;
    --arch=*)
      ARCH="${1#*=}"
      shift
      ;;
    --clean)
      CLEAN_BUILD=true
      shift
      ;;
    --prebuild)
      FORCE_PREBUILD=true
      shift
      ;;
    --install)
      AUTO_INSTALL=true
      shift
      ;;
    --output-dir=*)
      OUTPUT_DIR="${1#*=}"
      shift
      ;;
    --help|-h)
      echo "Usage: $0 [OPTIONS]"
      echo ""
      echo "Options:"
      echo "  --type=release|debug   Build variant (default: release)"
      echo "  --arch=arm64-v8a|all   Target architecture (default: arm64-v8a)"
      echo "  --clean                Run gradlew clean before assembling"
      echo "  --prebuild             Force run 'npx expo prebuild --platform android'"
      echo "  --install              Auto-install to connected adb device after build"
      echo "  --output-dir=DIR       Output directory for generated APK"
      echo "  --help, -h             Show this help message"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

echo "=========================================================="
echo " Starting Android APK Build on $(hostname)"
echo " Variant:      $BUILD_TYPE"
echo " Architecture: $ARCH"
echo " Workers:      $GRADLE_WORKERS"
echo " Output Dir:   $OUTPUT_DIR"
echo "=========================================================="

# Auto-locate PN51 Android toolchain if not set in environment
if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -d "$HOME/.local/share/novel-android/jdk17" ]]; then
    export JAVA_HOME="$HOME/.local/share/novel-android/jdk17"
  fi
fi

if [[ -z "${ANDROID_HOME:-}" ]]; then
  if [[ -d "$HOME/.local/share/novel-android/sdk" ]]; then
    export ANDROID_HOME="$HOME/.local/share/novel-android/sdk"
  fi
fi

if [[ -n "${JAVA_HOME:-}" ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi
if [[ -n "${ANDROID_HOME:-}" ]]; then
  export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
fi

# Sanity checks
if ! command -v java >/dev/null 2>&1; then
  echo "Error: Java not found. Please set JAVA_HOME or check ~/.local/share/novel-android/jdk17." >&2
  exit 1
fi

if [[ -z "${ANDROID_HOME:-}" || ! -d "$ANDROID_HOME" ]]; then
  echo "Error: ANDROID_HOME not set or directory does not exist." >&2
  exit 1
fi

echo "Java runtime: $(java -version 2>&1 | head -n 1)"
echo "Android SDK:  $ANDROID_HOME"

# Check if android/ directory exists or prebuild forced
if [[ ! -d "$ANDROID_DIR" || "$FORCE_PREBUILD" = true ]]; then
  echo "Running expo prebuild for android..."
  (cd "$MOBILE_DIR" && npx expo prebuild --platform android --no-install)
fi

if [[ ! -f "$ANDROID_DIR/gradlew" ]]; then
  echo "Error: gradlew not found in $ANDROID_DIR" >&2
  exit 1
fi

# Assemble Task selection
if [[ "$BUILD_TYPE" == "release" ]]; then
  GRADLE_TASK="assembleRelease"
  VARIANT_NAME="release"
elif [[ "$BUILD_TYPE" == "debug" ]]; then
  GRADLE_TASK="assembleDebug"
  VARIANT_NAME="debug"
else
  echo "Error: Unknown build type '$BUILD_TYPE'. Must be 'release' or 'debug'." >&2
  exit 1
fi

GRADLE_ARGS=(
  "$GRADLE_TASK"
  "-PreactNativeArchitectures=$ARCH"
  "--max-workers=$GRADLE_WORKERS"
)

if [[ "$CLEAN_BUILD" = true ]]; then
  echo "Running clean..."
  (cd "$ANDROID_DIR" && ./gradlew clean --max-workers="$GRADLE_WORKERS")
fi

echo "Executing Gradle task: $GRADLE_TASK..."
(cd "$ANDROID_DIR" && ./gradlew "${GRADLE_ARGS[@]}")

# Locate output APK
APK_SRC="$ANDROID_DIR/app/build/outputs/apk/$VARIANT_NAME/app-$VARIANT_NAME.apk"
if [[ ! -f "$APK_SRC" ]]; then
  echo "Error: APK not found at expected location: $APK_SRC" >&2
  exit 1
fi

mkdir -p "$OUTPUT_DIR"

GIT_REV="$(git rev-parse --short HEAD 2>/dev/null || echo "local")"
TARGET_APK_NAME="yaoge-novel-${GIT_REV}-${ARCH}.apk"
TARGET_APK="$OUTPUT_DIR/$TARGET_APK_NAME"

cp -f "$APK_SRC" "$TARGET_APK"
# Also update a canonical current link/file
cp -f "$APK_SRC" "$OUTPUT_DIR/app-latest.apk"

APK_SIZE="$(stat -c%s "$TARGET_APK")"
APK_SHA="$(sha256sum "$TARGET_APK" | cut -d' ' -f1)"

echo "=========================================================="
echo " Build Succeeded!"
echo " APK Path:     $TARGET_APK"
echo " Latest Alias: $OUTPUT_DIR/app-latest.apk"
echo " Size:         $APK_SIZE bytes ($(( APK_SIZE / 1024 / 1024 )) MiB)"
echo " SHA-256:      $APK_SHA"
echo "=========================================================="

if [[ "$AUTO_INSTALL" = true ]]; then
  echo "Checking connected ADB devices..."
  if command -v adb >/dev/null 2>&1; then
    DEVICE_COUNT="$(adb devices | grep -v "List of devices" | grep "device$" | wc -l || true)"
    if [[ "$DEVICE_COUNT" -gt 0 ]]; then
      echo "Installing APK to connected device..."
      adb install -r "$TARGET_APK"
      echo "Installation complete."
    else
      echo "No connected device found with 'adb devices'. Skipped install."
    fi
  else
    echo "adb command not found. Skipped install."
  fi
fi
