# Compass

Compass keeps a repository's goals, principles, facts, decisions and specs in Markdown, next to the code. Coding agents read them before changing behavior, record lasting choices as they come up, and cannot quietly leave them broken. On pull requests, you see which decisions and promises changed before you read the code.

```text
compass.json           turns Compass on and names the record directory
docs/goals.md          what you are working on now and next
docs/principles.md     lasting priorities you approved
docs/facts.md          verified external behavior that limits your choices
docs/decisions/*.md    what you chose, what it costs, and when to reconsider
docs/specs/*.md        what users can rely on
```

## Install

Install once per machine. Except with Nix, you need [Node.js](https://nodejs.org) 22.18 or newer on `PATH`.

**Claude Code**

```sh
claude plugin marketplace add codgician/compass
claude plugin install compass@compass
```

**GitHub Copilot CLI**

```sh
copilot plugin marketplace add codgician/compass
copilot plugin install compass@compass
```

**Codex**. Afterwards, open `/hooks` in Codex and trust the Compass hooks; Codex skips them until you do.

```sh
codex plugin marketplace add codgician/compass
codex plugin add compass@compass
```

**omp**

```sh
omp plugin marketplace add codgician/compass
omp plugin install compass@compass
```

**pi**

```sh
pi install git:github.com/codgician/compass
```

**DeepSeek Harness (dsh)**. Clone this repository, then add this to `~/.dsh/cordis.patch.yml` with your own path:

```yaml
- insert:
    - id: compass
      name: /path/to/compass/plugin/extensions/dsh.ts
    - id: compass-skill
      name: '@deepseek-ai/dsh-skill-filesystem'
      config:
        providerName: compass
        includeDefaultRoots: false
        customSkillDirs: [/path/to/compass/plugin/skills]
```

**Antigravity CLI** (experimental: it installs, but has not been tested in a real session). Clone this repository, then run `agy plugin install /path/to/compass/plugin`.

**Nix**. The flake's default package has the CLI in `bin/compass` and the plugin, with Node.js included, in `share/compass`. Install the plugin either from there or with the commands above, not both, or every reminder appears twice.

```sh
nix run github:codgician/compass -- check
```

**Other agents** can follow the instructions that `compass init` adds to `AGENTS.md`. They get no automatic reminders, so rely on the CI check.

## Set up a repository

Ask your agent to set up Compass, or run:

```sh
compass init                       # records in docs/
compass init --root docs/compass   # when docs/ is already taken
```

This creates `compass.json`, empty record files and a GitHub workflow, and adds a few lines to `.gitignore` and `AGENTS.md`. It never overwrites a file. Commit the result.

If you installed only a plugin, `compass` may not be on your own shell's `PATH`; the agent knows where to find it.

## What agents do

| When | What happens |
|---|---|
| A session starts | The agent learns the current goal, pending inbox items and where the records are |
| You state a lasting constraint | The agent is reminded to record it, or to stage it in the inbox for you |
| The agent is about to finish | If the records are invalid, it is asked once to fix them |

On omp, the agent is also asked to review the records when code changed and no record did.

In repositories without `compass.json`, nothing happens.

## CI

`compass init` writes this workflow for repositories on GitHub:

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 2
    persist-credentials: false
- uses: codgician/compass@v1
```

It fails when the records are invalid. On pull requests it also adds a summary of changed records, and the decisions they affect, to the job summary. To pin a version, replace `v1` with a commit SHA.

## Update

| Installed with | Update with |
|---|---|
| Claude Code | `claude plugin update compass@compass`, or turn on auto-update in `/plugin` |
| Copilot CLI | `copilot plugin update compass@compass` |
| Codex | `codex plugin marketplace upgrade`, then `codex plugin add compass@compass` |
| omp | `omp plugin marketplace update`, then `omp plugin upgrade` |
| pi | `pi update --extensions` |
| dsh, Antigravity CLI | `git pull` in your clone; for Antigravity, install again |
| Nix | `nix flake update` |
| CI | Automatic with `@v1` |

Repositories need no changes. Records that pass the check keep passing in every 1.x release.

## Reference

- `compass help` lists every command.
- [Record format](plugin/skills/compass/format.md)
- [Compass's own records](docs/)
