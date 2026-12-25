#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Robert Owens
# Build the launcher and exercise its reaper against fake Designers: no Wine, no Q-SYS installer.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'pkill -f "$TMP" 2>/dev/null || true; rm -rf "$TMP"' EXIT

tsay() { printf '\033[1;36m[reaper-test]\033[0m %s\n' "$*"; }
tdie() { printf '\033[1;31m[reaper-test] ERROR:\033[0m %s\n' "$*" >&2; exit 1; }

export CFFIXED_USER_HOME="$TMP/home"
DATA="$CFFIXED_USER_HOME/Library/Application Support/Q-SYS Designer"
BIN="$DATA/Wine Staging.app/Contents/Resources/wine/bin"
mkdir -p "$BIN"
export QSYS_FAKE_LOG="$TMP/wineserver.log"
cat >"$BIN/wineserver" <<'SH'
#!/bin/bash
echo "$*" >>"$QSYS_FAKE_LOG"
SH
chmod +x "$BIN/wineserver"
# macOS kills a copied system binary, so the stand-in Designer is built here.
cc -x c - -o "$BIN/fake-wine" <<'C'
#include <signal.h>
#include <stdlib.h>
#include <unistd.h>
int main(int c, char **v) { if (getenv("IGNORE_TERM")) signal(SIGTERM, SIG_IGN); sleep(atoi(v[c - 1])); }
C
cp "$BIN/fake-wine" "$TMP/elsewhere"

LAUNCHER="$TMP/launcher"
swiftc -O "$ROOT/app/Sources/Shared/"*.swift "$ROOT/app/Sources/Launcher/main.swift" -o "$LAUNCHER"

# Wine's processes carry their prefix in the environment.
mkdir -p "$DATA/prefix" "$TMP/other-prefix"
export WINEPREFIX="$DATA/prefix"

# Start a sleeping process with a chosen executable and command line.
fake() { (exec -a "$2" "$1" "$3") & LAST=$!; }
DESIGNER='C:\QSC\Q-Sys Designer\Q-Sys Designer.exe Z:\tmp\b.qsys'
HELPER='C:\QSC\Q-Sys Designer\CefSharp.BrowserSubprocess.exe --type=gpu Q-Sys Designer.exe'

reap() { QSYS_REAPER=1 "$LAUNCHER" --reap "$1" & REAPER=$!; }
stops() { [ -f "$QSYS_FAKE_LOG" ] && grep -c -- '-k' "$QSYS_FAKE_LOG" || echo 0; }
wait_exit() { local i; for i in {1..60}; do kill -0 "$1" 2>/dev/null || return 0; sleep 0.25; done; tdie "$2"; }
reset() { rm -f "$QSYS_FAKE_LOG"; }

tsay "the first design closes first: Wine stays up until the second closes"
reset
fake "$BIN/fake-wine" "$DESIGNER" 30; second=$LAST
sleep 1 & watched=$!
reap "$watched"
wait "$watched" || true
sleep 3
kill -0 "$REAPER" 2>/dev/null || tdie "reaper left while a Designer was running"
[ "$(stops)" = 0 ] || tdie "Wine was stopped while a Designer was running"
kill "$second"; wait "$second" 2>/dev/null || true
wait_exit "$REAPER" "reaper did not finish after the last Designer closed"
[ "$(stops)" = 1 ] || tdie "expected 1 Wine stop after the last Designer closed, got $(stops)"

tsay "the only design closes: Wine stops at once"
reset
sleep 1 & watched=$!
reap "$watched"
wait "$watched" || true
wait_exit "$REAPER" "reaper did not finish with no Designer running"
[ "$(stops)" = 1 ] || tdie "expected 1 Wine stop, got $(stops)"

tsay "a crash leaves only a helper: the helper does not hold Wine up"
reset
fake "$BIN/fake-wine" "$HELPER" 30; helper=$LAST
sleep 30 & watched=$!
reap "$watched"
sleep 1
kill -9 "$watched"; wait "$watched" 2>/dev/null || true
wait_exit "$REAPER" "a helper process held the reaper up"
[ "$(stops)" = 1 ] || tdie "expected 1 Wine stop after the crash, got $(stops)"
wait_exit "$helper" "the crashed Designer's helper was left running"

# What a crash can leave: processes of this installation, and others that must not be touched.
start_left_over() {
  # Wine's own processes show a Windows path, so only the program ties them to this installation.
  fake "$BIN/fake-wine" "$HELPER" 30; left=("$LAST")
  fake "$BIN/fake-wine" 'C:\windows\system32\services.exe' 30; left+=("$LAST")
  IGNORE_TERM=1 fake "$BIN/fake-wine" 'C:\windows\system32\winedevice.exe' 30; left+=("$LAST")
  fake "$TMP/elsewhere" "$HELPER" 30; others=("$LAST")
  WINEPREFIX="$TMP/other-prefix" fake "$BIN/fake-wine" 'C:\windows\system32\services.exe' 30; others+=("$LAST")
  (unset WINEPREFIX; exec -a "$HELPER" "$BIN/fake-wine" 30) & others+=("$!")   # Wine's default prefix
  (exec -a "$BIN/wineserver" "$TMP/elsewhere" 30) & others+=("$!")   # only names this installation
  sleep 1   # until each is running its own program
}
check_left_over() {
  for pid in "${left[@]}"; do wait_exit "$pid" "$1 left a Wine process of this installation running"; done
  for pid in "${others[@]}"; do kill -0 "$pid" 2>/dev/null || tdie "$1 stopped a process outside this installation"; done
  kill "${others[@]}"; wait "${others[@]}" 2>/dev/null || true
}

tsay "processes left by a crash are stopped, and only this installation's"
reset
start_left_over
sleep 30 & watched=$!
reap "$watched"
sleep 1
kill -9 "$watched"; wait "$watched" 2>/dev/null || true
wait_exit "$REAPER" "reaper did not finish after the crash"
check_left_over "the reaper"

tsay "a Designer from another install does not hold Wine up"
reset
fake "$TMP/elsewhere" "$DESIGNER" 30; other=$LAST
sleep 1 & watched=$!
reap "$watched"
wait "$watched" || true
wait_exit "$REAPER" "a Designer on another install held the reaper up"
[ "$(stops)" = 1 ] || tdie "expected 1 Wine stop, got $(stops)"
kill "$other"; wait "$other" 2>/dev/null || true

tsay "a second reaper waits and takes over if the first one dies"
reset
sleep 30 & first=$!
reap "$first"; primary=$REAPER
sleep 1
sleep 30 & later=$!
reap "$later"; second=$REAPER
sleep 1
kill -0 "$second" 2>/dev/null || tdie "the second reaper left"
kill -9 "$primary"; wait "$primary" 2>/dev/null || true
sleep 1
kill -0 "$second" 2>/dev/null || tdie "the second reaper did not take over"
[ "$(stops)" = 0 ] || tdie "Wine was stopped while a watched process was running"
kill "$first" "$later"; wait "$first" "$later" 2>/dev/null || true
wait_exit "$second" "the second reaper did not finish"
[ "$(stops)" = 1 ] || tdie "expected 1 Wine stop, got $(stops)"

tsay "a Designer that starts just before the teardown is left alone"
reset
python3 -c 'import fcntl, sys, time; f = open(sys.argv[1], "w"); fcntl.flock(f, fcntl.LOCK_EX); time.sleep(3)' "$DATA/.teardown.lock" & holder=$!
sleep 0.5
sleep 0.2 & watched=$!
reap "$watched"
wait "$watched" || true
sleep 1
[ "$(stops)" = 0 ] || tdie "Wine was stopped without the teardown lock"
fake "$BIN/fake-wine" "$DESIGNER" 30; late=$LAST
wait "$holder"
sleep 1.5
kill -0 "$REAPER" 2>/dev/null || tdie "reaper left while the new Designer was running"
[ "$(stops)" = 0 ] || tdie "Wine was stopped under a Designer that had just started"
kill "$late"; wait "$late" 2>/dev/null || true
wait_exit "$REAPER" "reaper did not finish after the late Designer closed"
[ "$(stops)" = 1 ] || tdie "expected 1 Wine stop, got $(stops)"

tsay "qsys-mac remove stops the same processes"
start_left_over
# Only the functions that stop Wine: the whole command would also remove an installed app.
(set +e; DATA_DIR="$DATA"; eval "$(sed -n '/^ws_bin()/p;/^wine_pids()/,/^}/p;/^stop_wine()/,/^}/p' "$ROOT/qsys-mac")"; stop_wine) || true
check_left_over "qsys-mac remove"

tsay "the installer's Remove stops them and deletes the data folder"
# Built without /Applications, and refusing to run if any path is outside this test's folder.
mkdir "$TMP/remove"
sed 's|"/Applications/\\(Emitter.appName)", ||' "$ROOT/app/Sources/Installer/Remove.swift" >"$TMP/remove/Remove.swift"
! grep -v '^ *//' "$TMP/remove/Remove.swift" | grep -q '"/Applications' || tdie "cannot isolate Remove.swift: it still names /Applications"
cat >"$TMP/remove/main.swift" <<'SWIFT'
import Foundation
enum Emitter { static let appName = "Q-SYS Designer.app"; static let lsregister = "/usr/bin/true" }
let folder = CommandLine.arguments[1]
precondition((Uninstaller.appLocations + [DataDir.root]).allSatisfy { $0.hasPrefix(folder + "/") })
let summary = Uninstaller.remove()
precondition(summary.failures.isEmpty && summary.removed == [DataDir.root], "\(summary)")
SWIFT
swiftc "$ROOT/app/Sources/Shared/"*.swift "$TMP/remove/"*.swift -o "$TMP/remove/remove"
start_left_over
"$TMP/remove/remove" "$TMP" || tdie "Remove failed"
check_left_over "Remove"
[ ! -e "$DATA" ] || tdie "Remove left the data folder"

tsay "all reaper checks passed"
