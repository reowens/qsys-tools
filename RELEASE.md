# Release Process

For this workspace, build and sign native macOS artifacts on the Air. Run Linux build and runtime checks in isolated containers on p3. If signing is unavailable on the Air, keep release work staged there until that prerequisite is available.

This repository is a monorepo. GitHub Releases are repo-level, so release tags are
package-scoped.

## Tag Names

- `qsys-qrc-vX.Y.Z` for `packages/qsys-qrc`
- `qsys-cli-vX.Y.Z` for `packages/qsys`
- `qsys-mcp-vX.Y.Z` for `packages/qsys-mcp`
- `qsys-mac-vX.Y.Z` for the npm bootstrapper in `packages/qsys-mac`
- `qsys-linux-vX.Y.Z` for the Linux recipe/launcher in `packages/qsys-linux`
- `qsys-mac-installer-vX.Y.Z` for the signed DMG from `packages/qsys-mac-installer`

Use release titles without the `v` prefix, for example `qsys-mcp 0.3.2`.

## GitHub Release Notes

Write release notes as real Markdown files and pass them with `gh release create
--notes-file <file>` or `gh release edit --notes-file <file>`. Do not pass
escaped newline strings through `--notes`; GitHub will save literal `\n` text
instead of rendered Markdown line breaks.

## Npm Packages

Publishing is **tag-driven via GitHub Actions trusted publishing (OIDC)** — no
`NPM_TOKEN`, no local OTP, and npm attaches build provenance automatically (public
repo + public packages). See `.github/workflows/publish.yml`.

The workflow gates every release before the publish step; a tag that fails any
gate publishes nothing:

- The tag must parse as `<pkg>-vX.Y.Z` and the version must **equal** that
  package's `package.json` version — bump the manifest first, then tag.
- The tagged commit must be an ancestor of `origin/main` (no side-branch releases).
- Typecheck and the full test suite run on the exact tagged SHA (CI does not run
  on tag pushes, so the publish workflow runs the gates itself).
- The packed tarball is installed into an empty project as a consumer smoke test.
- The job runs in the `npm-publish` environment, which admits only `qsys-*-v*` tags
  and has no required reviewer: a release tag that passes these gates publishes
  automatically. The MCP registry workflow uses `mcp-registry`. **One-time setup:** in
  repo Settings → Environments, create both environments, restrict `npm-publish` to
  that tag pattern, and add required reviewers to `mcp-registry`.

**One-time setup (per package, on npmjs.com):** for each of `qsys-qrc`, `qsys-cli`,
`qsys-mcp`, `qsys-mac`, `qsys-linux`, open `npmjs.com/package/<name>/access` → **Trusted Publishers**
→ add a **GitHub Actions** publisher: organization/user `reowens`, repository
`qsys-tools`, workflow filename `publish.yml`. (Optionally set the package's publishing
access to "Require two-factor authentication and disallow tokens" — OIDC still works.)
`qsys-mock-core` is `private` and is never published.

`qsys-linux` 0.1.0 was published once by hand, because npm trusted publishing requires
the package to exist. It came from a tarball built at the merged commit, with `npm whoami`
confirmed as the owner with 2FA, using `npm publish <tarball>`. npm also created a
`0.0.0-stage` placeholder, which stays in the version list.
That version has no build provenance. **Do not push a `qsys-linux-v0.1.0` tag
afterward:** the workflow would try to publish a version that is already used. Its
trusted publisher (repository `reowens/qsys-tools`, workflow `publish.yml`, environment
`npm-publish`) has been configured since 0.1.1, which was the first version released by tag.
npm answers a mismatched trusted-publisher entry with `E404 Not Found` on the upload, after
provenance is already signed; fix the entry on npmjs.com and rerun the failed publish run
rather than moving the tag. The packed consumer test
checks that the Python recipe, public MSI/font helpers, and OFL fonts are
self-contained. The package contains no QSC installer, Wine, or .NET binaries;
installing the npm package does not provision Designer automatically.

Before npm publication, a source preview may use the separate tag
`qsys-linux-source-v0.1.0`, with a tested `qsys-linux-0.1.0.tgz` attached to its
GitHub prerelease. The `qsys-linux-source-v*` tags do **not** trigger npm
publishing. Build the tarball from that merged/tagged commit with
`pnpm --filter qsys-linux pack`; inspect its contents and record its SHA-256
in the release notes. Reserve `qsys-linux-v*` for tag-driven npm releases after 0.1.0.

**A release is finished only when the new version is installed and verified on the
maintainer's own machine.** A publish without that install is a failed release. The
maintainer's release command installs the exact candidate tarball and verifies it
(installed files match the candidate and `doctor` passes) *before* the tag is pushed, then checks that npm
serves the same files. A package with no install step defined is not released.

To release a package, push its per-package tag — the workflow packs it with pnpm
(which rewrites `workspace:^` → a real range) and publishes the tarball with OIDC +
provenance:

```sh
# pre-flight (local)
pnpm run typecheck
pnpm test
pnpm --filter qsys-qrc pack   # inspect: confirm workspace:^ became a real range

# release (publish qsys-qrc before its dependents so their ^range resolves)
git tag qsys-qrc-v0.2.1 && git push origin qsys-qrc-v0.2.1
```

**Manual fallback** (if CI publishing is unavailable — publishes locally, no
provenance, requires an npm login + OTP):

```sh
pnpm --filter <package> publish --access public --otp="$OTP" --no-git-checks
```

After publishing, verify (provenance badge on npmjs.com; version live):

```sh
npm view qsys-qrc version
npm view qsys-cli version
npm view qsys-mcp version
npm view qsys-mac version
```

Create source-only GitHub Releases for npm packages after npm is live. Attach no
assets; link to the npm package and package directory in the release notes.

### Retrying a failed publication

The `npm-publish` environment has no required reviewer, so a retry dispatched from
an admitted tag runs without an approval step.

For npm provenance failures with `TLOG_CREATE_ENTRY_ERROR` / Rekor 409, the
workflow enables Sigstore's existing duplicate-entry recovery in the disposable
runner's npm client ([upstream fix](https://github.com/sigstore/sigstore-js/pull/1709)).
It fetches the existing log entry and preserves provenance verification. The
patch fails on an unknown client layout and should be removed when npm ships
this recovery itself.

If an existing release tag contains the older workflow, retry from the repaired
workflow without moving that public tag. The environment currently admits only
`qsys-*-v*` tag refs, so create a separate recovery tag at the merged workflow
commit and dispatch from it:

```sh
git tag -a qsys-publish-recovery-v0.6.1 -m 'Publishing workflow recovery' origin/main
git push origin qsys-publish-recovery-v0.6.1
gh workflow run publish.yml --ref qsys-publish-recovery-v0.6.1 -f release_tag=qsys-mcp-v0.6.1
```

Recovery tags do not match the automatic npm publication triggers. Reuse an
existing recovery tag if it already identifies the intended workflow commit.
The retry requires the release tag and workflow commit to be on main and their source
and build inputs to be identical. Only `publish.yml` and this release document
may differ. Build, typecheck, tests, and packed-consumer checks still run. Verify
whether the version is already on npm before retrying a failed run.

## MCP Registry

`qsys-mcp` is registered as `io.github.reowens/qsys-mcp`.

The npm package version and `packages/qsys-mcp/server.json` version must match.
The npm package must also include:

```json
"mcpName": "io.github.reowens/qsys-mcp"
```

After publishing `qsys-mcp` to npm, run the manual GitHub Actions workflow:

```sh
gh workflow run "Publish qsys-mcp to MCP Registry" --repo reowens/qsys-tools --ref main
```

Verify the registry entry:

```sh
curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.reowens/qsys-mcp"
```

## qsys-mac npm bootstrapper

`qsys-mac` is an npm package that downloads and verifies the signed
`qsys-mac-installer` DMG, mounts it, runs the bundled `qsys-mac` helper, and
detaches the DMG. It does not contain the app payload.

Before publishing `qsys-mac`:

- Build, notarize, staple, and upload the matching `qsys-mac-installer` DMG.
- Update `packages/qsys-mac/src/index.ts` so `DEFAULT_RELEASE` points at the
  final `qsys-mac-installer-vX.Y.Z/qsys-mac-installer.dmg` URL.
- Replace `DEFAULT_RELEASE.sha256` with the exact uploaded DMG SHA-256.
- Run `pnpm --filter qsys-mac pack` and inspect the tarball contents.
- Confirm `npx qsys-mac --dmg packages/qsys-mac-installer/dist/qsys-mac-installer.dmg status`
  mounts the local DMG, delegates to the bundled helper, and detaches cleanly.

Create a source-only GitHub Release for `qsys-mac-vX.Y.Z` after npm is live.
Attach no assets; link to the npm package, the package directory, and the
installer release it bootstraps.

## qsys-mac-installer

`qsys-mac-installer` is the native macOS app/DMG distribution.

### Bundled msiinfo Checklist

The installer bundles `msiinfo` so first-run setup no longer requires users to
install Homebrew `msitools`. When updating this bundle:

- Run `packages/qsys-mac-installer/scripts/bundle-deps.sh` on Apple Silicon.
- Confirm `app/Resources/bin/msiinfo --version` works.
- Confirm every non-system `msiinfo`/dylib load path is rewritten to `@loader_path`.
- Confirm `packages/qsys-mac-installer/THIRD-PARTY-NOTICES.md` lists `msiinfo`,
  `libmsi`, GLib/GIO/GObject/GModule, libgsf, libintl, and PCRE2.
- Confirm `packages/qsys-mac-installer/licenses/` carries required full license texts.
- Run a clean install using the packaged helper with `Resources/bin` first in `PATH`
  and no `QSYS_USE_PYTHON_HELPERS`, then verify the MSI assembly reports all `.luax`
  component definitions.
- If changing the native MSI assembler, run
  `packages/qsys-mac-installer/scripts/compare-assemble-msi.sh <installer.exe>` and
  verify its manifest comparison passes.
- If changing the native font renamer, run
  `packages/qsys-mac-installer/scripts/compare-rename-font-family.sh` and verify all
  bundled Selawik outputs match the Python helper.

Before building the DMG:

- Update both bundle plists in `packages/qsys-mac-installer/app/`.
- Update generated plist version text in `packages/qsys-mac-installer/lib/recipe.sh`.
- Ensure the shipped headless helper is `qsys-mac`.

Build and notarize from `packages/qsys-mac-installer`:

```sh
DEV_ID="Developer ID Application: Robert Owens (7GSPYYN5X8)" \
  NOTARY_PROFILE=my-notary-profile \
  scripts/package.sh 2>&1 | tee dist/package-rebuild.log
```

Validate the artifact:

```sh
shasum -a 256 "dist/qsys-mac-installer.dmg"
xcrun stapler validate "dist/qsys-mac-installer.dmg"
spctl -a -t open --context context:primary-signature -vv "dist/qsys-mac-installer.dmg"
codesign -dv --verbose=4 "dist/qsys-mac-installer.dmg"
```

Mount the DMG read-only and verify:

- `Q-SYS Mac Installer.app` is present.
- `LICENSE`, `THIRD-PARTY-NOTICES.md`, and `licenses/` are present.
- `Contents/Resources/qsys-mac` exists and is executable.
- `Contents/Resources/bin/msiinfo`, `qsys-assemble-msi`, and
  `qsys-rename-font-family` exist and are executable.
- No `qsys-designer-mac` helper remains.
- Installer and embedded launcher bundle versions match the release version.
- `codesign --verify --deep --strict` and `spctl` pass for the app.

End-to-end smoke after release publishing:

- Install via Homebrew from `reowens/qsys/qsys-mac-installer`, then verify the app version,
  signature, stapled ticket, bundled helpers, and `qsys-mac status`.
- Uninstall/zap the Homebrew cask, install from the signed DMG, and verify Homebrew no longer
  tracks the app.
- Run a clean temp provision from the installed app resources with no `QSYS_USE_PYTHON_HELPERS`
  and with `PYTHONHOME` set to a bogus path.
- Launch the existing `/Applications/Q-SYS Designer.app` and confirm the main window appears.

Create the `qsys-mac-installer-vX.Y.Z` GitHub Release with the DMG asset attached.

After publishing a new installer DMG, update the external Homebrew tap at
`reowens/homebrew-qsys`:

```sh
packages/qsys-mac-installer/scripts/update-homebrew-cask.sh ../homebrew-qsys
git -C ../homebrew-qsys diff -- Casks/qsys-mac-installer.rb
git -C ../homebrew-qsys add Casks/qsys-mac-installer.rb
git -C ../homebrew-qsys commit -m "Update qsys-mac-installer to X.Y.Z"
git -C ../homebrew-qsys push origin main

brew tap reowens/qsys
brew trust reowens/qsys
brew fetch --cask qsys-mac-installer --force
brew audit --cask --online reowens/qsys/qsys-mac-installer
brew install --cask qsys-mac-installer
brew uninstall --cask qsys-mac-installer
```

## Old Repositories

The canonical repository is `reowens/qsys-tools`.

The old standalone `reowens/qsys-mcp` repository should remain archived rather
than deleted because historical changelog links still point at it.
