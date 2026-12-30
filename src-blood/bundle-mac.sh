#!/bin/sh
# Builds Tidemark.app and a .dmg on a Mac. Needs Blood, Node and pnpm.
set -eu
cd "$(dirname "$0")"
version=$(sed -n 's/^ *version: "\(.*\)"/\1/p' package.blood)
app=out/Tidemark.app
rm -rf out
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/engine"

(cd .. && pnpm exec vite build --mode blood --outDir src-blood/dist --emptyOutDir)
blood build tidemark.app.main --release -o "$app/Contents/MacOS/tidemark"

cp -R dist "$app/Contents/Resources/page"
for f in player.html wallpaper_bridge.js scene_shaders.js scene_particles.js scene_player.js; do
  cp "../src-tauri/src/$f" "$app/Contents/Resources/engine/"
done
cp ../src-tauri/icons/icon.icns "$app/Contents/Resources/"
sed "s/VERSION/$version/" shell/Info.plist > "$app/Contents/Info.plist"

# Signed for this Mac only, as there is no Apple developer account.
codesign --force --sign - "$app"
mkdir out/disk
cp -R "$app" out/disk/
ln -s /Applications out/disk/Applications
hdiutil create -volname Tidemark -srcfolder out/disk -ov -format UDZO "out/Tidemark_${version}_aarch64.dmg"
rm -rf out/disk
