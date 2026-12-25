# Agent instructions

Compass is a dependency-free Node.js CLI plus agent integrations. Everything users install is in `plugin/`.

## Commands

```sh
npm ci             # only TypeScript and Node.js types, for checking
npm run check      # typecheck
npm test           # all tests
node --test --test-name-pattern "<name>" "test/*.test.mts"
plugin/bin/compass check
nix flake check    # builds the package and runs the tests in a sandbox
```

## Layout

- `plugin/src/`: the CLI. `records.mts` parses and validates, `review.mts` reports, `write.mts`, `init.mts` and `inbox.mts` change files, `hook.mts` decides what agents are told.
- `plugin/hooks/hooks.json`: hooks for Claude Code, Copilot CLI and Codex.
- `plugin/extensions/`: adapters for omp, pi and dsh.
- `plugin/skills/compass/`: the skill and the only description of the record format.
- `action.yml`, `action.mts`: the GitHub Action.
- `package.json`: for development, and for pi, which reads it from the repository root.

## Rules

- Node.js runs the TypeScript source directly. Use only erasable syntax and include the `.mts` or `.ts` extension in imports.
- Do not add runtime dependencies.
- Put new agent messages in `hook.mts`, not in an adapter. Test a changed adapter in a real session of that agent.
- To release, set `version` in `plugin/.claude-plugin/plugin.json`, then push the matching tag, such as `v1.2.0`.

## Compass

This repository records its goals, principles, facts, decisions and specs in `docs/` with Compass itself.

- Before changing behavior, read `docs/goals.md`, `docs/principles.md`, and the decisions and specs you touch. Use the `compass` skill; without it, follow the [record format](plugin/skills/compass/format.md).
- When the owner states a lasting constraint, record it there instead of adding it to this file.
- Before handing off, run `plugin/bin/compass check`.
