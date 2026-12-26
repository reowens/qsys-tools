# Builder for win32u.so of WineHQ Staging 11.20 (Ubuntu 26.04 amd64). See README.md.
FROM ubuntu:26.04@sha256:157dc3d6e4a3e4f2c68d12df9df9ed6e808b59af6d4c3757b432b4f519916725
# Build-Depends of wine-staging_11.20~resolute-1.dsc that affect these modules, plus the PE cross compilers.
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      build-essential dpkg-dev autoconf bison flex gawk gettext perl patch ca-certificates \
      gcc-mingw-w64-x86-64-win32 gcc-mingw-w64-i686-win32 \
      libacl1-dev libasound2-dev libavcodec-dev libavformat-dev libavutil-dev libswscale-dev libcups2-dev libdbus-1-dev \
      libfontconfig-dev libfreetype-dev libgl1-mesa-dev libglu1-mesa-dev libgnutls28-dev libgphoto2-dev \
      libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev libgtk-3-dev libice-dev libkrb5-dev libncurses-dev \
      libpcap-dev libpcsclite-dev libpulse-dev libsane-dev libsdl2-dev libssl-dev libudev-dev libusb-1.0-0-dev libv4l-dev \
      libvulkan-dev libva-dev libwayland-dev libx11-dev libx11-xcb-dev libxcomposite-dev libxcursor-dev libxext-dev libxi-dev \
      libxkbregistry-dev libxkbcommon-dev libxfixes-dev libxinerama-dev libxrandr-dev libxrender-dev libxt-dev \
      libxxf86vm-dev linux-libc-dev unixodbc-dev ocl-icd-opencl-dev x11proto-dev \
    && rm -rf /var/cache/apt/archives/*.deb
