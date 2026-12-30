#!/bin/sh
# Opens the packaged app and checks the parts only a Mac has.
set -eu
cd "$(dirname "$0")/out"
data="$HOME/Library/Application Support/com.tidemark.desktop"
saved() { sqlite3 "$data/tidemark.db" "select value from kv where key='$1'"; }
expect() { case "$2" in *"$3"*) echo "ok: $1";; *) echo "FAILED: $1: $2"; bad=1;; esac; }
bad=0

open Tidemark.app
sleep 12
screencapture -x start.png
expect "the app stays open" "$(pgrep -x tidemark || echo none)" "$(pgrep -x tidemark || echo x)"
expect "its window is on the screen" "$(osascript -e 'tell application "System Events" to get name of windows of process "tidemark"' 2>&1)" Tidemark

# The menu bar item starts the timer, and the shortcut pauses it.
osascript -e 'tell application "System Events" to tell process "tidemark" to click menu bar item 1 of menu bar 2' \
  -e 'delay 1' \
  -e 'tell application "System Events" to tell process "tidemark" to click menu item "Start" of menu 1 of menu bar item 1 of menu bar 2' 2>&1 || true
sleep 3
expect "the menu bar starts the timer" "$(saved timer)" '"running"'
screencapture -x running.png
osascript -e 'tell application "System Events" to key code 49 using {command down, option down}' 2>&1 || true
sleep 2
expect "the shortcut pauses it" "$(saved timer)" '"paused"'

osascript -e 'tell application "System Events" to tell process "tidemark" to click menu item "Enter Full Screen" of menu 1 of menu bar item "Window" of menu bar 1' 2>&1 || true
sleep 4
screencapture -x full.png

osascript -e 'tell application "Tidemark" to quit' 2>&1 || true
sleep 3
expect "quit ends the app" "$(pgrep -x tidemark || echo gone)" gone
sqlite3 "$data/tidemark.db" "select key, value from kv; pragma integrity_check" > database.txt
log show --last 3m --predicate 'process == "tidemark"' --style compact 2>/dev/null | grep -iE "error|fault" | tail -40 > log.txt || true
exit $bad
