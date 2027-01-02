# Installs the packaged app, opens it and checks the parts only Windows has.
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\out"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Win -Name Api -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, System.UIntPtr e);'
$data = "$env:APPDATA\com.tidemark.desktop\tidemark.db"
$script:bad = 0
function Saved { python -c "import sqlite3,sys; r=sqlite3.connect(sys.argv[1]).execute('select value from kv where key=\'timer\'').fetchone(); print(r)" $data }
function Expect($name, $ok, $got) { if ($ok) { "ok: $name" } else { "FAILED: ${name}: $got"; $script:bad = 1 } }
function Picture($name) {
  $size = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object Drawing.Bitmap $size.Width, $size.Height
  [Drawing.Graphics]::FromImage($image).CopyFromScreen($size.Location, [Drawing.Point]::Empty, $size.Size)
  $image.Save("$PWD\$name.png")
}
function Shortcut {
  foreach ($k in 17, 18, 32) { [Win.Api]::keybd_event($k, 0, 0, [UIntPtr]::Zero) }
  foreach ($k in 32, 18, 17) { [Win.Api]::keybd_event($k, 0, 2, [UIntPtr]::Zero) }
  Start-Sleep 3
}

Start-Process (Get-Item *-setup.exe).FullName /S -Wait
$exe = "$env:LOCALAPPDATA\Tidemark\tidemark.exe"
Expect 'the installer works' (Test-Path $exe) $exe
$app = Start-Process $exe -PassThru
Start-Sleep 20
$app.Refresh()
Picture start
Expect 'the app stays open' (-not $app.HasExited) $app.ExitCode
Expect 'its window is there' ($app.MainWindowTitle -eq 'Tidemark') $app.MainWindowTitle
Shortcut
Picture running
Shortcut
$second = Start-Process $exe -PassThru
Start-Sleep 3
Expect 'a second start only shows the first' $second.HasExited 'still open'
$app.CloseMainWindow() | Out-Null
Start-Sleep 4
Expect 'closing the window ends the app' $app.HasExited 'still open'
# The app keeps its database to itself while it is open.
$s = Saved
Expect 'the shortcut started and paused the timer' ($s -match '"paused"' -and $s -notmatch '"left_ms":1500000') $s
exit $script:bad
