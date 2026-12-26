# qsys-web

**Experimental.** `qsys-web` runs Q-SYS Designer in Docker on a computer you own and
shows it in a browser tab. It is an independent project, not made or endorsed by QSC.

You need Node.js 22.13 or later, a running local Docker daemon, and your own Q-SYS
Designer ZIP or EXE installer. The image contains no QSC software; Designer is installed
from your file, on your computer.

The launcher and the viewer image are not published yet. Build the image
yourself from the repository root, first the Designer test image and then the
viewer on top of it.

```sh
pnpm docker:build
docker build --build-arg DESIGNER_IMAGE=qsys-designer-test:local \
  -f packages/qsys-linux/docker/web/Dockerfile -t qsys-web:local .
```

Start the launcher and select **Install Designer** in the setup page.

```sh
./packages/qsys-web/cli.mjs start "/path/to/Q-SYS Designer Installer 10.5.2.exe"
./packages/qsys-web/cli.mjs status
./packages/qsys-web/cli.mjs stop
```

You can omit the installer when one matching Designer ZIP or EXE is in
`~/Downloads`, or when Designer is already installed in the workspace volume.
If Downloads contains several installers, pass the path you want.

The viewer listens on `127.0.0.1:16080`. Use `--port` if that port is taken and
`--no-open` to print the private link without opening a browser. Keep that link
private. For access from another machine, forward the same port over SSH and
open the link there.

Use `/work/designs` in Designer to keep designs across sessions. `stop`
removes the viewer container and its session key. The workspace volume keeps
Designer and your designs for the next `start`.

## Limits

- Tested on an x86-64 Linux host with Designer 10.5.1 and 10.5.2. The image is
  `linux/amd64` only. Other hosts, including Macs, are untested.
- One session at a time, for one person. The viewer accepts connections from its own
  computer only, so do not put it on a network or the internet.
- Designer runs inside Docker's network. It may not find a Core on your network.
- The desktop is always 1200 × 800, and Designer opens maximized in it. Double-click its
  title bar to make the window smaller.
- Some dialogs, such as **File > Design Properties**, open with a black band
  along the right and bottom edges. It covers nothing in the dialog.
