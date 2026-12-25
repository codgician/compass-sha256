---
date: 2026-12-25
principles: [light-to-adopt, quiet-elsewhere]
specs: [project-discovery, init-safety]
---

# opt-in-file

**Choice.** A repository uses Compass only when it has a `compass.json`. The file names the format version and the record directory, and nothing else.

**Cost & rejected.** Every repository carries one more file at its root. Detecting `docs/decisions/` instead would need no file, but would misread repositories that keep other kinds of decision records there. More options, such as code path patterns or strictness levels, wait until a repository needs them.

**Reopen if.** Agents gain a shared, standard place for per-repository tool settings.
