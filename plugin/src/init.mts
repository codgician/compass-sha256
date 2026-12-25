import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { configFile, configVersion, defaultRoot, findProject, ifPresent, projectAt, requireRoot, type Project } from "./config.mts";
import { defaultBranch, git } from "./git.mts";
import { checkProject } from "./records.mts";

const home = "https://github.com/codgician/compass";

const goalsTemplate = `# Goals

<!--
Keep one current slice, with its exit criteria as a checklist:

  ## Active — <slice>
  - [ ] <criterion>

  ## Next — <slice>

\`compass advance\` marks the finished slice Done and starts the next one.
-->
`;

const agentsSection = ({ root, goals, principles }: Project) => `## Compass

This repository records its goals, principles, facts, decisions and specs in \`${root}/\` with [Compass](${home}).

- Before changing behavior, read \`${goals}\`, \`${principles}\`, and the decisions and specs you touch. Use the \`compass\` skill; without it, follow the [record format](${home}/blob/v1/plugin/skills/compass/format.md).
- When the owner states a lasting constraint, record it there instead of adding it to this file.
- Before handing off, run \`compass check\`. If the command is missing, see [Install](${home}#install).
`;

const workflow = (branch: string) => `name: Compass

on:
  pull_request:
  push:
    branches: [${branch}]

permissions:
  contents: read

jobs:
  compass:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 2
          persist-credentials: false
      - uses: codgician/compass@v1
`;

/** Set up the Git repository containing `start` (or `start` itself outside Git) without overwriting files. */
export function init(start: string, requestedRoot: string | undefined): void {
  const toplevel = git(start, "rev-parse", "--show-toplevel");
  const inGit = toplevel.status === 0;
  const repo = inGit ? toplevel.stdout.trim() : resolve(start);
  const existing = findProject(repo);
  if (existing && requestedRoot !== undefined && requestedRoot !== existing.root) {
    throw new Error(`${configFile} already sets root to ${JSON.stringify(existing.root)}`);
  }
  const project = existing ?? projectAt(repo, requireRoot(requestedRoot ?? defaultRoot));

  // Adopting files another tool owns would leave a repository whose first check fails.
  const { errors } = checkProject(project).graph;
  if (errors.length && !existing) {
    throw new Error(`${project.root}/ already has files that are not Compass records:\n${errors.join("\n")}\nChoose another directory, for example: compass init --root ${project.root}/compass`);
  }

  function create(path: string, text: string): void {
    const destination = join(repo, path);
    if (existsSync(destination)) {
      console.log(`kept     ${path}`);
      return;
    }
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, text, { flag: "wx" });
    console.log(`created  ${path}`);
  }

  function append(path: string, text: string, present: RegExp): void {
    const current = ifPresent(() => readFileSync(join(repo, path), "utf8"));
    if (current === undefined) {
      create(path, text);
    } else if (present.test(current)) {
      console.log(`kept     ${path}`);
    } else {
      const separator = !current ? "" : `${current.endsWith("\n") ? "" : "\n"}${text.startsWith("#") ? "\n" : ""}`;
      appendFileSync(join(repo, path), separator + text);
      console.log(`updated  ${path}`);
    }
  }

  create(configFile, `${JSON.stringify({ version: configVersion, root: project.root }, null, 2)}\n`);
  create(project.goals, goalsTemplate);
  create(project.principles, "# Principles\n");
  create(project.facts, "# Facts\n");
  append(".gitignore", ".compass/\n", /^\/?\.compass\/?\s*$/m);
  append("AGENTS.md", agentsSection(project), /^## Compass\s*$/m);
  if (inGit && (existsSync(join(repo, ".github")) || git(repo, "remote", "-v").stdout.includes("github.com"))) {
    const branch = defaultBranch(repo).replace(/^origin\//, "");
    create(".github/workflows/compass.yml", workflow(branch));
  } else {
    console.log("skipped  .github/workflows/compass.yml (no GitHub remote)");
  }
}
