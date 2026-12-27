#!/bin/bash
set -euo pipefail
umask 077
source_root="$(cd "$(dirname "$0")/../.." && pwd -P)"
cd "$source_root"
if [[ $# -ne 2 ]]; then
  printf '%s\n' 'Usage: packaging/macos/build.sh OUTPUT_DIRECTORY NODE_LICENSE_FILE' >&2
  exit 2
fi
mkdir -p "$1"
output="$(cd "$1" && pwd -P)"
runtime_notice="$(realpath "$2")"
test -s "$runtime_notice"
node_bin="$(node -p process.execPath)"
node_version="$(node -p process.version)"
node_arch="$(node -p process.arch)"
[[ "$(uname -s)" == Darwin && "$node_version" == v24.* ]]
test -d node_modules
test -d apps/repository/node_modules
npm run build
stage="$(mktemp -d "${TMPDIR:-/tmp}/semantic-studio-release.XXXXXX")"
trap 'if [[ -n "${stage:-}" && -d "$stage" ]]; then /bin/rm -rf -- "$stage"; fi' EXIT
app="$stage/Semantic Studio.app"
resources="$app/Contents/Resources"
runtime="$resources/runtime"
mkdir -p "$app/Contents/MacOS" "$runtime/apps/repository" "$runtime/extensions/vscode" "$resources/notices"
# Resource allowlist keeps local editor state, Git history, invitations and databases out.
for entry in dist generated node_modules scripts server src schema micro-apps experiments demos vite.config.ts package.json package-lock.json tsconfig.json benchmarks; do
  if [[ -e "$entry" ]]; then
    /usr/bin/rsync -a --exclude=.DS_Store --exclude='.env' --exclude='.env.*' --exclude='*.sqlite*' --exclude='*.db' --exclude='*.log' "$entry" "$runtime/"
  fi
done
for entry in lib public node_modules team-server.mjs package.json package-lock.json; do
  /usr/bin/rsync -a --exclude=.DS_Store --exclude='.env' --exclude='.env.*' --exclude='*.sqlite*' --exclude='*.db' "apps/repository/$entry" "$runtime/apps/repository/"
done
cp extensions/vscode/studio-client.cjs "$runtime/extensions/vscode/"
cp "$node_bin" "$resources/node"
cp "$runtime_notice" "$resources/notices/Node-LICENSE"
cp docs/PACKAGING.md "$resources/README.md"
cp NOTICE "$resources/notices/Studio-NOTICE"
/usr/bin/swiftc -O -module-cache-path "$stage/swift-cache" packaging/macos/Launcher.swift -framework AppKit -o "$app/Contents/MacOS/Semantic Studio"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>com.chinmaya301.semantic-studio</string>
  <key>CFBundleName</key><string>Semantic Studio</string>
  <key>CFBundleDisplayName</key><string>Semantic Studio</string>
  <key>CFBundleExecutable</key><string>Semantic Studio</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.5</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
/usr/bin/plutil -lint "$app/Contents/Info.plist"
# Sign entitlements-free for local testing. Distribution still needs notarization.
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
zip="$output/Semantic-Studio-macOS-$node_arch.zip"
/usr/bin/ditto -c -k --keepParent "$app" "$zip"
printf '%s\n' "$zip"
