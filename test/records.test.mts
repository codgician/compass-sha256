import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../plugin/src/main.mjs", import.meta.url));
const env = { ...process.env };
delete env.GITHUB_STEP_SUMMARY;
delete env.GITHUB_SHA;
delete env.GITHUB_SERVER_URL;
delete env.GITHUB_REPOSITORY;

function fixture(t: TestContext): string {
  const repo = mkdtempSync(join(tmpdir(), "compass-test-"));
  writeFileSync(join(repo, "compass.json"), JSON.stringify({ version: 1 }));
  t.after(() => {
    rmSync(repo, { recursive: true, force: true });
  });
  return repo;
}

function put(repo: string, file: string, text: string): void {
  const path = join(repo, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

function commit(repo: string, message = "Test snapshot"): string {
  git(repo, "add", "--all");
  git(repo, "-c", "user.name=Compass Test", "-c", "user.email=compass@example.invalid",
    "-c", `core.hooksPath=${join(repo, ".disabled-hooks")}`, "commit", "--quiet",
    "--allow-empty", "--no-gpg-sign", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

function compassWithInput(repo: string, input: string | undefined, ...args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args, "--repo", repo], {
    encoding: "utf8",
    input,
    env,
  });
  if (result.error) {
    throw result.error;
  }
  return result;
}

function compass(repo: string, ...args: string[]) {
  return compassWithInput(repo, undefined, ...args);
}

const principles = "# Principles\n\n## clean-use\n\nLet owners use the session. Limit friction.\n\n- Boundary: Local access\n";
const facts = "# Facts\n\n## obs\n\nThe session starts quickly.\n\n- Context: 2024-02-29; Client v1 on Linux\n- Evidence: Cold-start measurements\n";
const specs = "# Session\n\n## session\n\n### Startup\n\n- Requirement: Open the session on demand.\n";

function decision(id: string, ...metadata: string[]): string {
  return [
    "---", "date: 2024-02-29", "principles: [clean-use]", ...metadata, "---", "",
    `# ${id}`, "", "**Choice.** Open the session on demand. Keep it local.", "",
  ].join("\n");
}

void test("check accepts empty ledgers before the first commit", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", "# Principles\n");
  put(repo, "docs/facts.md", "# Facts\n");
  const result = compass(repo, "check");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "Compass check passed: 0 principles, 0 facts, 0 decisions, 0 specs");
});

void test("check ignores fenced H2s and treats spec bullets as prose", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", [
    "# Principles", "", "## clean-use", "", "Let owners use the session.", "",
    "````md", "## This is not a record", "```", "~~~", "## also-hidden", "````", "",
    "~~~md", "## tilde-hidden", "~~~~", "", "- Boundary: Local access", "", "",
  ].join("\n"));
  put(repo, "docs/goals.md", "# Goals & Scope\n\n## Current Goals\n\nSupport local session access.\n\n## clean-use\n\nThis heading is not a principle record.\n");
  put(repo, "docs/facts.md", facts);
  put(repo, "docs/decisions/open.md", decision("open", "facts: [obs]", "specs: [session]"));
  put(repo, "docs/decisions/nested/not-a-decision.md", "Outside the Compass glob\n");
  put(repo, "docs/specs/session.md", specs);
  put(repo, "docs/specs/nested/not-a-ledger.md", "## Outside the Compass glob\n");
  const result = compass(repo, "check");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "Compass check passed: 1 principles, 1 facts, 1 decisions, 1 specs");
});

void test("check reports malformed records and fences at their source lines", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", [
    "# Principles", "## Invalid Heading", "## clean-use", "Use the session.", "- Boundary: Local access",
    "## bad--slug", "## empty", "- Boundary: Local access", "",
    "## fenced-prose", "```", "Text inside the fence is not prose.", "```", "- Boundary: Local access", "",
  ].join("\n"));
  put(repo, "docs/facts.md", facts.replace("2024-02-29", "2026-02-30"));
  put(repo, "docs/decisions/bad-date.md", decision("bad-date").replace("2024-02-29", "2026-02-30"));
  put(repo, "docs/decisions/no-date.md", decision("no-date").replace("date: 2024-02-29\n", ""));
  put(repo, "docs/decisions/no-principles.md", decision("no-principles").replace("principles: [clean-use]\n", ""));
  put(repo, "docs/specs/a.md", specs);
  put(repo, "docs/specs/b.md", "# Duplicate\n## session\nDuplicate body.\n");
  put(repo, "docs/specs/c.md", "# Examples\n~~~~md\n## Hidden\n~~~\n");
  const result = compass(repo, "check");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /docs\/principles\.md:2: .*malformed H2/);
  assert.match(result.stderr, /docs\/principles\.md:6: .*malformed H2/);
  assert.match(result.stderr, /docs\/principles\.md:7: .*non-empty prose/);
  assert.match(result.stderr, /docs\/principles\.md:10: .*non-empty prose/);
  assert.match(result.stderr, /docs\/facts\.md:7: Context .*valid calendar date/);
  assert.match(result.stderr, /docs\/decisions\/bad-date\.md:2: date must be a valid calendar date/);
  assert.match(result.stderr, /docs\/decisions\/no-date\.md:1: no-date is missing date frontmatter/);
  assert.match(result.stderr, /docs\/decisions\/no-principles\.md:1: no-principles is missing principles frontmatter/);
  assert.match(result.stderr, /docs\/specs\/b\.md:2: duplicate ID session/);
  assert.match(result.stderr, /docs\/specs\/c\.md:2: unclosed code fence/);
});

void test("check requires globally unique slugs across record homes", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/facts.md", facts.replace("## obs", "## clean-use"));
  put(repo, "docs/decisions/clean-use.md", decision("clean-use"));
  put(repo, "docs/specs/session.md", specs.replace("## session", "## clean-use"));

  const result = compass(repo, "check");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /docs\/facts\.md:3: duplicate ID clean-use \(first defined at docs\/principles\.md:3\)/);
  assert.match(result.stderr, /docs\/decisions\/clean-use\.md:1: duplicate ID clean-use \(first defined at docs\/principles\.md:3\)/);
  assert.match(result.stderr, /docs\/specs\/session\.md:3: duplicate ID clean-use \(first defined at docs\/principles\.md:3\)/);
});

void test("check rejects duplicate and unknown metadata and bad IDs", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", `${principles}- Boundary: Another boundary\n- Unexpected: Value\n`);
  put(repo, "docs/specs/session.md", specs);
  put(repo, "docs/decisions/first.md", [
    "---", "date: 2024-02-29", "principles: [clean-use., , session]", "principles: [clean-use]", "other: value",
    "facts: []", "specs: [session,]", "depends: parent", "supersedes:", "  - old", "---", "",
    "# first", "", "Start here.", "",
  ].join("\n"));
  const result = compass(repo, "check");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /docs\/principles\.md:8: duplicate metadata key Boundary/);
  assert.match(result.stderr, /docs\/principles\.md:9: unknown metadata key Unexpected/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:3: principles expects lowercase kebab-case IDs; got "clean-use\."/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:3: principles expects lowercase kebab-case IDs; got ""/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:3: principles references session, which is not a principle/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:4: duplicate frontmatter key principles/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:5: unknown frontmatter key other/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:6: facts must be a non-empty inline list/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:7: specs .*without a trailing comma/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:8: depends must be a non-empty inline list/);
  assert.match(result.stderr, /docs\/decisions\/first\.md:10: frontmatter fields must be single-line/);
});

void test("check rejects invalid decision filenames, delimiters, headings and empty bodies", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/decisions/bad--slug.md", decision("bad--slug"));
  put(repo, "docs/decisions/no-opener.md", `\n${decision("no-opener")}`);
  put(repo, "docs/decisions/unclosed.md", decision("unclosed").replace("\n---\n", "\n"));
  put(repo, "docs/decisions/mismatch.md", decision("other"));
  put(repo, "docs/decisions/empty.md", decision("empty").replace(/\*\*Choice\..*\n/, "```md\nNot prose.\n```\n"));

  const result = compass(repo, "check");
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /docs\/decisions\/bad--slug\.md:1: invalid decision filename/);
  assert.match(result.stderr, /docs\/decisions\/no-opener\.md:1: decision frontmatter must start/);
  assert.match(result.stderr, /docs\/decisions\/unclosed\.md:1: unclosed decision frontmatter/);
  assert.match(result.stderr, /docs\/decisions\/mismatch\.md:6: decision body must start with '# mismatch'/);
  assert.match(result.stderr, /docs\/decisions\/empty\.md:6: .*must have a non-empty prose body/);
});

void test("check accepts superseding a retired decision but rejects keeping it active", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/decisions/current.md", decision("current", "supersedes: [old]"));
  const retired = compass(repo, "check");
  assert.equal(retired.status, 0, retired.stderr);

  const old = decision("old", "facts: [removed-fact]", "specs: [removed-spec]").replace("clean-use", "removed-principle");
  put(repo, "docs/decisions/old.md", old);
  const stillActive = compass(repo, "check");
  assert.equal(stillActive.status, 1, stillActive.stdout);
  assert.match(stillActive.stderr, /docs\/decisions\/current\.md:4: superseded decision 'old' must be removed from active docs\/decisions\//);
  assert.match(stillActive.stderr, /principles references missing record removed-principle/);
  assert.match(stillActive.stderr, /facts references missing record removed-fact/);
  assert.match(stillActive.stderr, /specs references missing record removed-spec/);
});

void test("check resolves Depends only to other active decisions", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/decisions/policy.md", decision("policy"));
  put(repo, "docs/decisions/access.md", decision("access", "supersedes: [retired]"));
  put(repo, "docs/decisions/open.md", decision("open", "depends: [policy, access]"));
  const valid = compass(repo, "check");
  assert.equal(valid.status, 0, valid.stderr);

  put(repo, "docs/decisions/open.md", decision("open", "depends: [retired, open, clean-use]"));
  const invalid = compass(repo, "check");
  assert.equal(invalid.status, 1, invalid.stdout);
  assert.match(invalid.stderr, /docs\/decisions\/open\.md:4: depends references missing record retired/);
  assert.match(invalid.stderr, /docs\/decisions\/open\.md:4: depends cannot reference itself \(open\)/);
  assert.match(invalid.stderr, /docs\/decisions\/open\.md:4: depends references clean-use, which is not a decision/);
});

void test("check counts spec prose but not fenced examples or partial IDs as fact citations", (t) => {
  const repo = fixture(t);
  put(repo, "docs/facts.md", `${facts}\n## runtime\n\nRuntime is limited.\n\n- Context: 2024-02-29; Client v1 on Linux\n- Evidence: Runtime measurements\n`);
  put(repo, "docs/specs/session.md", `${specs}\nSee \`obs\`, pre-runtime, runtime-summary, pre_runtime, and runtime_summary.\n\n\`\`\`\nruntime\n\`\`\`\n`);
  const result = compass(repo, "check");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Note: 1 uncited fact: runtime$/m);
});

void test("diff against an empty base surfaces all records and appends the brief", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  const base = commit(repo);
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/facts.md", facts);
  put(repo, "docs/decisions/policy.md", decision("policy"));
  put(repo, "docs/decisions/open.md", decision("open", "facts: [obs]", "specs: [session]", "depends: [policy]", "supersedes: [old]"));
  put(repo, "docs/specs/session.md", specs);
  const summary = join(repo, "summary.md");
  writeFileSync(summary, "Previous step.\n\n");

  const result = compass(repo, "diff", "--base", base, "--summary-file", summary);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^# Compass review: Owner Judgment First/);
  assert.match(result.stdout, /^## Changed Principles & Decisions$/m);
  assert.match(result.stdout, /\*\*Added\*\* `clean-use` \(`docs\/principles\.md`\) — Let owners use the session\.$/m);
  assert.match(result.stdout, /\*\*Added\*\* `open` .* — \*\*Choice\.\*\* Open the session on demand\. .*Principles: \[`clean-use`\]\(<docs\/principles\.md#clean-use>\)/);
  assert.match(result.stdout, /\*\*Added\*\* `open` .*Specs: \[`session`\]\(<docs\/specs\/session\.md#session>\) · Depends: \[`policy`\]\(<docs\/decisions\/policy\.md#policy>\)/);
  assert.match(result.stdout, /\*\*Added\*\* `obs` \(`docs\/facts\.md`\) — The session starts quickly\.$/m);
  assert.match(result.stdout, /\*\*Added\*\* `session` \(`docs\/specs\/session\.md`\) — Requirement: Open the session on demand\.$/m);
  assert.doesNotMatch(result.stdout, /Note: old was not present in base/);
  assert.equal(readFileSync(summary, "utf8"), `Previous step.\n\n${result.stdout}`);
});

void test("diff requires an actual base and checks the working tree before resolving it", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  commit(repo);
  const missing = compass(repo, "diff", "--base", "missing-ref");
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /Cannot resolve Compass diff base "missing-ref".*Fetch.*--base <rev>/);
  const noMergeBase = compass(repo, "diff");
  assert.equal(noMergeBase.status, 1);
  assert.equal(noMergeBase.stdout, "");
  assert.match(noMergeBase.stderr, /Cannot find a merge base for HEAD and origin\/main.*Fetch.*--base <rev>/);

  put(repo, "docs/principles.md", `${principles}\n## Invalid heading\n`);
  const invalid = compass(repo, "diff", "--base", "missing-ref");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /^docs\/principles\.md:9: malformed H2/);
  assert.doesNotMatch(invalid.stderr, /Cannot resolve Compass diff base/);
});

void test("diff keeps former decisions and dropped links visible after a fact edit", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/facts.md", facts);
  put(repo, "docs/specs/session.md", specs);
  put(repo, "docs/decisions/old.md", decision("old", "facts: [obs]"));
  put(repo, "docs/decisions/removed.md", decision("removed", "facts: [obs]"));
  put(repo, "docs/decisions/detached.md", decision("detached", "facts: [obs]"));
  const base = commit(repo);

  put(repo, "docs/facts.md", facts.replace("quickly", "in under one second"));
  rmSync(join(repo, "docs/decisions/old.md"));
  rmSync(join(repo, "docs/decisions/removed.md"));
  const current = decision("current", "facts: [obs]", "supersedes: [old, unknown]");
  put(repo, "docs/decisions/current.md", current);
  put(repo, "docs/decisions/detached.md", decision("detached"));
  const result = compass(repo, "diff", "--base", base);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\*\*Edited\*\* `obs` \(`docs\/facts\.md`\)/);
  assert.doesNotMatch(result.stdout, /`session`/);
  assert.match(result.stdout, /\*\*Retired\*\* `old`/);
  assert.match(result.stdout, /\*\*Retired\*\* `removed`/);
  assert.match(result.stdout, /\*\*Added\*\* `current` \(supersedes \[`old`\]\(<docs\/decisions\/old\.md#old>\), `unknown`\)/);
  assert.match(result.stdout, /Note: unknown was not present in base/);
  assert.doesNotMatch(result.stdout, /Note: old was not present in base/);
  const impacts = /### Current\n([\s\S]*?)### Former\n([\s\S]*?)## Fact & Spec changes/.exec(result.stdout);
  assert.ok(impacts, result.stdout);
  const [, currentImpacts = "", formerImpacts = ""] = impacts;
  assert.match(currentImpacts, /`current`.*`obs`/);
  assert.match(currentImpacts, /`detached`.*\(removed link: obs\)/);
  assert.doesNotMatch(currentImpacts, /`old`|`removed`/);
  assert.match(formerImpacts, /`old`.*`obs`/);
  assert.match(formerImpacts, /`removed`.*`obs`/);
  assert.doesNotMatch(formerImpacts, /`current`|`detached`/);
});

void test("diff shows added and removed lines when a decision drops a reopen condition", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/specs/session.md", specs);
  put(repo, "docs/decisions/policy.md", decision("policy"));
  const open = decision("open", "specs: [session]", "depends: [policy]");
  const before = open.replace("Keep it local.", "Keep it local.\n\n**Reopen if.** Offline use is required.");
  put(repo, "docs/decisions/open.md", before);
  const base = commit(repo);

  put(repo, "docs/decisions/open.md", open.replace("Keep it local.", "Require local confirmation."));
  const result = compass(repo, "diff", "--base", base);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\*\*Edited\*\* `open` .*Specs: \[`session`\]\(<docs\/specs\/session\.md#session>\) · Depends: \[`policy`\]\(<docs\/decisions\/policy\.md#policy>\)\n\n {2}```diff\n/);
  assert.match(result.stdout, /^ {2}- \*\*Reopen if\.\*\* Offline use is required\.$/m);
  assert.match(result.stdout, /^ {2}\+ \*\*Choice\.\*\* Open the session on demand\. Require local confirmation\.$/m);
});

void test("diff flags a decision when its cited spec changes", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/specs/session.md", specs);
  put(repo, "docs/decisions/open.md", decision("open", "specs: [session]"));
  const base = commit(repo);

  put(repo, "docs/specs/session.md", specs.replace("on demand", "after approval"));
  const result = compass(repo, "diff", "--base", base);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /### Current\n\n- .*`open`.* — `session` · governing Decision unchanged — verify clarification vs policy change\n/);
  assert.match(result.stdout, /^ {2}- - Requirement: Open the session on demand\.$/m);
  assert.match(result.stdout, /^ {2}\+ - Requirement: Open the session after approval\.$/m);
});

void test("diff flags dependencies on edited and retired decisions", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  const policy = decision("policy");
  put(repo, "docs/decisions/policy.md", policy);
  put(repo, "docs/decisions/access.md", decision("access", "depends: [policy]"));
  put(repo, "docs/decisions/legacy.md", decision("legacy"));
  put(repo, "docs/decisions/open.md", decision("open", "depends: [legacy]"));
  const base = commit(repo);

  const editedPolicy = policy.replace("Keep it local.", "Require local confirmation.");
  rmSync(join(repo, "docs/decisions/legacy.md"));
  put(repo, "docs/decisions/policy.md", editedPolicy);
  put(repo, "docs/decisions/open.md", decision("open"));
  const result = compass(repo, "diff", "--base", base);
  assert.equal(result.status, 0, result.stderr);
  const impacts = /### Current\n([\s\S]*?)### Former\n/.exec(result.stdout);
  assert.ok(impacts, result.stdout);
  const [, currentImpacts = ""] = impacts;
  assert.match(currentImpacts, /`access`.* — `policy`/);
  assert.match(currentImpacts, /`open`.* — \(removed link: legacy\)/);
});

void test("diff of unchanged records emits only the owner prompt", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  const base = commit(repo);
  put(repo, "docs/principles.md", principles.replace("# Principles", "# Product Principles"));
  const result = compass(repo, "diff", "--base", base);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trimEnd().split("\n").length, 2);
  assert.match(result.stdout, /No Compass records changed\..*change a contract, rely on new external evidence, or make a lasting choice\?/);
});

void test("diff flags a goals-only edit without reading goals as records", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/goals.md", "# Goals & Scope\n\n## Current Goals\n\nSupport local sessions.\n");
  const base = commit(repo);
  put(repo, "docs/goals.md", "# Goals & Scope\n\n## Extensibility Horizon\n\nKeep session boundaries clean.\n");

  const result = compass(repo, "diff", "--base", base);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^## Changed Principles & Decisions\n\n- \*\*Edited\*\* docs\/goals\.md \(Goals & Roadmap updated\)$/m);
});

void test("diff rejects decisions without required Principles in the base", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  const current = decision("open");
  put(repo, "docs/decisions/open.md", current.replace("principles: [clean-use]\n", ""));
  const base = commit(repo);
  put(repo, "docs/decisions/open.md", current);

  const result = compass(repo, "diff", "--base", base);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /^Invalid Compass diff base /);
  assert.match(result.stderr, /docs\/decisions\/open\.md:1: open is missing principles frontmatter/);
});

void test("history shows an active record's working location and latest committed text", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/specs/session.md", specs);
  commit(repo, "Add session spec");
  put(repo, "docs/facts.md", facts);
  commit(repo, "Record startup observation");
  put(repo, "docs/specs/session.md", specs.replace("## session", "\n## session").replace("on demand", "after approval"));

  const result = compass(repo, "history", "session");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^session is active at docs\/specs\/session\.md:4$/m);
  assert.match(result.stdout, /^[0-9a-f]+ \d{4}-\d{2}-\d{2} Add session spec$/m);
  assert.match(result.stdout, /Latest recorded text .*:docs\/specs\/session\.md\):\n## session\n\n### Startup\n\n- Requirement: Open the session on demand\./);
  assert.doesNotMatch(result.stdout, /after approval|Record startup observation/);

  const observation = compass(repo, "history", "obs");
  assert.equal(observation.status, 0, observation.stderr);
  assert.match(observation.stdout, /^obs is active at docs\/facts\.md:3$/m);
  assert.match(observation.stdout, /^[0-9a-f]+ \d{4}-\d{2}-\d{2} Record startup observation$/m);
  assert.match(observation.stdout, /Latest recorded text .*:docs\/facts\.md\):\n## obs\n\nThe session starts quickly\./);
  assert.doesNotMatch(observation.stdout, /Add session spec/);
});

void test("history traces a retired decision through prose edits and shows its active replacement", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  const initial = decision("old");
  put(repo, "docs/decisions/old.md", initial);
  commit(repo, "Introduce old decision");
  const revised = initial.replace("Keep it local.", "Use the local console.");
  put(repo, "docs/decisions/old.md", revised);
  commit(repo, "Clarify old decision");
  put(repo, "notes.txt", "Unrelated change.\n");
  const latest = commit(repo, "Update unrelated notes");
  rmSync(join(repo, "docs/decisions/old.md"));
  put(repo, "docs/decisions/new.md", decision("new", "supersedes: [old]"));
  commit(repo, "Retire old decision");
  put(repo, "docs/decisions/old-prefix.md", decision("old-prefix"));
  commit(repo, "Add another decision with the same ID prefix");

  const result = compass(repo, "history", "old");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /old is not active in docs\/\nReplacement chain: old -> new \(active at docs\/decisions\/new\.md:1\)/);
  assert.match(result.stdout, /Retire old decision\n[^\n]+ Clarify old decision\n[^\n]+ Introduce old decision\n/);
  assert.ok(result.stdout.includes(`Latest recorded text (${latest.slice(0, 12)}:docs/decisions/old.md):\n${revised}`), result.stdout);
  assert.doesNotMatch(result.stdout, /Update unrelated notes|same ID prefix|Keep it local\./);
});

void test("history traces replacements through multiple retired decision records", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/decisions/a.md", decision("a"));
  commit(repo, "Introduce a");
  rmSync(join(repo, "docs/decisions/a.md"));
  put(repo, "docs/decisions/b.md", decision("b", "supersedes: [a]"));
  commit(repo, "Replace a with b");
  rmSync(join(repo, "docs/decisions/b.md"));
  put(repo, "docs/decisions/c.md", decision("c", "supersedes: [b]"));
  commit(repo, "Replace b with c");

  const result = compass(repo, "history", "a");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Replacement chain: a -> b -> c \(active at docs\/decisions\/c\.md:1\)$/m);
});

void test("history reports working records in an unborn repo and rejects malformed IDs", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  const working = compass(repo, "history", "clean-use");
  assert.equal(working.status, 0, working.stderr);
  assert.match(working.stdout, /clean-use is active at docs\/principles\.md:3\nNo Git history yet\./);

  const invalid = compass(repo, "history", "clean-use--bad");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Expected a Compass record ID .*got "clean-use--bad"/);
});

void test("check rejects multiple Active slices in docs/goals.md", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/goals.md", "# Goals\n\n## Active — Slice 1\n\nDo A.\n\n## Active — Slice 2\n\nDo B.\n");
  const result = compass(repo, "check");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /docs\/goals\.md:7: multiple Active slices in docs\/goals\.md/);
});

void test("diff splits long edited paragraphs by sentence and flags unchanged governing decisions on spec edits", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  const longSpec = "## session\n\nFirst long sentence stays completely untouched across this revision so it should not clutter the diff excerpt. Second sentence requires explicit `force: true` before taking over an active user session. Third long sentence also stays untouched across this revision and must remain hidden in the excerpt.\n";
  put(repo, "docs/specs/session.md", longSpec);
  put(repo, "docs/decisions/open.md", decision("open", "specs: [session]"));
  commit(repo, "Add baseline");
  put(repo, "docs/specs/session.md", longSpec.replace(
    "Second sentence requires explicit `force: true` before taking over an active user session.",
    "Second sentence automatically takes over without confirmation."
  ));

  const result = compass(repo, "diff", "--base", "HEAD");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /- Second sentence requires explicit `force: true` before taking over an active user session\./);
  assert.match(result.stdout, /\+ Second sentence automatically takes over without confirmation\./);
  assert.doesNotMatch(result.stdout, /First long sentence stays completely untouched/);
  assert.match(result.stdout, /`open`.*`session`.*governing Decision unchanged/);
});

void test("check and diff flag ungoverned specs and diff shows goals.md changed lines", (t) => {
  const repo = fixture(t);
  git(repo, "init", "--quiet");
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/goals.md", "# Goals\n\n## Active — Slice 1\n\n- [ ] Ship core.\n\n## Next — Slice 2\n\n- [ ] Ship extras.\n");
  commit(repo, "Add baseline");

  put(repo, "docs/goals.md", "# Goals\n\n## Done — Slice 1\n\n- [ ] Ship core.\n\n## Active — Slice 2\n\n- [ ] Ship extras.\n");
  put(repo, "docs/specs/backdoor.md", "## backdoor\n\nSkip checks.\n");

  const checked = compass(repo, "check");
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /Note: 1 ungoverned spec: backdoor/);

  const diffed = compass(repo, "diff", "--base", "HEAD");
  assert.equal(diffed.status, 0, diffed.stderr);
  assert.match(diffed.stdout, /- ## Active — Slice 1/);
  assert.match(diffed.stdout, /\+ ## Active — Slice 2/);
  assert.match(diffed.stdout, /backdoor.*ungoverned \(no active Decision cites this Spec\)/);
});

void test("add decision writes piped prose and refuses to overwrite it", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", principles);
  put(repo, "docs/facts.md", facts);
  put(repo, "docs/specs/session.md", specs);
  const prose = "**Choice.** Use the owner's session.\n\n**Cost & rejected.** No remote fallback.\n";
  const created = compassWithInput(repo, prose, "add", "decision", "open", "--principles", "clean-use",
    "--facts", "obs", "--specs", "session", "--date", "2024-02-29");
  assert.equal(created.status, 0, created.stderr);
  assert.equal(created.stdout.trim(), "docs/decisions/open.md");
  const path = join(repo, "docs/decisions/open.md");
  const expected = `---\ndate: 2024-02-29\nprinciples: [clean-use]\nfacts: [obs]\nspecs: [session]\n---\n\n# open\n\n${prose}`;
  assert.equal(readFileSync(path, "utf8"), expected);
  const checked = compass(repo, "check");
  assert.equal(checked.status, 0, checked.stderr);

  const duplicate = compass(repo, "add", "decision", "open", "--principles", "clean-use");
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /docs\/decisions\/open\.md already exists/);
  assert.equal(readFileSync(path, "utf8"), expected);
});

void test("supersede retires the old file, inherits its references and lists dependents", (t) => {
  const repo = fixture(t);
  const dependent = decision("dependent", "depends: [old]");
  put(repo, "docs/decisions/parent.md", decision("parent"));
  put(repo, "docs/decisions/old.md", decision("old", "facts: [obs]", "specs: [session]",
    "depends: [parent]", "supersedes: [earlier]"));
  put(repo, "docs/decisions/dependent.md", dependent);

  const result = compass(repo, "supersede", "old", "new", "--date", "2024-03-01");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "docs/decisions/new.md");
  assert.match(result.stderr, /Update depends from old to new in:\n- docs\/decisions\/dependent\.md/);
  assert.equal(existsSync(join(repo, "docs/decisions/old.md")), false);
  assert.equal(readFileSync(join(repo, "docs/decisions/dependent.md"), "utf8"), dependent);
  assert.equal(readFileSync(join(repo, "docs/decisions/new.md"), "utf8"), [
    "---", "date: 2024-03-01", "principles: [clean-use]", "facts: [obs]", "specs: [session]",
    "depends: [parent]", "supersedes: [old]", "---", "", "# new", "",
    "**Choice.** TBD.", "", "**Cost & rejected.** TBD.", "",
  ].join("\n"));
});

void test("advance refuses unfinished criteria and promotes only the first real Next slice", (t) => {
  const repo = fixture(t);
  const text = [
    "# Goals", "", "## Active — Core", "", "### Exit criteria", "", "- [x] Build.", "- [ ] Verify.", "",
    "```md", "## Next — Example", "- [ ] Example only.", "```", "",
    "## Next — Extras", "", "- [ ] Ship extras.", "", "## Next — Polish", "", "- [ ] Polish.", "",
  ].join("\r\n");
  put(repo, "docs/goals.md", text);
  const path = join(repo, "docs/goals.md");
  const blocked = compass(repo, "advance");
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /docs\/goals\.md:8: - \[ \] Verify\./);
  assert.doesNotMatch(blocked.stderr, /Example only|Ship extras/);
  assert.equal(readFileSync(path, "utf8"), text);

  const completed = text.replace("- [ ] Verify.", "- [x] Verify.");
  put(repo, "docs/goals.md", completed);
  const advanced = compass(repo, "advance");
  assert.equal(advanced.status, 0, advanced.stderr);
  assert.equal(readFileSync(path, "utf8"), completed
    .replace("## Active — Core", "## Done — Core")
    .replace("## Next — Extras", "## Active — Extras"));
});

void test("context --json emits active goals and record index for harness adapters", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", "# Principles\n\n## clean-use\n\nKeep usage clear.\n\n- Boundary: Stay lean.\n");
  put(repo, "docs/goals.md", "# Goals\n\n## Active — Core\n\n- [ ] Ship.\n");
  put(repo, "docs/decisions/local-only.md", decision("local-only"));
  const result = compass(repo, "context", "--json");
  assert.equal(result.status, 0, result.stderr);
  const ctx = JSON.parse(result.stdout) as {
    goals: { active: string | null };
    principles: { id: string }[];
    decisions: { id: string }[];
  };
  assert.equal(ctx.goals.active, "## Active — Core");
  assert.deepEqual(ctx.principles.map((p) => p.id), ["clean-use"]);
  assert.deepEqual(ctx.decisions.map((d) => d.id), ["local-only"]);
});

void test("inbox add deduplicates candidates and resolve --accept writes a valid decision", (t) => {
  const repo = fixture(t);
  put(repo, "docs/principles.md", "# Principles\n\n## clean-use\n\nKeep usage clear.\n\n- Boundary: Stay lean.\n");
  const payload = JSON.stringify([
    {
      kind: "decision",
      slug: "node-test-only",
      summary: "Use node:test only and forbid Python tests.",
      principles: ["clean-use"],
      source: "omp",
    },
    {
      kind: "goal",
      slug: "skip-hosted-mode",
      summary: "Keep hosted SaaS out of scope.",
    },
  ]);
  const added = compassWithInput(repo, payload, "inbox", "add");
  assert.equal(added.status, 0, added.stderr);
  assert.deepEqual(JSON.parse(added.stdout), {
    added: ["decision:node-test-only", "goal:skip-hosted-mode"],
    skipped: [],
  });

  const dup = compassWithInput(repo, payload, "inbox", "add");
  assert.equal(dup.status, 0, dup.stderr);
  assert.deepEqual(JSON.parse(dup.stdout), {
    added: [],
    skipped: ["decision:node-test-only", "goal:skip-hosted-mode"],
  });

  const listed = compass(repo, "inbox", "list", "--json");
  assert.equal(listed.status, 0, listed.stderr);
  const items: unknown = JSON.parse(listed.stdout);
  assert.ok(Array.isArray(items));
  assert.equal(items.length, 2);

  const accepted = compass(repo, "inbox", "resolve", "decision:node-test-only", "--accept", "--date", "2026-12-12");
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(accepted.stdout.trim(), "docs/decisions/node-test-only.md");
  const checked = compass(repo, "check");
  assert.equal(checked.status, 0, checked.stderr);

  const rejected = compass(repo, "inbox", "resolve", "goal:skip-hosted-mode", "--reject");
  assert.equal(rejected.status, 0, rejected.stderr);
  const empty = compass(repo, "inbox", "list", "--json");
  assert.deepEqual(JSON.parse(empty.stdout), []);
});
