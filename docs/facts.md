# Facts

## node-dependency-types

Node.js does not strip types from TypeScript files under `node_modules`, so a package manager that installs there cannot run the CLI from source.

- Context: 2026-12-25; Node.js 24.22.3 on Linux
- Evidence: Running an `.mts` file under `node_modules` fails with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`

## codex-hook-output

Codex drops a SessionStart hook's context when the output has a field it does not know, even next to a valid `hookSpecificOutput`.

- Context: 2026-12-25; Codex CLI 0.180.0, plugin hooks, `codex exec`
- Evidence: With an extra top-level `additionalContext` the text was missing from the model request; without it the text was present

## codex-hook-trust

Codex skips a plugin's hooks until the user trusts them, and asks again after a hook definition changes.

- Context: 2026-12-25; Codex CLI 0.180.0
- Evidence: `codex exec` sent no hook context until run with `--dangerously-bypass-hook-trust`; the re-trust rule is from the Codex hooks documentation

## copilot-hook-output

GitHub Copilot CLI runs hooks from a Claude Code plugin, but takes context only from a top-level `additionalContext`.

- Context: 2026-12-25; Copilot CLI 1.0.129, plugin hooks
- Evidence: Context nested in `hookSpecificOutput` was missing from the model request; the top-level field was present

## dsh-forced-continuation

DeepSeek Harness does not limit how often a plugin may keep a turn going, and its Claude Code hook bridge always reports `stop_hook_active: false`.

- Context: 2026-12-25; dsh 0.3.0-rc.5 and `dsh-hooks-claude-code`
- Evidence: Known limitations in the bridge's README, and its `stop-loop-guard` TODO

## pi-package-root

pi reads a Git package's extensions and skills from the `package.json` at the root of the repository.

- Context: 2026-12-25; pi 1.11.0
- Evidence: `docs/packages.md` shipped with pi
