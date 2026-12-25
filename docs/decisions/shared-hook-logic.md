---
date: 2026-12-25
principles: [quiet-elsewhere, owner-judgment]
facts: [codex-hook-output, codex-hook-trust, copilot-hook-output, dsh-forced-continuation]
specs: [session-guidance, finish-check, staged-records]
depends: [opt-in-file]
---

# shared-hook-logic

**Choice.** `plugin/src/hook.mts` decides what agents are told. Claude Code, Copilot CLI and Codex share one `hooks.json`; omp, pi and dsh have thin extensions that call the same functions. Adapters only translate events and output. `hooks.json` changes rarely, because Codex asks users to trust it again each time.

**Cost & rejected.** Hosts differ in small ways that need tests, such as the output fields they accept. The Agent Plugins 1.1 hook format could replace the Claude Code format, but on 2026-12-25 fewer of these agents load it.

**Reopen if.** Claude Code, Copilot CLI and Codex all load Agent Plugins 1.1 hooks by default.
