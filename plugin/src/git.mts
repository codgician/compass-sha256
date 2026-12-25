import { spawnSync } from "node:child_process";
import { configFile, parseConfig, projectAt, type Project } from "./config.mts";
import { ledgers, recordDirs, type Kind, type Source } from "./records.mts";

// Revision paths start with `./` and diffs use `--relative` so a project below the Git root resolves too.

export function git(repo: string, ...args: string[]) {
  const result = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.error) {
    throw result.error;
  }
  return result;
}

export function gitOutput(repo: string, ...args: [string, ...string[]]): string {
  const { status, stdout, stderr } = git(repo, ...args);
  if (status !== 0) {
    throw new Error(`git ${args[0]} failed: ${stderr.trim() || "no output"}`);
  }
  return stdout;
}

/** The remote-tracking default branch, or `origin/main` when the clone does not say. */
export function defaultBranch(repo: string): string {
  const head = git(repo, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
  if (head.status === 0) {
    return head.stdout.trim();
  }
  const { status } = git(repo, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/master");
  return status === 0 && git(repo, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/main").status !== 0
    ? "origin/master"
    : "origin/main";
}

export function resolveBase(repo: string, rev: string | undefined): string {
  const branch = rev === undefined ? defaultBranch(repo) : "";
  const result = rev === undefined
    ? git(repo, "merge-base", "HEAD", branch)
    : git(repo, "rev-parse", "--verify", "--end-of-options", `${rev}^{commit}`);
  if (result.status !== 0) {
    const reason = rev === undefined
      ? `Cannot find a merge base for HEAD and ${branch}.`
      : `Cannot resolve Compass diff base ${JSON.stringify(rev)} to a commit.`;
    throw new Error(`${reason} Fetch the required Git history or pass --base <rev> naming an existing commit.`);
  }
  return result.stdout.trim();
}

export function revisionFile(repo: string, revision: string, path: string): string | undefined {
  return gitOutput(repo, "ls-tree", "--name-only", revision, "--", path)
    ? gitOutput(repo, "show", `${revision}:./${path}`)
    : undefined;
}

/** The project as `revision` configured it, so a moved record directory still compares. */
export function projectAtRevision(project: Project, revision: string): Project {
  const config = revisionFile(project.repo, revision, configFile);
  return config === undefined ? project : projectAt(project.repo, parseConfig(config));
}

export function revisionSource(repo: string, revision: string, path: string, kind: Kind): Source {
  return { path, kind, text: gitOutput(repo, "show", `${revision}:./${path}`) };
}

export function* revisionSources(project: Project, revision: string, onlyDecision?: string): Iterable<Source> {
  const { repo } = project;
  const paths = new Set(gitOutput(repo, "ls-tree", "-r", "--name-only", "-z", revision, "--",
    project.principles, project.facts, onlyDecision ?? project.decisions, project.specs).split("\0"));
  if (onlyDecision && paths.has(onlyDecision)) {
    yield revisionSource(repo, revision, onlyDecision, "d");
  }
  for (const [path, kind] of ledgers(project)) {
    if (paths.has(path)) {
      yield revisionSource(repo, revision, path, kind);
    }
  }
  for (const [dir, dirKind] of recordDirs(project)) {
    if (onlyDecision && dirKind === "d") {
      continue;
    }
    for (const path of paths) {
      if (path.startsWith(`${dir}/`) && path.endsWith(".md") && !path.includes("/", dir.length + 1)) {
        yield revisionSource(repo, revision, path, dirKind);
      }
    }
  }
}
