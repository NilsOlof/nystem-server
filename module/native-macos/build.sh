#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
root="$(cd ../.. && pwd)"
name="$(plutil -extract name raw ../nystemServer/html/manifest.json)"
app="$root/files/build/native-macos/$name.app"
mkdir -p "$root/files/temp"
scratch="$(mktemp -d "$root/files/temp/nystem-icon.XXXXXX")"
trap 'rm -r "$scratch"' EXIT
iconset="$scratch/Logo.iconset"
composer="$scratch/AppIcon.icon"
mkdir -p "$iconset" "$composer/Assets" "$scratch/catalog"
cp Resources/AppIcon.json "$composer/icon.json"
mkdir -p "$app/Contents/"{MacOS,Resources}
node -e '
const sharp = require("sharp");
const { writeFileSync } = require("node:fs");
const [logo, directory, resources, composer] = process.argv.slice(1);
const iconsByName = require("../../core/style/allicons.json");
writeFileSync(resources + "/file-icons.js", "window.fileIcons = " + JSON.stringify(Object.fromEntries(
  ["arrow-down", "arrow-up", "brands-apple", "brands-google", "brands-microsoft", "building", "calculator", "chevron-right",
   "cloud", "eject", "file", "folder", "gear", "hard-drive", "house", "images", "sliders", "thumbtack", "trash"]
    .map((name) => [name, iconsByName[name].split("|")]),
)) + ";");
const icons = [16, 32, 128, 256, 512].flatMap((size) =>
  [1, 2].map((scale) =>
    sharp(logo, { density: 288 })
      .resize(size * scale, size * scale, { fit: "contain", background: "#00000000" })
      .png()
      .toFile(directory + "/icon_" + size + "x" + size + (scale === 2 ? "@2x" : "") + ".png"),
  ),
);
icons.push(sharp(logo, { density: 288 })
  .resize(824, 824, { fit: "contain", background: "#00000000" })
  .extend({ top: 100, bottom: 100, left: 100, right: 100, background: "#00000000" })
  .png()
  .toFile(composer + "/Assets/Nystem.png"));
for (const provider of ["claude", "openai"]) {
  icons.push(sharp("Resources/" + provider + ".svg").resize(36, 36).png().toFile(resources + "/" + provider + ".png"));
}
Promise.all(icons).catch((error) => { console.error(error); process.exitCode = 1; });
' "$root/files/image/original/logo2.svg" "$iconset" "$app/Contents/Resources" "$composer"
xcrun actool --compile "$scratch/catalog" --platform macosx --minimum-deployment-target 13.0 \
  --app-icon AppIcon --output-partial-info-plist "$scratch/icon-info.plist" "$composer"
cp "$scratch/catalog/Assets.car" "$app/Contents/Resources/"
swiftc -O -target "$(uname -m)-apple-macos13.0" Sources/*.swift -o "$app/Contents/MacOS/Nystem"
cp Resources/Info.plist "$app/Contents/Info.plist"
plutil -insert CFBundleName -string "$name" "$app/Contents/Info.plist"
plutil -insert CFBundleDisplayName -string "$name" "$app/Contents/Info.plist"
iconutil -c icns -o "$app/Contents/Resources/Logo.icns" "$iconset"
cp "$iconset/icon_32x32@2x.png" "$app/Contents/Resources/logo.png"
cp "$iconset/icon_512x512.png" "$app/Contents/Resources/dock-logo.png"
cp Web/* "$app/Contents/Resources/"
cp Resources/claude-reset-credits.cjs "$app/Contents/Resources/"
codesign --force --sign "${NYSTEM_APP_SIGN_IDENTITY:-Apple Development}" --identifier se.nisse.nystem-mac "$app"
codesign --verify --strict "$app"
printf '%s\n' "$app"
