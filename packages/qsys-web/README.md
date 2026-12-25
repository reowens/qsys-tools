# qsys-web

`qsys-web` opens Q-SYS Designer in a browser using a private Docker desktop. It
requires Node.js 22.13 or later, a running local Docker daemon, and your own
Q-SYS Designer ZIP or EXE installer.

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

Some dialogs, such as **File > Design Properties**, open with a black band
along the right and bottom edges. It covers nothing in the dialog.
