#!/usr/bin/env bash
# Build, sign and upload the fork's phone app ("T3 Fork") to TestFlight, for
# internal testing only. Runs unattended once the private config exists.
#
# Usage:
#   apps/mobile/scripts/release-ios.sh               generate, archive signed, upload
#   apps/mobile/scripts/release-ios.sh --no-upload   the same, stopping before the upload
#   apps/mobile/scripts/release-ios.sh --check       generate and archive unsigned, with
#                                                    no account or key; nothing uploaded
#
# Run it behind the Mac-wide lock so heavy builds take turns:
#   /usr/bin/lockf -k -t 3600 ~/.local/state/heavy-test.lock apps/mobile/scripts/release-ios.sh
#
# Private config, shared with the phone-apps repository (default
# ~/.config/phone-apps/release.env, or the path in PHONE_APPS_CONFIG):
#   APPLE_TEAM_ID=ABCDE12345
#   ASC_KEY_ID=XYZ123ABCD
#   ASC_ISSUER_ID=00000000-0000-0000-0000-000000000000
#   ASC_KEY_PATH=/Users/you/.appstoreconnect/private_keys/AuthKey_XYZ123ABCD.p8
#
# Unlike phone-apps, the archive is signed: an unsigned archive loses the
# entitlements of the app, widgets and share sheet (push, the shared app
# group), and the export cannot put them back. Automatic signing of an archive
# uses a development profile, which Apple only makes for a team with at least
# one registered device, so the team needs one iPhone registered once. The
# archive signs through the Apple ID signed into Xcode (Settings > Accounts):
# signing through the App Store Connect key failed to set up push and the app
# group. The key still exports and uploads.
#
# Needs CocoaPods (brew install cocoapods) and the repository's packages (vp i).
# Each build gets an increasing build number from the UTC clock (YYYYMMDD.HHMMSS
# without leading zeros in the time); override with BUILD_NUMBER=... Output goes
# to ~/Library/Developer/phone-apps/t3-fork/<build>/, or under PHONE_APPS_BUILD_DIR,
# with one line per upload in releases.tsv beside it, as phone-apps keeps.
#
# Each build keeps Metro's source map, gzipped, as main.jsbundle.map.gz beside the
# archive. Hermes compiles the unminified bundle, so a JavaScript stack from that build
# (a phone error report, or a crash log's JS frames) maps back to source with it, without
# rebuilding the commit's exact packages:
#   gunzip -k main.jsbundle.map.gz
#   npx metro-symbolicate main.jsbundle.map < stack.txt
set -euo pipefail

MOBILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(git -C "$MOBILE" rev-parse --show-toplevel)"
APP=t3-fork

usage() { sed -n '5,9p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 2; }
die() { printf 'release-ios: %s\n' "$*" >&2; exit 1; }
read_env() { # read_env <file> <key>: KEY=VALUE lines, without executing the file
  local line
  line="$(grep -E "^$2=" "$1" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%\"}"; line="${line#\"}"
  printf '%s' "$line"
}

MODE=release
UPLOAD=1
for arg in "$@"; do
  case "$arg" in
    --check) MODE=check ;;
    --no-upload) UPLOAD=0 ;;
    *) usage ;;
  esac
done

command -v pod >/dev/null || die "CocoaPods is missing (brew install cocoapods)"
[[ -x "$MOBILE/node_modules/.bin/expo" ]] || die "the repository's packages are not installed (vp i)"

if [[ "$MODE" == release ]]; then
  CONFIG="${PHONE_APPS_CONFIG:-$HOME/.config/phone-apps/release.env}"
  [[ -f "$CONFIG" ]] || die "no private config at $CONFIG (see the top of this script)"
  APPLE_TEAM_ID="$(read_env "$CONFIG" APPLE_TEAM_ID)"
  ASC_KEY_ID="$(read_env "$CONFIG" ASC_KEY_ID)"
  ASC_ISSUER_ID="$(read_env "$CONFIG" ASC_ISSUER_ID)"
  ASC_KEY_PATH="$(read_env "$CONFIG" ASC_KEY_PATH)"
  ASC_KEY_PATH="${ASC_KEY_PATH/#\~/$HOME}"
  for v in APPLE_TEAM_ID ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH; do
    [[ -n "${!v}" ]] || die "$CONFIG must set $v"
  done
  [[ -f "$ASC_KEY_PATH" ]] || die "App Store Connect key not found at the configured ASC_KEY_PATH"
  case "$(cd "$(dirname "$ASC_KEY_PATH")" && pwd -P)/" in
    "$(cd "$ROOT" && pwd -P)/"*) die "the App Store Connect key must live outside the repository" ;;
  esac
  [[ -z "$(find "$ASC_KEY_PATH" -perm -g+r -o -perm -o+r 2>/dev/null)" ]] \
    || die "the App Store Connect key is readable by others; run: chmod 600 <key>"
  # Release only committed source, so the build is traceable to a commit.
  [[ -z "$(git -C "$ROOT" status --porcelain)" ]] \
    || die "the working tree has uncommitted changes; commit them first"
fi

COMMIT="$(git -C "$ROOT" rev-parse --short=12 HEAD)"
if [[ -z "${BUILD_NUMBER:-}" ]]; then
  NOW="$(date -u +%Y%m%d.%H%M%S)"
  BUILD_NUMBER="${NOW%%.*}.$((10#${NOW##*.}))"
fi
[[ "$BUILD_NUMBER" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || die "BUILD_NUMBER must be up to three dot-separated integers"

OUT_ROOT="${PHONE_APPS_BUILD_DIR:-$HOME/Library/Developer/phone-apps}"
OUT="$OUT_ROOT/$APP/$BUILD_NUMBER"
[[ "$MODE" == check ]] && OUT="$OUT_ROOT/$APP/check-$BUILD_NUMBER"
# Shared between builds so a nightly rebuild reuses the compiled pods.
DERIVED_DATA="$OUT_ROOT/$APP/DerivedData"
# React Native's bundling phase splits EXTRA_PACKAGER_ARGS on spaces.
[[ "$OUT" != *" "* ]] || die "the build folder path must not contain spaces: $OUT"
SOURCE_MAP="$OUT/main.jsbundle.map"
mkdir -p "$OUT"
LOG="$OUT/build.log"
step() { printf '\n== %s\n' "$*" | tee -a "$LOG"; }
run() { "$@" >> "$LOG" 2>&1 || { tail -n 40 "$LOG" >&2; die "failed: $1 (full log: $LOG)"; }; }

export APP_VARIANT=production EXPO_NO_GIT_STATUS=1 EXPO_NO_TELEMETRY=1 CI=1
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
export T3CODE_MOBILE_BUILD_NUMBER="$BUILD_NUMBER"
# A release build must not accept pairing links or drop the widgets and share sheet.
unset EXPO_PUBLIC_T3_BEHAVIOR_PROBE T3CODE_IOS_PERSONAL_TEAM T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID
if [[ "$MODE" == release ]]; then export T3CODE_APPLE_TEAM_ID="$APPLE_TEAM_ID"; fi

step "$APP $MODE: build $BUILD_NUMBER from commit $COMMIT"
step "generating the iOS project (expo prebuild)"
run bash -c 'cd "$1" && ./node_modules/.bin/expo prebuild --clean --platform ios --no-install' _ "$MOBILE"
step "installing pods"
run bash -c 'cd "$1/ios" && pod install' _ "$MOBILE"

WORKSPACE="$(find "$MOBILE/ios" -maxdepth 1 -name '*.xcworkspace' | head -n 1)"
[[ -n "$WORKSPACE" ]] || die "expo prebuild made no Xcode workspace"
SCHEME="$(basename "$WORKSPACE" .xcworkspace)"
ARCHIVE="$OUT/$SCHEME.xcarchive"
ARCHIVE_ARGS=(archive -workspace "$WORKSPACE" -scheme "$SCHEME" -configuration Release
  -destination "generic/platform=iOS" -archivePath "$ARCHIVE" -derivedDataPath "$DERIVED_DATA"
  CURRENT_PROJECT_VERSION="$BUILD_NUMBER" COMPILER_INDEX_STORE_ENABLE=NO
  EXTRA_PACKAGER_ARGS="--sourcemap-output $SOURCE_MAP")

if [[ "$MODE" == check ]]; then
  step "archiving for devices, unsigned"
  run xcodebuild "${ARCHIVE_ARGS[@]}" CODE_SIGNING_ALLOWED=NO
else
  AUTH=(-allowProvisioningUpdates
        -authenticationKeyPath "$ASC_KEY_PATH"
        -authenticationKeyID "$ASC_KEY_ID"
        -authenticationKeyIssuerID "$ASC_ISSUER_ID")
  step "archiving for devices, signed (automatic signing through Xcode's Apple ID)"
  run xcodebuild "${ARCHIVE_ARGS[@]}" DEVELOPMENT_TEAM="$APPLE_TEAM_ID" -allowProvisioningUpdates
fi

[[ -s "$SOURCE_MAP" ]] || die "the archive left no JavaScript source map at $SOURCE_MAP"
gzip -f -9 "$SOURCE_MAP"

APP_BUNDLE="$ARCHIVE/Products/Applications/$SCHEME.app"
BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP_BUNDLE/Info.plist")"
VERSION="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$APP_BUNDLE/Info.plist")"
APP_GROUP="group.$BUNDLE_ID"

if [[ "$MODE" == release ]]; then step "checking build numbers and entitlements"; else step "checking build numbers"; fi
signed_entitlements() { # signed_entitlements <bundle> <plist out>
  codesign -d --entitlements - --xml "$1" > "$2" 2>/dev/null && [[ -s "$2" ]]
}
has_entitlement() { # has_entitlement <plist> <key> [value in an array]
  local value
  value="$(/usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null)" || return 1
  [[ -z "${3:-}" ]] || grep -qxF "    $3" <<< "$value"
}
for bundle in "$APP_BUNDLE" "$APP_BUNDLE"/PlugIns/*.appex; do
  name="$(basename "$bundle")"
  build="$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$bundle/Info.plist")"
  [[ "$build" == "$BUILD_NUMBER" ]] || die "$name carries build number $build, not $BUILD_NUMBER"
  [[ "$MODE" == release ]] || continue
  plist="$OUT/$name.entitlements.plist"
  signed_entitlements "$bundle" "$plist" || die "$name is not signed with entitlements"
  has_entitlement "$plist" com.apple.security.application-groups "$APP_GROUP" \
    || die "$name lacks the app group $APP_GROUP"
  if [[ "$bundle" == "$APP_BUNDLE" ]]; then
    has_entitlement "$plist" aps-environment || die "$name lacks the push entitlement"
  fi
done

if [[ "$MODE" == release && "$UPLOAD" == 0 ]]; then
  step "signed archive passed: $BUNDLE_ID version $VERSION build $BUILD_NUMBER; not uploaded; output in $OUT"
  exit 0
fi

if [[ "$MODE" == check ]]; then
  step "check passed: $BUNDLE_ID version $VERSION build $BUILD_NUMBER, extensions: \
$(find "$APP_BUNDLE/PlugIns" -maxdepth 1 -name '*.appex' -exec basename {} \; | tr '\n' ' '); output in $OUT"
  exit 0
fi

cat > "$OUT/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>testFlightInternalTestingOnly</key><true/>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
</dict>
</plist>
PLIST

step "exporting and uploading to App Store Connect (internal TestFlight only)"
run xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$OUT/ExportOptions.plist" \
  -exportPath "$OUT/export" "${AUTH[@]}"

UPLOADED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
REFRESH_BY="$(date -u -v+60d +%Y-%m-%d)"
EXPIRES="$(date -u -v+90d +%Y-%m-%d)"

cat > "$OUT/release.json" <<JSON
{
  "app": "$APP",
  "bundleId": "$BUNDLE_ID",
  "version": "$VERSION",
  "build": "$BUILD_NUMBER",
  "commit": "$COMMIT",
  "jsSourceMap": "main.jsbundle.map.gz",
  "uploadedAt": "$UPLOADED",
  "refreshBy": "$REFRESH_BY",
  "expiresAround": "$EXPIRES",
  "distribution": "internal TestFlight only"
}
JSON
[[ -f "$OUT_ROOT/releases.tsv" ]] || printf 'uploadedAt\tapp\tversion\tbuild\tcommit\trefreshBy\texpiresAround\n' > "$OUT_ROOT/releases.tsv"
printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$UPLOADED" "$APP" "$VERSION" "$BUILD_NUMBER" "$COMMIT" "$REFRESH_BY" "$EXPIRES" >> "$OUT_ROOT/releases.tsv"

step "uploaded $BUNDLE_ID $VERSION ($BUILD_NUMBER) from $COMMIT"
echo "App Store Connect now processes it (usually minutes); internal testers get it from TestFlight."
echo "Ship a fresh build by $REFRESH_BY; this one expires around $EXPIRES."
echo "Release record: $OUT/release.json"
