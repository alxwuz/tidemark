# Builds Tidemark and its installer on Windows. Needs Blood, LLVM, the MSVC
# build tools, Node, pnpm and NSIS.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location $PSScriptRoot
$version = (Select-String -Path package.blood -Pattern '^\s*version: "(.*)"').Matches[0].Groups[1].Value
if (Test-Path out) { Remove-Item -Recurse -Force out }
$app = 'out\Tidemark'
New-Item -ItemType Directory "$app\resources\engine" | Out-Null

Push-Location ..
pnpm exec vite build --mode blood --outDir src-blood/dist --emptyOutDir
Pop-Location
blood build tidemark.app.main --release -o "$app\tidemark.exe"

Copy-Item -Recurse dist "$app\resources\page"
foreach ($f in 'player.html', 'wallpaper_bridge.js', 'scene_shaders.js', 'scene_particles.js', 'scene_player.js') {
  Copy-Item "..\src-tauri\src\$f" "$app\resources\engine\"
}
$nsis = (Get-Command makensis -ErrorAction SilentlyContinue).Source
if (-not $nsis) { $nsis = "${env:ProgramFiles(x86)}\NSIS\makensis.exe" }
& $nsis /V2 "/DVERSION=$version" shell\install.nsi
