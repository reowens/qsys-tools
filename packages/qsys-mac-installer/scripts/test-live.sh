#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Robert Owens
# Open real designs in a real Designer and check that they load, close and leave nothing behind.
#
# Needs a Mac with someone logged in at the screen, and works over SSH to it. Designer windows
# appear on that screen. The test builds this checkout's launcher and menu shim under another
# name, bundle ID and data folder, so an installed Q-SYS Designer is never touched.
#
#   scripts/test-live.sh setup <Designer installer .exe>   once: provision the test copy
#   scripts/test-live.sh run <design.qsys>                 each time: pass or fail for every case
#   scripts/test-live.sh remove                            delete the test copy
#
# QSYS_RES   an installer app's Contents/Resources, for setup. Default: app/Resources here.
# QSYS_LIVE  where the test copy lives. Default: ~/.qsys-mac-live-test.
#
# It opens files with `open`. It cannot click, so check the Dock by eye.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIVE="${QSYS_LIVE:-$HOME/.qsys-mac-live-test}"
DATA="$LIVE/data"
WINE_BIN="$DATA/Wine Staging.app/Contents/Resources/wine/bin"
APP="$LIVE/Q-SYS Live Test.app"
TITLES="$LIVE/titles.log"
LABEL=io.github.reowens.qsys-live-test
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

say() { printf '\033[1;36m[live]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[live] ERROR:\033[0m %s\n' "$*" >&2; exit 1; }

# Wine needs the desktop session to open windows, which a plain SSH command does not have.
in_desktop_session() {   # $1 = log file, then the command
  local log="$1"; shift
  python3 - "$LIVE/$LABEL.plist" "$LABEL" "$log" "$@" <<'PY'
import os, plistlib, sys
path, label, log, *command = sys.argv[1:]
names = [n for n in os.environ if n.startswith(("QSYS_", "WINE", "DOTNET_", "LIBGL_")) or n in ("WRAP_HOME", "CACHE", "PATH", "HOME", "LANG", "TMPDIR")]
env = {n: os.environ[n] for n in names}
if "LIVE_INSERT" in os.environ: env["DYLD_INSERT_LIBRARIES"] = os.environ["LIVE_INSERT"]
with open(path, "wb") as f:
    plistlib.dump({"Label": label, "ProgramArguments": command, "EnvironmentVariables": env, "RunAtLoad": True,
                   "ProcessType": "Interactive", "StandardOutPath": log, "StandardErrorPath": log}, f)
PY
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$LIVE/$LABEL.plist"
}

need_desktop() {
  [ "$(uname -s)" = Darwin ] || die "macOS only."
  [ "$(stat -f%Su /dev/console)" = "$(id -un)" ] || die "log in at this Mac's screen first."
}

setup() {
  local installer="$1" res="${QSYS_RES:-$ROOT/app/Resources}" i
  need_desktop
  [ -f "$installer" ] || die "installer not found: $installer"
  [ -d "$res/bin" ] && [ -d "$res/cache" ] || die "no bin and cache in $res. Run scripts/bundle-deps.sh, or set QSYS_RES."
  [ ! -f "$DATA/.provisioned" ] || die "already set up in $LIVE. Run remove first."
  mkdir -p "$LIVE"; chmod 700 "$LIVE"
  installer="$(cd "$(dirname "$installer")" && pwd)/$(basename "$installer")"; res="$(cd "$res" && pwd)"
  rm -f "$LIVE/setup.done" "$LIVE/setup.log"
  say "provisioning into $LIVE (log: $LIVE/setup.log)"
  WRAP_HOME="$DATA" CACHE="$res/cache" QSYS_PREBUILT_ICONPAD="$res/bin/iconpad" \
  QSYS_PREPATCHED_LOADER="$res/bin/wine-loader-prepatched" QSYS_PREBUILT_APPMENU="$res/bin/appmenu.dylib" \
  PATH="$res/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    in_desktop_session "$LIVE/setup.log" /bin/bash -c '/bin/bash "$1" "$2"; echo $? > "$3"' _ "$ROOT/provision.sh" "$installer" "$LIVE/setup.done"
  for ((i = 0; i < 1200; i++)); do [ -s "$LIVE/setup.done" ] && break; sleep 0.5; done
  [ "$(cat "$LIVE/setup.done" 2>/dev/null)" = 0 ] || { tail -5 "$LIVE/setup.log" >&2; die "provisioning failed."; }
  say "ready."
}

build() {
  local src="$LIVE/src" plist="$APP/Contents/Info.plist" key
  rm -rf "$src" "$APP"; mkdir -p "$src" "$APP/Contents/MacOS" "$APP/Contents/Resources"
  cp "$ROOT/app/Sources/Shared/"*.swift "$ROOT/app/Sources/Launcher/main.swift" "$src/"
  # Point the launcher at the test copy. Stop if any of these lines has changed: an unisolated
  # build would use the real installation.
  python3 - "$src/DataDir.swift" "$DATA" "$LIVE" <<'PY'
import json, sys
path, data, live = sys.argv[1:]
source = open(path, encoding="utf-8").read()
for old, new in [
    ('''FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/Q-SYS Designer", isDirectory: true)
        .path''', json.dumps(data, ensure_ascii=False)),
    ('''FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/Q-SYS Designer/wine.log").path''', json.dumps(live + "/wine.log", ensure_ascii=False)),
    ('env["DYLD_INSERT_LIBRARIES"] = shim', 'env["DYLD_INSERT_LIBRARIES"] = shim + ":" + root + "/titles.dylib"\n            env["QSYS_TITLE_LOG"] = ' + json.dumps(live + "/titles.log", ensure_ascii=False)),
]:
    if source.count(old) != 1: sys.exit(f"cannot isolate the test build, this has changed in DataDir.swift: {old}")
    source = source.replace(old, new)
if "Library/" in "".join(l for l in source.splitlines() if not l.strip().startswith("//")): sys.exit("cannot isolate the test build: DataDir.swift still names a Library folder")
open(path, "w", encoding="utf-8").write(source)
PY
  swiftc -O "$src/"*.swift -o "$APP/Contents/MacOS/launcher" & local swift=$!
  swiftc "$ROOT/scripts/live/quit.swift" -o "$LIVE/quit" & local quit=$!
  clang -arch x86_64 -arch arm64 -dynamiclib -framework Cocoa -fobjc-arc -mmacosx-version-min=11.0 -o "$DATA/appmenu.dylib" "$ROOT/lib/appmenu.m"
  clang -arch x86_64 -arch arm64 -dynamiclib -framework Cocoa -fobjc-arc -mmacosx-version-min=11.0 -o "$DATA/titles.dylib" "$ROOT/scripts/live/titles.m"
  wait "$swift" && wait "$quit" || die "the launcher did not build"
  codesign --force -s - "$DATA/appmenu.dylib" "$DATA/titles.dylib" 2>/dev/null
  cp "$ROOT/app/Launcher-Info.plist" "$plist"
  for key in "CFBundleDisplayName Q-SYS Live Test" "CFBundleName Q-SYS Live Test" "CFBundleExecutable launcher" "CFBundleIdentifier $LABEL"; do
    /usr/libexec/PlistBuddy -c "Set :$key" "$plist"
  done
  [ ! -f "$DATA/QSYSDesigner.icns" ] || cp "$DATA/QSYSDesigner.icns" "$APP/Contents/Resources/AppIcon.icns"
  codesign --force -s - --entitlements "$ROOT/app/QSYSDesigner.entitlements" "$APP" 2>/dev/null
  codesign --verify --strict "$APP" || die "the test app's signature is broken"
}

# --- what is running, for this test copy only ---
processes() { ps -axww -o pid=,command= | awk -v live="$LIVE/" '{ pid = $1; sub(/^ *[0-9]+ /, "") } index($0, live) == 1 { print pid, $0 }'; }
designers() { processes | grep -i 'Q-Sys Designer\.exe' | grep -v BrowserSubprocess | awk '{print $1}' || true; }
has_title() { awk -F'\t' -v t="$1 - Q-SYS Designer" 'index($2, t) == 1 {found = 1} END {exit !found}' "$TITLES"; }
until_ok() { local tries=$(( $1 * 4 )) i; shift; for ((i = 0; i < tries; i++)); do "$@" && return 0; sleep 0.25; done; return 1; }
no_designers() { [ -z "$(designers)" ]; }
nothing_left() { [ -z "$(processes)" ]; }
only() { [ "$(designers)" = "$1" ]; }
quit() { # shellcheck disable=SC2046
  "$LIVE/quit" $(designers); }
forget() { : > "$TITLES"; }
loads() { until_ok "${2:-90}" has_title "$1"; }

FAILED=0; CASE_START=0
begin() { CASE="$1"; CASE_START=$SECONDS; }
result() { if [ "$1" = 0 ]; then say "  pass  $CASE ($((SECONDS - CASE_START)) s)"; else say "  FAIL  $CASE ($((SECONDS - CASE_START)) s)"; FAILED=$((FAILED + 1)); fi; }
check() { begin "$1"; shift; if "$@"; then result 0; else result 1; fi; }

cleanup() {
  quit 2>/dev/null || true
  until_ok 15 nothing_left || { WINEPREFIX="$DATA/prefix" "$WINE_BIN/wineserver" -k 2>/dev/null || true; processes | awk '{print $1}' | xargs kill 2>/dev/null || true; }
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  "$LSREGISTER" -u "$APP" >/dev/null 2>&1 || true
}

quick_opens() {
  open -a "$APP" "$D/a.qsys"; open -a "$APP" "$D/b spaces é.qsys"; sleep 1; open -a "$APP" "$D/c.qsys"
  loads a && loads "b spaces é" && loads c
}
running_open() { open -a "$APP" "$D/d.qsys"; loads d; }
reopen_after_close() {
  quit; until_ok 30 no_designers || return 1
  forget; open -a "$APP" "$D/a.qsys"
  loads a && sleep 2 && [ -n "$(designers)" ]
}
helper_passes_on() {
  # A Designer from File > Open is not registered with macOS. Once the registered one has closed,
  # the reaper receives opened files.
  local first unregistered exe
  first="$(designers)"
  exe="$(find "$DATA/prefix/drive_c" -iname 'Q-Sys Designer.exe' -print -quit)"
  forget
  WINEPREFIX="$DATA/prefix" WINELOADER="$WINE_BIN/wine" WINEDEBUG=fixme-all,err-all DOTNET_EnableWriteXorExecute=0 \
  DOTNET_ROOT='C:\Program Files\dotnet' DOTNET_ROOT_X64='C:\Program Files\dotnet' \
  LIBGL_ALWAYS_SOFTWARE=1 WINEDLLOVERRIDES='mshtml=d;mountmgr.sys=d' QSYS_MENU_NAME="Q-SYS Designer" \
  QSYS_LAUNCHER_APP="$APP" QSYS_TITLE_LOG="$TITLES" LIVE_INSERT="$DATA/appmenu.dylib:$DATA/titles.dylib" \
    in_desktop_session "$LIVE/wine-direct.log" "$WINE_BIN/wine" "$exe" "Z:${D//\//\\}\\b spaces é.qsys"
  loads "b spaces é" || return 1
  unregistered="$(designers | grep -vxF "$first")"
  # shellcheck disable=SC2086
  "$LIVE/quit" $first
  until_ok 30 only "$unregistered" || return 1
  sleep 2   # the reaper takes over the registration
  open -a "$APP" "$D/c.qsys" && loads c
}
missing_file() {
  local pid
  open -n -a "$APP" --args --hand-off "$D/missing.qsys"; sleep 2
  pid="$(processes | grep -F -- '--hand-off' | grep -F missing.qsys | awk '{print $1}')"
  [ -n "$pid" ] || return 1   # still there: showing its error window, not Designer
  kill "$pid"
}
plain_launch() { forget; open "$APP"; loads untitled; }
close_all() { quit; until_ok 45 nothing_left; }
designs_unchanged() { local f; for f in "$D/"*.qsys; do cmp -s "$1" "$f" || return 1; done; }

run() {
  local design="$1"
  need_desktop
  export DOTNET_ROOT=/nonexistent/dotnet DOTNET_ROOT_X64=/nonexistent/dotnet   # `open` passes these on; the launcher must not
  [ -f "$design" ] || die "design not found: $design"
  [ -f "$DATA/.provisioned" ] || die "run setup first."
  mkdir "$LIVE/lock" 2>/dev/null || die "another run is using $LIVE (remove $LIVE/lock if not)."
  trap 'cleanup; rmdir "$LIVE/lock" 2>/dev/null || true' EXIT
  trap 'exit 130' INT TERM HUP
  nothing_left || cleanup
  say "building this checkout's launcher"
  build
  D="$LIVE/designs"; rm -rf "$D"; mkdir -p "$D"; forget
  local name; for name in a "b spaces é" c d; do cp "$design" "$D/$name.qsys"; done
  "$LSREGISTER" -f "$APP"
  say "opening designs (Designer windows will appear on this Mac)"
  check "3 designs opened in quick succession, Designer closed" quick_opens
  check "another design while Designer runs" running_open
  check "a missing file shows an error" missing_file
  check "a design opened just after the last one closes" reopen_after_close
  check "a design when only a File > Open Designer is left" helper_passes_on
  check "closing every design leaves nothing running" close_all
  check "a launch with no design" plain_launch
  check "closing it leaves nothing running" close_all
  check "the design files are unchanged" designs_unchanged "$design"
  [ "$FAILED" = 0 ] || die "$FAILED failed. Logs are in $LIVE."
  say "all passed in $SECONDS s"
}

remove() {
  [ -d "$LIVE" ] || { say "nothing to remove."; return; }
  [ -e "$LIVE/setup.log" ] && [ -d "$DATA" ] || die "$LIVE does not look like a live test folder."
  cleanup
  "$LSREGISTER" -u "$DATA/Wine Staging.app" >/dev/null 2>&1 || true
  rm -rf "$LIVE"; say "removed $LIVE"
}

case "${1:-}:$#" in
  setup:2|run:2) "$1" "$2" ;;
  remove:1) remove ;;
  *) sed -n '5,18p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
esac
