---
date: 2026-12-25
principles: [light-to-adopt]
facts: [node-dependency-types, pi-package-root]
specs: [node-requirement, moving-major-tag, v1-compatibility]
---

# install-once

**Choice.** People install Compass once per machine, as an agent plugin or a Nix package, and CI uses the GitHub Action. All of them run the same `plugin/` directory. Repositories contain records and `compass.json`, never a copy of the tool.

**Cost & rejected.** Plugin users need Node.js 22.18 or newer. Copying the script into each repository needs no installation, but copies drift apart and every fix needs a change in each repository. An npm package cannot run the TypeScript source, so it would add a build step.

**Reopen if.** People without Nix ask for the CLI outside an agent, or the Node.js requirement keeps people from using the plugin.
