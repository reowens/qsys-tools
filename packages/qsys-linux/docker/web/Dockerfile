ARG DESIGNER_IMAGE=qsys-designer-test:local
FROM ${DESIGNER_IMAGE} AS aero-helper
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc-mingw-w64-x86-64-posix
COPY packages/qsys-mac-installer/lib/refresh-wine-theme.c /tmp/refresh-wine-theme.c
RUN x86_64-w64-mingw32-gcc -Os -s -o /tmp/refresh-wine-theme.exe \
    /tmp/refresh-wine-theme.c -luxtheme -luser32

FROM ${DESIGNER_IMAGE}
USER root
# Keep the package index for qsys-linux's first-run apt-get download.
RUN apt-get update \
    && apt-get install -y --no-install-recommends novnc websockify x11vnc xcompmgr
# Designer reports some modal dialogs as normal windows. Match the document title as well.
RUN sed -i '/^<applications>$/a\  <application class="q-sys designer.exe" title="* - Q-SYS Designer*"><maximized>yes</maximized></application>' /etc/xdg/openbox/rc.xml
COPY packages/qsys-linux/docker/web/session.mjs packages/qsys-linux/docker/web/gate.mjs \
     packages/qsys-linux/docker/web/index.html packages/qsys-linux/docker/web/refresh-wine-theme.py /opt/qsys-web/
COPY --from=aero-helper /tmp/refresh-wine-theme.exe /opt/qsys-web/
USER 1000:1000
CMD ["exec", "node", "/opt/qsys-web/session.mjs"]
