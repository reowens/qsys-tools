#!/usr/bin/env bash
# Starts a disposable viewer session with your own installer and an optional design.
set -euo pipefail
umask 077
if (( $# < 1 || $# > 2 )); then
    echo "Usage: bash $0 INSTALLER.zip|INSTALLER.exe [FIXTURE.qsys]" >&2
    exit 2
fi
installer=$(realpath -e -- "$1")
[[ -f $installer ]]
fixture_mount=()
if (( $# == 2 )); then
    fixture=$(realpath -e -- "$2")
    [[ -f $fixture ]]
    fixture_mount=(--mount "type=bind,src=$fixture,dst=/input/fixture.qsys,readonly")
fi
case "${installer,,}" in
    *.zip) input=/input/designer.zip ;;
    *.exe) input=/input/designer.exe ;;
    *) echo 'Choose a Designer ZIP or EXE installer.' >&2; exit 2 ;;
esac
key_dir=$(mktemp -d "${TMPDIR:-/tmp}/qsys-web.XXXXXXXX")
name=${key_dir##*/}
trap 'rm -f "$key_dir/secret"; rmdir "$key_dir"' EXIT
port=16080
openssl rand -hex 32 > "$key_dir/secret"
chmod 0444 "$key_dir/secret"
docker volume create --label "qsys.web.session=$name" "$name-work" >/dev/null
if ! docker run --init --detach --pull never --name "$name" --label "qsys.web.session=$name" \
    --cap-drop ALL --security-opt no-new-privileges --memory 8g --cpus 4 --shm-size 1g \
    --publish "127.0.0.1:$port:6080" --env QSYS_SCREEN=1200x800x24 --env "QSYS_WEB_INSTALLER=$input" \
    --mount "type=bind,src=$key_dir/secret,dst=/run/qsys-web-secret,readonly" \
    --mount "type=bind,src=$installer,dst=$input,readonly" \
    "${fixture_mount[@]}" \
    --mount "type=volume,src=$name-work,dst=/work" qsys-web:local >/dev/null; then
    docker rm "$name" >/dev/null 2>&1 || true
    docker volume rm "$name-work" >/dev/null
    exit 1
fi
trap - EXIT
printf 'http://localhost:%s/#key=%s\n' "$port" "$(cat "$key_dir/secret")" > "$key_dir/browser-url"
printf '%s\n' "$key_dir"
