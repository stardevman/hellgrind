#!/bin/bash
# Hell Grind Mac uygulamasını (Docker'sız tam paket) ve DMG'sini derler. Apple silikonlu macOS gerekir.
#   ./mac/build.sh               → çalışma ortamını derler (mac/native/build_runtime.sh), uygulamayı ve DMG'yi kurar
#   SKIP_RUNTIME=1 ./mac/build.sh → mevcut mac/build/runtime ile yalnızca uygulamayı ve DMG'yi yeniden kurar
# Çıktı: mac/dist/Hellgrind-<sürüm>.dmg. .env asla pakete girmez; uygulama ilk açılışta ücretsiz modla oluşturur.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
BUILD="$ROOT/mac/build"
OUT="$ROOT/mac/dist"
APP="$BUILD/Hell Grind.app"

[ "${SKIP_RUNTIME:-0}" = 1 ] || ./mac/native/build_runtime.sh
[ -x "$BUILD/runtime/python/bin/python3" ] || { echo "Çalışma ortamı yok: mac/build/runtime" >&2; exit 1; }
rm -rf "$APP" "$OUT" "$BUILD/AppIcon.iconset" "$BUILD/dmg"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$OUT"

COUNT=$(git rev-list --count HEAD)
VERSION="2.0.$COUNT"

echo "› Swift derleniyor (arm64)"
swiftc -O -target arm64-apple-macos13.0 -framework AppKit -framework WebKit \
  -o "$APP/Contents/MacOS/Hellgrind" mac/Sources/main.swift

echo "› Info.plist ve simge"
sed -e "s/__VERSION__/$VERSION/" -e "s/__BUILD__/$COUNT/" mac/Resources/Info.plist > "$APP/Contents/Info.plist"
ICONSET="$BUILD/AppIcon.iconset"
mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s mac/Resources/icon.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) mac/Resources/icon.png --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

echo "› Çalışma ortamı uygulamaya kopyalanıyor"
ditto "$BUILD/runtime" "$APP/Contents/Resources/runtime"
git rev-parse --short HEAD > "$APP/Contents/Resources/runtime/VERSION"
test ! -e "$APP/Contents/Resources/runtime/.env" || { echo "HATA: .env pakete girmemeli" >&2; exit 1; }

echo "› İmzalanıyor (ad-hoc; Apple Developer hesabı olmadan)"
# Apple silikonunda her Mach-O imzalı olmalı; önce iç dosyalar, en son uygulama.
find "$APP/Contents/Resources/runtime" -type f \( -perm -u+x -o -name '*.so' -o -name '*.dylib' \) -print0 \
  | xargs -0 file | grep -E 'Mach-O' | cut -d: -f1 | tr '\n' '\0' \
  | xargs -0 -n 50 -P "$(sysctl -n hw.ncpu)" codesign --force --sign - --timestamp=none 2>&1 | grep -v "replacing existing" || true
codesign --force --sign - --timestamp=none "$APP"
codesign --verify --strict "$APP"

echo "› DMG oluşturuluyor"
DMGSRC="$BUILD/dmg"
mkdir -p "$DMGSRC"
ditto "$APP" "$DMGSRC/Hell Grind.app"
ln -s /Applications "$DMGSRC/Applications"
cp mac/KURULUM.txt "$DMGSRC/Önce oku.txt"
hdiutil create -volname "Hell Grind" -srcfolder "$DMGSRC" -ov -format ULFO "$OUT/Hellgrind-$VERSION.dmg" >/dev/null
rm -rf "$DMGSRC"
du -h "$OUT/Hellgrind-$VERSION.dmg"
echo "✓ $OUT/Hellgrind-$VERSION.dmg"
