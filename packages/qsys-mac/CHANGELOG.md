# Changelog

All notable changes to the qsys-mac npm bootstrapper are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.13] - 2026-12-25

### Changed

- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.13` signed DMG. To get it on an existing
  installation, run `install` again with your QSC installer.

### Fixed

- With the same DMG, nothing from Designer keeps running after a crash that also takes down Wine's server.
  `qsys-mac remove` stops such leftovers too.
- The README listed the checksum of an older DMG. The command itself always checked the right one.

## [0.1.12] - 2026-12-24

### Changed

- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.12` signed DMG. With it, double-clicking
  a `.qsys` file opens it in Designer; an app that already handles `.qsys` files keeps them. To get this
  on an existing installation, run `install` again with your QSC installer.

### Fixed

- With the same DMG, a design opened just as the last one closes is no longer at risk of being stopped
  with it, and Designer starts when `DOTNET_ROOT` is set in the terminal that opens it.

## [0.1.11] - 2026-11-12

### Changed

- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.11` signed DMG: the 0.1.10 code
  rebuilt so its binaries carry no home-folder build paths. Behaviour is unchanged.

## [0.1.10] - 2026-11-12

### Changed

- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.10` signed DMG.

### Fixed

- The `qsys-mac-installer 0.1.10` DMG fixes a data-loss bug in the launcher. Designer opens
  each design in its own process, and the launcher stopped Wine as soon as the design
  opened first closed, so the other designs ended with no save prompt and lost unsaved
  work. Wine now stops after the last design closes. Installs from 0.1.9 and earlier keep
  the bug until they reinstall from 0.1.10.
- The same DMG names a design opened from File > Open "Q-SYS Designer" in the Dock instead of
  "wine". Its loader file is renamed to do this, so a firewall rule written for the old path
  needs writing again.

## [0.1.9] - 2026-11-03

### Changed

- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.9` signed DMG, which
  selects the .NET runtime matching the supplied Designer: .NET 10 for Designer 10.5
  and .NET 8 for Designer 10.4.

## [0.1.8] - 2026-07-28

### Changed

- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.8` signed DMG, which
  adds a real TCP-loopback probe to `qsys-mac doctor` and makes the installer's
  setup UI report a *measured* loopback block instead of inferring one from
  Little Snitch being installed. A blocked `127.0.0.1` renders Designer's script
  editor, help, and splash panes blank with no error, so it is now diagnosable.

## [0.1.7] - 2026-07-27

### Changed

- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.7` signed DMG,
  which adds the fail-fast pre-flight for headless-SSH .NET installs and the
  installer-side audit remediation (MSI path containment, allowlisted
  provisioning environment, launcher `WINEDLLOVERRIDES` parity).
- Raised the Node engines floor to `>=22.13`.

## [0.1.6] - 2026-07-09

### Changed

- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.6` signed DMG.

## [0.1.5] - 2026-07-08

### Changed

- **Relicensed from GPL-3.0-or-later to MIT.** The wrapper/bootstrapper source is
  now MIT, matching the rest of the qsys-tools family. (The signed installer DMG
  remains a multi-license *binary* distribution because of the third-party
  components it bundles — see the installer's THIRD-PARTY-NOTICES.md.)
- `DEFAULT_RELEASE` now points at the `qsys-mac-installer 0.1.5` signed DMG.

## [0.1.4] - 2026-07-07

### Added

- `qsys-mac doctor` — read-only support diagnostics, delegated to the bundled
  installer helper.

## [0.1.3] - 2026-07-07

### Changed

- Defaults to the installer's native helper binaries, so normal setup no longer
  needs host Python.

## [0.1.2] - 2026-07-06

### Changed

- The bundled installer now ships `msiinfo`, so first-run setup no longer requires
  Homebrew `msitools`. Improved dev and prerequisite UX.

## [0.1.1] - 2026-07-06

### Added

- Initial release. Split out from `qsys-mac-installer` as the standalone npm
  bootstrapper: it downloads and SHA-256-verifies the signed Q-SYS Mac Installer
  DMG, mounts it, runs the bundled helper, and detaches. It contains no Q-SYS
  Designer or app payload — you supply your own free Designer installer download.

[Unreleased]: https://github.com/reowens/qsys-tools/tree/main/packages/qsys-mac
[0.1.6]: https://www.npmjs.com/package/qsys-mac/v/0.1.6
[0.1.5]: https://www.npmjs.com/package/qsys-mac/v/0.1.5
[0.1.4]: https://www.npmjs.com/package/qsys-mac/v/0.1.4
[0.1.3]: https://www.npmjs.com/package/qsys-mac/v/0.1.3
[0.1.2]: https://www.npmjs.com/package/qsys-mac/v/0.1.2
[0.1.1]: https://www.npmjs.com/package/qsys-mac/v/0.1.1
