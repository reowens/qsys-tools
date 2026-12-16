# qsys-tools identity

Use the three faders on graphite for the independent tool suite. The raised
violet channel identifies the control being changed. Use the lowercase
wordmark on light backgrounds and keep the independence notice with demos.
See the [project notice](../README.md) for attribution.

The icon came from the tool suite's motion graphics. It has a different
purpose from either Mac icon. The [installer](../packages/qsys-mac-installer/app/project.yml)
uses its own blue download arrow. The [launcher](../packages/qsys-mac-installer/lib/recipe.sh)
uses the Designer icon extracted locally from the user's executable. Keep that
vendor artwork out of project branding, website assets and media exports.

Import only the five public files from a reviewed commit. The stable ID
`qsys` maps to the repository and page slug `qsys-tools`.

- `identity.json` defines public copy, links and the independence notice.
- `icon.svg` and `wordmark.svg` are standalone paths.
- `tokens.json` defines the rack, terminal and display colors. Set headings in
  Atkinson Hyperlegible Next and commands in Atkinson Hyperlegible Mono.
- `motion.json` defines the panel tilt and gain ramp. Keep the fader, meters
  and command duration in sync. Show the final gain for reduced motion.
