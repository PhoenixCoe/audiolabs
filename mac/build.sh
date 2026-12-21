#!/bin/sh
# Builds mac/build/Room.app. Needs a Mac with Apple's command line tools and Node.
set -e
cd "$(dirname "$0")/.."
npm run single
APP=mac/build/Room.app
rm -rf mac/build
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" mac/build/Room.iconset
swiftc -O -swift-version 5 -target arm64-apple-macos14.0 mac/main.swift -o "$APP/Contents/MacOS/Room"
cp mac/Info.plist "$APP/Contents/Info.plist"
cp dist/room.html "$APP/Contents/Resources/room.html"
for size in 16 32 128 256 512; do
  sips -z $size $size mac/icon.png --out "mac/build/Room.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) mac/icon.png --out "mac/build/Room.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns mac/build/Room.iconset -o "$APP/Contents/Resources/Room.icns"
# Signed without a developer account: enough for the Mac to run it and to ask about AirPods motion.
codesign --force --sign - "$APP"
(cd mac/build && ditto -c -k --keepParent Room.app Room-mac.zip)
echo "Built $APP and mac/build/Room-mac.zip"
