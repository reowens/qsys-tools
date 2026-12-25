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
#   scripts/test-live.sh multi <design.qsys> [group]...    longer, for several designs at once. Groups:
#                                                          crash orders reopen edit emulate recent. Default: all
#   scripts/test-live.sh remove                            delete the test copy
#
# QSYS_RES   an installer app's Contents/Resources, for setup. Default: app/Resources here.
# QSYS_LIVE  where the test copy lives. Default: ~/.qsys-mac-live-test.
#
# It opens files with `open`. The edit, emulate and recent groups type into Designer with a Windows
# program run in the same Wine (scripts/live/drive.c), so they need mingw-w64, and nobody should use
# the keyboard or mouse meanwhile. It cannot click the Dock, so check that by eye.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIVE="${QSYS_LIVE:-$HOME/.qsys-mac-live-test}"
DATA="$LIVE/data"
WINE_BIN="$DATA/Wine Staging.app/Contents/Resources/wine/bin"
APP="$LIVE/Q-SYS Live Test.app"
TITLES="$LIVE/titles.log"
LABEL=io.github.reowens.qsys-live-test
JOB="$LABEL"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

say() { printf '\033[1;36m[live]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[live] ERROR:\033[0m %s\n' "$*" >&2; exit 1; }

# Wine needs the desktop session to open windows, which a plain SSH command does not have.
in_desktop_session() {   # $1 = log file, then the command
  local log="$1"; shift
  python3 - "$LIVE/$JOB.plist" "$JOB" "$log" "$@" <<'PY'
import os, plistlib, sys
path, label, log, *command = sys.argv[1:]
names = [n for n in os.environ if n.startswith(("QSYS_", "WINE", "DOTNET_", "LIBGL_")) or n in ("WRAP_HOME", "CACHE", "PATH", "HOME", "LANG", "TMPDIR")]
env = {n: os.environ[n] for n in names}
if "LIVE_INSERT" in os.environ: env["DYLD_INSERT_LIBRARIES"] = os.environ["LIVE_INSERT"]
with open(path, "wb") as f:
    plistlib.dump({"Label": label, "ProgramArguments": command, "EnvironmentVariables": env, "RunAtLoad": True,
                   "ProcessType": "Interactive", "StandardOutPath": log, "StandardErrorPath": log}, f)
PY
  launchctl bootout "gui/$(id -u)/$JOB" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$LIVE/$JOB.plist"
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
owned() {
  [ "$LIVE/owned" -nt "$ROOT/scripts/live/owned.c" ] || clang -O2 -o "$LIVE/owned" "$ROOT/scripts/live/owned.c"
  "$LIVE/owned" "$DATA" "$APP" | tr '\n' ' '
}
processes() {   # process ID, then command line
  ps -axww -o pid=,command= | awk -v pids="$(owned)" 'BEGIN { n = split(pids, p, " "); for (i = 1; i <= n; i++) ours[p[i]] = 1 }
    { pid = $1; sub(/^ *[0-9]+ /, "") } pid in ours { print pid, $0 }'
}
designers() { processes | grep -i 'Q-Sys Designer\.exe' | grep -v BrowserSubprocess | awk '{print $1}' || true; }
has_title() { awk -F'\t' -v t="$1 - Q-SYS Designer" 'index($2, t) == 1 {found = 1} END {exit !found}' "$TITLES"; }
until_ok() { local tries=$(( $1 * 4 )) i; shift; for ((i = 0; i < tries; i++)); do "$@" && return 0; sleep 0.25; done; return 1; }
no_designers() { [ -z "$(designers)" ]; }
nothing_left() { [ -z "$(processes)" ]; }
only() { [ "$(designers)" = "$1" ]; }
quit() { # shellcheck disable=SC2046
  "$LIVE/quit" $(designers); }
forget() { : > "$TITLES"; rm -rf "$TITLES.now"; mkdir -p "$TITLES.now"; }
loads() { until_ok "${2:-90}" has_title "$1"; }

FAILED=0; CASE_START=0
begin() { CASE="$1"; CASE_START=$SECONDS; }
result() { if [ "$1" = 0 ]; then say "  pass  $CASE ($((SECONDS - CASE_START)) s)"; else say "  FAIL  $CASE ($((SECONDS - CASE_START)) s)"; FAILED=$((FAILED + 1)); fi; }
check() { begin "$1"; shift; if "$@"; then result 0; else result 1; fi; }

stop_all() {
  nothing_left && return
  quit 2>/dev/null || true
  until_ok 15 nothing_left && return
  WINEPREFIX="$DATA/prefix" "$WINE_BIN/wineserver" -k 2>/dev/null || true
  local signal
  for signal in TERM KILL; do
    processes | awk '{print $1}' | xargs kill -s "$signal" 2>/dev/null || true
    until_ok 5 nothing_left && return
  done
}
cleanup() {
  stop_all
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootout "gui/$(id -u)/$LABEL.drive" 2>/dev/null || true
  "$LSREGISTER" -u "$APP" >/dev/null 2>&1 || true
}
in_wine() {   # the launcher's environment (designerEnv in DataDir.swift), then the command
  WINEPREFIX="$DATA/prefix" WINELOADER="$WINE_BIN/wine" WINEDEBUG=fixme-all,err-all DOTNET_EnableWriteXorExecute=0 \
  DOTNET_ROOT='C:\Program Files\dotnet' DOTNET_ROOT_X64='C:\Program Files\dotnet' \
  LIBGL_ALWAYS_SOFTWARE=1 WINEDLLOVERRIDES='mshtml=d;mountmgr.sys=d' "$@"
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
  QSYS_MENU_NAME="Q-SYS Designer" QSYS_LAUNCHER_APP="$APP" QSYS_TITLE_LOG="$TITLES" \
  LIVE_INSERT="$DATA/appmenu.dylib:$DATA/titles.dylib" \
    in_wine in_desktop_session "$LIVE/wine-direct.log" "$WINE_BIN/wine" "$exe" "Z:${D//\//\\}\\b spaces é.qsys"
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

# --- several designs at once ---
note() { printf '%s  %s\n' "$(date +%T)" "$*" >> "$LIVE/multi.log"; }
note_processes() { note "$1:"; ps -axww -o pid=,ppid=,command= | awk -v pids="$(owned)" 'BEGIN { n = split(pids, p, " "); for (i = 1; i <= n; i++) ours[p[i]] = 1 }
  $1 in ours { print "    " substr($0, 1, 150) }' >> "$LIVE/multi.log"; }
note_dock() { note "registered with macOS, $1: $(lsappinfo list | grep -B1 -A4 -F "$LIVE/" | tr -s ' \n' ' ' || true)"; }
fresh_designs() { local name; rm -rf "$D"; mkdir -p "$D"; for name in a "b spaces é" c d; do cp "$DESIGN" "$D/$name.qsys"; done; }

# Every open design as "process ID, name", with a star while it has unsaved edits. A Designer whose
# window has not been seen in the last 5 seconds has no name.
open_designs() {
  local pid
  for pid in $(designers); do
    awk -F'\t' -v pid="$pid" -v now="$(date +%s)" 'now - $1 <= 5 { sub(/ - Q-SYS Designer.*/, "", $2); name = $2 } END { print pid, name }' "$TITLES.now/$pid" 2>/dev/null || echo "$pid"
  done | sort
}
pid_of() { open_designs | awk -v name="$1" '{ pid = $1; sub(/^[0-9]+ /, "") } $0 == name { print pid }'; }
has_design() { [ -n "$(pid_of "$1")" ]; }
open_are() { [ "$(open_designs)" = "$1" ]; }
gone() { ! kill -0 "$1" 2>/dev/null; }
all_gone() {
  until_ok 45 nothing_left || { note_processes "LEFT RUNNING after the last design closed"; note_dock "after the last close"; return 1; }
  note_dock "after the last close"
}
open_first() { stop_all; forget; open -a "$APP" "$D/$1.qsys"; loads "$1"; }
open_three() { open_first a || return 1; open -a "$APP" "$D/b spaces é.qsys"; open -a "$APP" "$D/c.qsys"; until_ok 90 has_design "b spaces é" && until_ok 90 has_design c && until_ok 10 has_design a; }

# End one design, then expect every other one to be running still with its window.
ends_alone() {   # how, name
  local pid others
  pid="$(pid_of "$2")"; [ -n "$pid" ] || pid="$(pid_of "$2*")"; others="$(open_designs | grep -v "^$pid ")"
  [ -n "$pid" ] || { note "no open design named $2"; return 1; }
  note "$1 $2 ($pid)"
  case "$1" in close) "$LIVE/quit" "$pid" ;; kill) kill -9 "$pid" ;; discard) "$LIVE/quit" "$pid"; discard "$pid" ;; esac
  until_ok 30 gone "$pid" || { note "$2 did not end"; return 1; }
  [ "$1" != kill ] || { note_processes "just after the kill"; note_dock "just after the kill"; }
  sleep 6   # the reaper looks every second
  until_ok 10 open_are "$others" || { note "expected: $others"; note "running: $(open_designs)"; return 1; }
  note "still open: $(printf '%s' "$others" | tr '\n' ' ')"
}
close_in_order() { local name; open_three || return 1; for name in "$@"; do ends_alone close "$name" || return 1; done; all_gone; }
kill_then_close() { open_three && ends_alone kill "$1" && ends_alone close "$2" && ends_alone close "$3" && all_gone; }
kill_server_too() {   # nothing is left to tell Wine's other processes to stop
  open_first a && sleep 10 || return 1   # until the browser helpers are up
  note_processes "before killing the design and wineserver"
  # shellcheck disable=SC2046
  kill -9 $(designers) $(processes | awk '/bin\/wineserver/ { print $1 }')
  sleep 1; note_processes "just after killing the design and wineserver"
  all_gone
}
# macOS sends an opened file to whichever process is registered, and that one may be about to exit.
reopen_after() {   # seconds to wait once the last Designer has gone
  open_first a && open -a "$APP" "$D/c.qsys" && loads c && until_ok 20 has_design c || return 1
  quit; until_ok 30 no_designers || return 1
  forget; sleep "$1"
  note "reopening after $1 s: $(processes | cut -c1-120 | grep -- --reap | tr '\n' ';')"
  open -a "$APP" "$D/a.qsys" 2>> "$LIVE/multi.log" || { note "macOS refused the file"; return 1; }
  loads a
}
kill_only() { open_first a && ends_alone kill a && all_gone; }

# Run scripts/live/drive.c inside the test copy's Wine.
drive() {
  local out="$LIVE/drive.out" JOB="$LABEL.drive"
  rm -f "$out" "$out.status"
  in_wine in_desktop_session "$LIVE/drive.log" /bin/bash -c '"$1" "${@:3}" > "$2"; echo $? > "$2.status"' _ "$WINE_BIN/wine" "$out" "$LIVE/drive.exe" "$@"
  until_ok 40 [ -s "$out.status" ] || return 1
  tr -d '\r' < "$out"
  [ "$(cat "$out.status")" = 0 ] || { note "drive $*: $(cat "$out.status")"; return 1; }
}
discard() {   # answer Don't Save if Designer asks
  local i
  for i in 1 2 3 4 5; do
    gone "$1" && return
    if has_window "Q-SYS Designer"; then note "Designer asked to save"; drive keys "Q-SYS Designer" d; return; fi
  done
}
has_window() { drive list | awk -F'\t' -v title="$1" '$4 == title { found = 1 } END { exit !found }'; }
# The design whose own process shows a message box.
refused() { drive list | awk -F'\t' -v name="$1" '$4 == "MessageBox" { box[$1] = 1 } index($4, name) == 1 && $4 ~ / - Q-SYS Designer/ { pid = $1 } END { exit !(pid in box) }'; }
# The first word of the name finds its window. Go to the page before the open one, which may be empty.
edit() { drive keys "${1%% *}" ctrl+shift+tab && drive keys "${1%% *}" ctrl+a delete && until_ok 15 has_design "$1*"; }
save() {
  drive keys "${1%% *}" ctrl+s; sleep 3
  ! has_window "Version Mismatch" || drive keys "Version Mismatch" enter   # the design is from an older Designer
  until_ok 20 saved "$1"
}
saved() { has_design "$1" && ! cmp -s "$DESIGN" "$D/$1.qsys"; }
edit_survives() {
  open_three && edit "b spaces é" && ends_alone close a && ends_alone kill c || return 1
  note "still open: $(open_designs)"
  has_design "b spaces é*" && cmp -s "$DESIGN" "$D/b spaces é.qsys" && save "b spaces é" && ends_alone close "b spaces é" && all_gone
}
emulates() {   # Emulate in $1. Designer allows 1 at a time, so $2 is then refused.
  local i
  for i in 1 2 3 4; do
    drive keys "$1" f6 || return 1; sleep 8
    refused "$1" || break
    drive keys MessageBox enter; sleep 3
  done
  drive keys "$2" f6 || return 1; sleep 5
  refused "$2" || { note "$2 was not refused while $1 should be emulating"; return 1; }
  note "$1 emulates, $2 is refused"
  drive keys MessageBox enter
}
emulate_moves() {
  open_first a && open -a "$APP" "$D/c.qsys" && loads c && emulates a c && drive keys a f7 && sleep 3 && emulates c a || return 1
  # The design that emulates closes: the other can take over. Emulating counts as a change to save.
  ends_alone discard c && drive keys a f6 && sleep 8 && ! refused a && drive keys a f7 && sleep 3 && ends_alone discard a && all_gone
}
prefs() { find "$DATA/prefix/drive_c/users" -path '*/QSC/Q-Sys Designer/Prefs.xml' -print -quit; }
starts_empty() {   # a launch with no design, once Designer has had time to open one by itself
  forget; open "$APP"; loads untitled || return 1
  sleep 15; note "a launch with no design shows: $(open_designs)"
  has_design untitled && ends_alone close untitled && all_gone
}
recent_design() {   # saving puts the design on Designer's recent list
  open_first a && edit a && save a && ends_alone close a && all_gone || return 1
  grep -q 'a\.qsys' "$(prefs)" || { note "a is not on the recent list"; return 1; }
}
deleted_design() { rm "$D/a.qsys"; grep -q 'a\.qsys' "$(prefs)" && starts_empty; }
missing_argument() {   # a missing path given as a plain argument, as a script might
  stop_all; forget; open -n -a "$APP" --args "$D/gone.qsys"
  until_ok 60 grep -q 'Q-SYS Designer' "$TITLES" || { note_processes "a missing path as an argument: no window"; return 1; }
  sleep 10; note "a missing path as an argument shows: $(open_designs); windows: $(drive list | cut -f4 | tr '\n' ';')"
  has_design untitled || has_window MessageBox || return 1
  stop_all
}

crash_group() {
  check "killing the first of 3 designs leaves the others, and nothing after them" kill_then_close a "b spaces é" c
  check "killing a later design does the same" kill_then_close c a "b spaces é"
  check "killing the only design leaves nothing" kill_only
  check "killing the only design and wineserver leaves nothing" kill_server_too
}
reopen_group() {
  local delay
  for delay in 0 0.4 0.8 1.3; do check "a design opened $delay s after the last 2 close" reopen_after "$delay"; done
}
orders_group() {
  local b="b spaces é"
  check "3 designs closed in the order 1 2 3" close_in_order a "$b" c
  check "3 designs closed in the order 1 3 2" close_in_order a c "$b"
  check "3 designs closed in the order 2 1 3" close_in_order "$b" a c
  check "3 designs closed in the order 2 3 1" close_in_order "$b" c a
  check "3 designs closed in the order 3 1 2" close_in_order c a "$b"
  check "3 designs closed in the order 3 2 1" close_in_order c "$b" a
}
edit_group() { check "an unsaved edit survives another design closing and another crashing" edit_survives; }
emulate_group() { check "Emulate moves between designs" emulate_moves; }
recent_group() {
  check "a saved design is on the recent list" recent_design
  check "a launch with no design, last one present" starts_empty
  check "a launch with no design, last one deleted" deleted_design
  check "a launch with a missing path as an argument" missing_argument
  check "a launch with a missing design" missing_file
}

multi() {
  local group groups
  DESIGN="$1"; shift
  if [ $# = 0 ]; then groups="crash orders reopen edit emulate recent"; else groups="$*"; fi
  for group in $groups; do case "$group" in
    crash|orders|reopen) ;;
    edit|emulate|recent)
      command -v x86_64-w64-mingw32-gcc >/dev/null || die "$group needs mingw-w64 (brew install mingw-w64)." ;;
    *) die "no such group: $group" ;;
  esac; done
  prepare "$DESIGN"
  case " $groups " in *" edit "*|*" emulate "*|*" recent "*)
    x86_64-w64-mingw32-gcc -municode -O2 -o "$LIVE/drive.exe" "$ROOT/scripts/live/drive.c" || die "drive.c did not build" ;;
  esac
  : > "$LIVE/multi.log"
  say "opening designs (Designer windows will appear on this Mac)"
  for group in $groups; do note "== $group"; fresh_designs; "${group}_group"; stop_all; done
  [ "$FAILED" = 0 ] || die "$FAILED failed. Logs are in $LIVE; multi.log says what was running."
  say "all passed in $SECONDS s"
}

prepare() {
  local design="$1"
  need_desktop
  export DOTNET_ROOT=/nonexistent/dotnet DOTNET_ROOT_X64=/nonexistent/dotnet   # `open` passes these on; the launcher must not
  [ -f "$design" ] || die "design not found: $design"
  [ -f "$DATA/.provisioned" ] || die "run setup first."
  mkdir "$LIVE/lock" 2>/dev/null || die "another run is using $LIVE (remove $LIVE/lock if not)."
  trap 'cleanup; rmdir "$LIVE/lock" 2>/dev/null || true' EXIT
  trap 'exit 130' INT TERM HUP
  nothing_left || cleanup
  rm -f "$LIVE/wine.log" "$LIVE/wine-direct.log"
  say "building this checkout's launcher"
  build
  D="$LIVE/designs"; DESIGN="$design"; fresh_designs; forget
  "$LSREGISTER" -f "$APP"
}

run() {
  local design="$1"
  prepare "$design"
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
  multi:[2-8]) shift; multi "$@" ;;
  remove:1) remove ;;
  *) sed -n '5,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
esac
