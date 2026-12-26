#!/bin/bash
# Rebuild the win32u.so in this folder. Runs in the image made from the Dockerfile beside it; see README.md.
# /src: wine-staging_11.20~resolute.orig.tar.gz (read-only). /recipe: this folder (read-only). /out: results.
set -euo pipefail
SOURCE_DATE_EPOCH=$(date -u -d 2026-10-17 +%s); export SOURCE_DATE_EPOCH
tree='/usr/src/wine-staging-11.20~resolute-1'
echo '970f0d409c8ddf34901d0afe091e01fbfe33f510ff15607b838d5f342d938297  /src/wine-staging_11.20~resolute.orig.tar.gz' | sha256sum -c -
mkdir -p "$tree"
tar -xzf /src/wine-staging_11.20~resolute.orig.tar.gz -C "$tree" --strip-components=1
cd "$tree"
# The flags that WineHQ's debian/rules asks for.
export DEB_CFLAGS_MAINT_STRIP='-fstack-protector-strong -fcf-protection=full'
export DEB_BUILD_MAINT_OPTIONS='optimize=-lto hardening=-relro' DEB_CFLAGS_APPEND=-fpermissive
eval "$(dpkg-buildflags --export=sh)"
./configure --prefix=/opt/wine-staging --libdir='${prefix}/lib' --mandir='${prefix}/share/man' \
  --infodir='${prefix}/share/info' --disable-tests --enable-archs=i386,x86_64 > /out/configure.log 2>&1
patch -p1 --fuzz=0 < /recipe/0108-win32u-honor-the-timeout-when-the-queue-stays-signaled-for-drive.patch
make -j"${JOBS:-8}" dlls/win32u/win32u.so > /out/make.log 2>&1
objcopy --only-keep-debug dlls/win32u/win32u.so /out/win32u.so.debug
objcopy --strip-debug --strip-unneeded --add-gnu-debuglink=/out/win32u.so.debug dlls/win32u/win32u.so /out/win32u.so
sha256sum /out/win32u.so
