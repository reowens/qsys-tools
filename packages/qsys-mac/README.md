# qsys-mac

`qsys-mac` is an npm bootstrapper for the signed, notarized Q-SYS Mac
Installer DMG. The npm package does **not** contain Q-SYS Designer, Wine, .NET,
or the macOS app payload; it downloads the GitHub Release DMG, verifies its
SHA-256 checksum, mounts it, and delegates to the bundled `qsys-mac` helper.

The current bootstrapper pins
[`qsys-mac-installer 0.1.13`](https://github.com/reowens/qsys-tools/releases/tag/qsys-mac-installer-v0.1.13)
with SHA-256 `ce57417a36b723e8c8fbccf5356e9c8300f28101e4ca621838ef1e8138f67785`.

You still provide your own Q-SYS Designer Windows installer from QSC.

```sh
npx qsys-mac install "/path/to/Q-SYS Designer Installer 10.5.1.exe"
```

Other commands delegate to the same helper in the DMG:

```sh
npx qsys-mac status
npx qsys-mac doctor
npx qsys-mac remove
```

`doctor` prints read-only support diagnostics: Rosetta state, installed app/data state, bundled
helper presence, signatures where practical, running status, and log paths. It does not repair,
provision, remove, or upload anything.

## Requirements

- macOS on Apple Silicon.
- Node.js 22.13 or newer.
- Rosetta 2: `softwareupdate --install-rosetta --agree-to-license`.
- Your own `Q-SYS Designer Installer X.exe`, downloaded from qsys.com.

The signed installer DMG bundles Wine, .NET, `7z`, icon tooling, `msiinfo`, and
native helper binaries. Normal setup does not need Homebrew or host Python.

## Homebrew Alternative

Homebrew can install the GUI installer app:

```sh
brew tap reowens/qsys
brew trust reowens/qsys
brew install --cask qsys-mac-installer
open -a "Q-SYS Mac Installer"
```

`brew trust` is required by current Homebrew for third-party cask taps.

## Cache

The DMG is cached at:

```text
~/Library/Caches/qsys-mac/qsys-mac-installer-0.1.13.dmg
```

If the cached file is missing or does not match the pinned SHA-256 checksum,
`qsys-mac` downloads it again before mounting.

## Local DMG

For release testing, point the bootstrapper at a locally built DMG:

```sh
npx qsys-mac --dmg packages/qsys-mac-installer/dist/qsys-mac-installer.dmg status
```

The DMG also accepts `install-experimental` and `launch-experimental`, which run Designer
without Rosetta. They are experimental and were not tested in the 0.1.12 or 0.1.13 release.
The experiment requires a separately downloaded, signed ARM64 MetalSharp Wine 9.0 app
and uses a separate Wine prefix. See the installer README for the commands and
the [upstream download](https://github.com/metalsharp/MetalSharp-Wine/releases/tag/v9.0).

Local DMG overrides are not checksum-verified.

## Source Checkout

Inside the `qsys-tools` monorepo, use the workspace script instead of `npx
qsys-mac`; otherwise the local workspace package may resolve before the
published one:

```sh
pnpm run qsys-mac -- status
pnpm run qsys-mac -- doctor
pnpm run qsys-mac -- --dmg packages/qsys-mac-installer/dist/qsys-mac-installer.dmg status
```
