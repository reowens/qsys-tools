# Changelog

## [Unreleased]

## [0.1.6] - 2026-12-25

### Fixed

- Dragging a file from another application onto an open design no longer freezes Designer. The cause was in
  Wine, so `install` now replaces one Wine file with a fixed copy. **Run `install` again with the same QSC ZIP
  to get it**; Wine is not downloaded again. `doctor` says whether the fix is installed. The changed file is
  licensed under LGPL-2.1-or-later; `wine/README.md` has the change and its source.

### Known problem

- Now and then Designer's window closes but its process does not end, so `launch` keeps waiting. No work is
  lost. It also happens without the fixed Wine file.

## [0.1.5] - 2026-12-25

### Added

- Double-clicking a `.qsys` file opens it in Designer. `install` declares the file type for your user and
  `remove` takes it away. An application that already handles `.qsys` files keeps them. To get this on an
  existing installation, run `install` again with the same QSC ZIP.

### Known problem

- Dragging a file from another application onto an open design can freeze Designer, and closing it by
  force loses unsaved work. Open files by double-clicking them or with File > Open instead.

## [0.1.4] - 2026-11-14

### Fixed

- A new installation follows the desktop's display scale. It used 100% whatever the screen, so on a
  high-DPI desktop Designer was drawn at half size or smaller until you ran `scale`. `install` now takes
  the scale the desktop asks X apps for (`Xft.dpi`, which GNOME sets from your display scale; other
  desktops are untested), rounded to 25%, and says which it used; if it cannot read it, it uses 100% as before. `--scale` still
  wins, and reinstalling keeps the installation's current scale.

### Added

- `qsys-linux scale auto` (and `install --scale auto`) sets the scale to the desktop's, for example after you change your display
  scale. `doctor` shows the desktop's scale next to Designer's and suggests `scale auto` when they differ.

## [0.1.3] - 2026-11-14

### Documentation

- The README says how to update: run `install` again with the same QSC ZIP. The menu entry and
  `~/.local/bin/qsys-linux` run the copy that `install` placed in the installation, so a newer
  package reaches them only through `install`; the 0.1.2 notes wrongly said no reinstall was needed.

## [0.1.2] - 2026-11-13

### Fixed

- Designer's window keeps its size on screen when you change the UI scale. Designer saves its window
  size and position in units that the scale multiplies, so after `scale 200` a saved window opened at
  twice the size, and after `scale 100` at half. `scale`, and `install --scale` over an existing
  installation, now convert the saved window to the new scale.
- Designer no longer opens fullscreen over the desktop's top bar. A window saved at the screen's size
  or larger reopened fullscreen under Wine, then saved that size again, so every later launch did the
  same. Before the first design opens, `launch` now changes such a saved window to open maximized. A
  window that fits the screen, or one already saved maximized, is left as it is. With several monitors
  only a window larger than all of them together is caught.

## [0.1.1] - 2026-11-12

### Fixed

- Closing the design opened first no longer ends the other open designs. Designer opens each
  design in its own process, and `launch` stopped Wine as soon as its own design closed, so the
  others ended with no save prompt and lost unsaved work. Wine now stops after the last design
  closes.
- `qsys-linux launch` works while another design is open. Install and remove still refuse.
- `qsys-linux launch <design>` with a missing file now says `Design file not found` and names the
  path, in place of a raw system error. It still exits 1.
- `install`, `remove` and `scale` now refuse while any Designer of the installation is running. They
  relied on a lock that no launch holds after Ctrl+C on the wait for other designs, so `remove --purge`
  could delete the folder under open designs. A Designer that closed or crashed does not block them.
- The desktop shows Designer's own name and icon. Designer's windows were not matched to the menu
  entry, so GNOME named them `q-sys designer.exe` and showed no Q-SYS icon. The menu entry now names
  Designer's window class, and `install` copies the icon out of your installed copy of Designer into
  the data folder. If it cannot read the icon, it warns and uses a generic one. The package itself
  contains no QSC artwork. `remove` deletes the copied icon. Existing installations get this after
  running `install` again with the QSC installer.
- Wine no longer adds desktop entries, file-type handlers or icons to your desktop. Wine's menu
  builder was turned off only while the Windows folder was first created, so later install steps
  and every launch registered Wine as the handler for some Windows file types (`.chm`, `.crt`,
  `.hlp`, `.msp`, `.reg` and `.vbs`). It is now off for every Wine run. `remove` does not delete
  entries an earlier version created: you can delete any
  `~/.local/share/applications/wine-extension-*.desktop` that points at your qsys-linux Windows folder.

## [0.1.0] - 2026-11-02

- Initial Ubuntu 26.04 x86-64 installer and launcher for Q-SYS Designer 10.5.1.
- Checksum-pinned Wine 11.20 and Windows .NET 10.0.14, installed per-user without sudo.
- Provision .NET from verified x64 runtime ZIPs without executing 32-bit installer bootstrappers.
- Desktop launcher, diagnostics, persistent UI scaling, and guarded lifecycle operations.
- The npm package contains the recipe, public helpers, and licensed fonts; the QSC installer is user-supplied.
