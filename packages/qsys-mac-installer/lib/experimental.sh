#!/bin/bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Robert Owens
set -euo pipefail

res="${QSYS_RES:?Installer resources are required}"
root="$HOME/Library/Application Support/Q-SYS Designer ARM64 Experimental"
runtime=MetalSharp-Wine.app

die() { printf '[qsys] ERROR: %s\n' "$*" >&2; exit 1; }
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

install_experimental() {
  local installer="$1" source_app="$2" wine
  [ -f "$installer" ] || die "Designer installer not found: $installer"
  [ -d "$source_app" ] || die "MetalSharp Wine app not found: $source_app"
  [ ! -e "$root" ] && [ ! -L "$root" ] || die "The experimental installation already exists at $root."
  stage="$(mktemp -d "${root}.staging.XXXXXX")"
  verified_server=""
  trap '
    if [ -n "$verified_server" ]; then
      WINEPREFIX="$stage/prefix" "$verified_server" -k >/dev/null 2>&1 || true
    fi
    rm -rf "$stage"
  ' EXIT
  /usr/bin/ditto "$source_app" "$stage/$runtime"
  /usr/bin/codesign --verify --deep --strict "$stage/$runtime" || die "The MetalSharp Wine signature did not verify."
  /usr/bin/codesign --verify \
    -R '=anchor apple generic and certificate leaf[subject.OU] = "TQK8H7V7RP" and identifier "com.metalsharp.wine"' \
    "$stage/$runtime" || die "The signed app is not from the expected MetalSharp publisher."
  /usr/sbin/spctl --assess --type execute "$stage/$runtime" || die "Gatekeeper rejected MetalSharp Wine."
  [ "$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$stage/$runtime/Contents/Info.plist")" = 9.0 ] \
    || die "This experiment requires MetalSharp Wine 9.0."
  wine="$stage/$runtime/Contents/MacOS/wine"
  case "$(/usr/bin/file -b "$wine")" in
    "Mach-O 64-bit executable arm64"*) ;;
    *) die "Use the ARM64 MetalSharp Wine download." ;;
  esac
  [ -x "$wine" ] && [ -x "$stage/$runtime/Contents/MacOS/wineserver" ] || die "MetalSharp Wine executables are missing."
  verified_server="$stage/$runtime/Contents/MacOS/wineserver"

  WRAP_HOME="$stage" CACHE="$res/cache" QSYS_ARM64_EXPERIMENTAL=1 DOTNET_EnableWriteXorExecute=0 \
    /bin/bash "$res/provision.sh" "$installer" \
    | /usr/bin/sed -e 's/^@@QSYS:STEP \([0-9]*\) \([0-9]*\) \(.*\)@@$/  --> [\1\/\2] \3/' -e '/^@@QSYS:EXTRACT /d'
  WINEPREFIX="$stage/prefix" "$verified_server" -w
  /bin/mv "$stage" "$root"
  trap - EXIT
  printf 'Experimental Designer installed in %s. Start it with qsys-mac launch-experimental.\n' "$root"
}

launch_experimental() {
  [ -f "$root/.provisioned" ] || die "Run qsys-mac install-experimental first."
  export WINEPREFIX="$root/prefix"
  local bin="$root/$runtime/Contents/MacOS" exe design guard_path designer_hash
  exe="$WINEPREFIX/drive_c/QSC/Q-Sys Designer/Q-Sys Designer.exe"
  [ -f "$exe" ] && [ -x "$bin/wine" ] || die "Experimental Designer installation is incomplete."
  if [ "$#" -eq 1 ]; then
    [ -f "$1" ] || die "Design file not found: $1"
    design="$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")"
    set -- "Z:${design//\//\\}"
  fi
  export DOTNET_ROOT_X64='C:\Program Files\dotnet' DOTNET_ROOT='C:\Program Files\dotnet'
  export DOTNET_EnableWriteXorExecute=0 LIBGL_ALWAYS_SOFTWARE=1 GRAPHICS_BACKEND=wine
  export WINEDEBUG=fixme-all,err-all WINEDLLOVERRIDES='mshtml=d;mountmgr.sys=d'
  # The quit guard was qualified against this exact Designer 10.5.2 assembly.
  guard_path="$res/bin/QsysDesignerQuitGuard.dll"
  if [ -f "$guard_path" ]; then
    designer_hash="$(/usr/bin/shasum -a 256 "${exe%.exe}.dll")"
    if [ "${designer_hash%% *}" = 973335cf7469a2036f898c96cd74264eb90d08305b482b5ef10cb278fffa2f51 ]; then
      guard_path="$(cd "$(dirname "$guard_path")" && pwd -P)/$(basename "$guard_path")"
      export DOTNET_STARTUP_HOOKS="Z:${guard_path//\//\\}"
    fi
  fi
  trap '"$root/$runtime/Contents/MacOS/wineserver" -k >/dev/null 2>&1 || true' EXIT
  "$bin/wine" "$exe" "$@"
}

case "${1:-}:$#" in
  install-experimental:3) shift; install_experimental "$@" ;;
  launch-experimental:1|launch-experimental:2) shift; launch_experimental "$@" ;;
  *) die "Usage: qsys-mac install-experimental <designer.exe> <MetalSharp-Wine.app> or qsys-mac launch-experimental [design.qsys]" ;;
esac
