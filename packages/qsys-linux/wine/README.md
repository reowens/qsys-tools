# The changed Wine file

`win32u.so.xz` is a changed copy of one file from Wine, `win32u.so`. It is licensed under the
GNU Lesser General Public License, version 2.1 or later ([text](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.txt);
the npm package carries it as `LGPL-2.1.txt` in this folder). The rest of `qsys-linux` is MIT licensed.
Wine is copyright the Wine project authors.

`qsys-linux install` downloads Wine Staging 11.20 from WineHQ, then replaces this one file in its own
installation. It fits only that build, so the installer checks the hash of the file it replaces.

## What was changed

Changed on 2026-12-25: `dlls/win32u/message.c`, with the patch in this folder,
`0108-win32u-honor-the-timeout-when-the-queue-stays-signaled-for-drive.patch`.

When a file is dragged from another application over a WPF window, Wine could wait forever inside its own drag
handling, because the wait never checked its timeout. The window froze and had to be closed by force.
The patch makes the wait end when its time is up. Nothing else differs from WineHQ's file.

The patch is by jfacemyer, from
[Affinity-on-Linux-Wine-Builder](https://github.com/jfacemyer/Affinity-on-Linux-Wine-Builder) (`patches/wine-11.20/`,
commit `fe0d990639fb9284a2d98ac9ec47809821482b4b`). That project licenses its Wine patches under LGPL-2.1-or-later.

## Source

The complete source is `wine-staging_11.20~resolute.orig.tar.gz` plus the patch, `Dockerfile` and `build.sh` here.
The archive is attached to the [qsys-linux 0.1.6 release](https://github.com/reowens/qsys-tools/releases/tag/qsys-linux-v0.1.6)
and is also at [WineHQ](https://dl.winehq.org/wine-builds/ubuntu/pool/main/w/wine-staging/wine-staging_11.20~resolute.orig.tar.gz).

| File | SHA-256 |
| --- | --- |
| `wine-staging_11.20~resolute.orig.tar.gz` | `970f0d409c8ddf34901d0afe091e01fbfe33f510ff15607b838d5f342d938297` |
| WineHQ's `win32u.so` | `149fe923836d16f85e800b76869d8c35f4e75d59df6499d1ccbbdafab9c803f4` |
| The changed `win32u.so` | `58a14a833127ce3e266754481f3c72adf6faa03f9ad8d0fda0f4b37a1dc91533` |

To build it, put the archive in a folder named `source` and run this from here. GitHub can change the `~` in the
name when it stores the file; keep the name shown in the table.

```sh
docker build -t qsys-win32u-builder - < Dockerfile
mkdir -p out
docker run --rm -v "$PWD/source:/src:ro" -v "$PWD:/recipe:ro" -v "$PWD/out:/out" qsys-win32u-builder bash /recipe/build.sh
```

The compiler comes from Ubuntu's package index, so a later build can differ in its bytes.

To use your own build, replace `toolchain/opt/wine-staging/lib/wine/x86_64-unix/win32u.so` in the installation
folder (`~/.local/share/qsys-designer`). `install` refuses to overwrite a file it does not recognize.
