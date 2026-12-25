import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ifPresent, type Project } from "./config.mts";
import { git, gitOutput, projectAtRevision, resolveBase, revisionFile, revisionSource, revisionSources } from "./git.mts";
import {
  activeGoal, checkProject, decisionPath, dependencyKeys, loadGraph, referenceKinds, references, workingSources,
  type CompassRecord, type Graph, type Kind,
} from "./records.mts";

/** Validate the working tree and print a summary or its errors. */
export function showCheck(project: Project): number {
  const { graph, citedFacts } = checkProject(project);
  if (graph.errors.length) {
    console.error(graph.errors.join("\n"));
    return 1;
  }
  const ids: Record<Kind, string[]> = { p: [], f: [], d: [], s: [] };
  const governedSpecs = new Set<string>();
  for (const record of graph.records.values()) {
    ids[record.kind].push(record.id);
    for (const { id } of references(record, "facts")) {
      citedFacts.add(id);
    }
    for (const { id } of references(record, "specs")) {
      governedSpecs.add(id);
    }
  }
  console.log(`Compass check passed: ${String(ids.p.length)} principles, ${String(ids.f.length)} facts, ${String(ids.d.length)} decisions, ${String(ids.s.length)} specs`);
  for (const [label, noun, unused] of [
    ["uncited", "fact", ids.f.filter((id) => !citedFacts.has(id))],
    ["ungoverned", "spec", ids.s.filter((id) => !governedSpecs.has(id))],
  ] as const) {
    if (unused.length) {
      console.log(`Note: ${String(unused.length)} ${label} ${noun}${unused.length === 1 ? "" : "s"}: ${unused.join(", ")}`);
    }
  }
  return 0;
}

/** Validate the working tree, then print what changed since `rev` for an owner to review. */
export function showDiff(project: Project, rev: string | undefined, summaryFile: string | undefined): number {
  const { graph: head } = checkProject(project, { keepContent: true });
  if (head.errors.length) {
    console.error(head.errors.join("\n"));
    return 1;
  }
  const baseRevision = resolveBase(project.repo, rev);
  const baseProject = projectAtRevision(project, baseRevision);
  const base = loadGraph(revisionSources(baseProject, baseRevision), { keepContent: true });
  if (base.errors.length) {
    console.error(`Invalid Compass diff base ${baseRevision}:\n${base.errors.join("\n")}`);
    return 1;
  }
  const brief = renderBrief(project, base, head, baseRevision, goalsChangeNote(project, baseProject, baseRevision));
  if (summaryFile) {
    appendFileSync(summaryFile, brief);
  }
  process.stdout.write(brief);
  return 0;
}

export function showContext(project: Project, asJson: boolean): void {
  const { records, errors } = loadGraph(workingSources(project), { keepContent: true });
  if (errors.length) {
    throw new Error(errors.join("\n"));
  }
  const byKind = (kind: Kind) => [...records.values()]
    .filter((record) => record.kind === kind)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((record) => ({ id: record.id, path: record.path, lead: record.lead ?? "" }));
  const active = activeGoal(project) ?? null;
  const payload = {
    goals: { active },
    principles: byKind("p"),
    decisions: byKind("d"),
    specs: byKind("s"),
    facts: byKind("f"),
  };
  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  const lines = active ? [`Active Goal: ${active}`] : [];
  for (const [label, items] of [
    ["Principles", payload.principles],
    ["Decisions", payload.decisions],
    ["Specs", payload.specs],
    ["Facts", payload.facts],
  ] as const) {
    lines.push(`${label} (${String(items.length)}):`);
    for (const { id, lead } of items) {
      lines.push(`- ${id}${lead ? `: ${lead}` : ""}`);
    }
  }
  console.log(lines.join("\n"));
}

function goalsChangeNote({ repo, goals }: Project, baseProject: Project, baseRevision: string): string | undefined {
  const before = revisionFile(repo, baseRevision, baseProject.goals);
  const after = ifPresent(() => readFileSync(resolve(repo, goals), "utf8"));
  if (before === after) {
    return;
  }
  const label = before === undefined ? "Added" : after === undefined ? "Removed" : "Edited";
  let note = `- **${label}** ${goals} (Goals & Roadmap updated)`;
  if (before !== undefined && after !== undefined) {
    const excerpt = changedLineExcerpt(before.replace(/\r\n?/g, "\n"), after.replace(/\r\n?/g, "\n"));
    if (excerpt.length) {
      note += `\n\n  \`\`\`diff\n  ${excerpt.join("\n  ")}\n  \`\`\``;
    }
  }
  return note;
}

function collectReplacements(graph: Graph, replacements: Map<string, Set<string>>): void {
  for (const record of graph.records.values()) {
    for (const { id } of references(record, "supersedes")) {
      let successors = replacements.get(id);
      if (!successors) {
        replacements.set(id, successors = new Set());
      }
      successors.add(record.id);
    }
  }
}

function showReplacementChains(id: string, working: Graph, replacements: Map<string, Set<string>>): void {
  const chain = [id];
  function visit(current: string): void {
    const successors = replacements.get(current);
    if (!successors) {
      if (chain.length > 1) {
        const record = working.records.get(current);
        const location = record?.kind === "d" ? ` (active at ${record.path}:${String(record.line)})` : "";
        console.log(`Replacement chain: ${chain.join(" -> ")}${location}`);
      }
      return;
    }
    for (const successor of successors) {
      if (chain.includes(successor)) {
        continue;
      }
      chain.push(successor);
      visit(successor);
      chain.pop();
    }
  }
  visit(id);
}

function* historyCommits(repo: string, ...pathspecs: string[]) {
  const commits = gitOutput(repo, "log", "--full-history", "--date-order", "--date=short", "--format=%H%x09%P%x09%h %ad %s", "--", ...pathspecs);
  for (const line of commits.trimEnd().split("\n")) {
    if (!line) {
      continue;
    }
    // The Git format and regex fix the three capture positions.
    const [, revision, parentIds, label] = /^([^\t]+)\t([^\t]*)\t(.*)$/.exec(line) as
      (RegExpExecArray & [string, string, string, string]);
    yield { revision, parentIds, label };
  }
}

function collectHistoricalReplacements({ repo, decisions }: Project, replacements: Map<string, Set<string>>): void {
  const decisionsGlob = `:(glob)${decisions}/*.md`;
  // Only commits that touch supersedes fields can contribute historical replacement edges.
  const fieldChange = ["--no-renames", "-G", "^supersedes:"];
  const revisions = gitOutput(repo, "log", "--full-history", "--root", "-m", ...fieldChange, "--format=%H", "--", decisionsGlob);
  for (const revision of new Set(revisions.trimEnd().split("\n"))) {
    if (!revision) {
      continue;
    }
    const paths = gitOutput(repo, "diff-tree", "--root", "-m", "--no-commit-id", "-r", "--relative", "--name-only", "-z",
      "--diff-filter=AMT", ...fieldChange, revision, "--", decisionsGlob);
    for (const changed of new Set(paths.split("\0"))) {
      if (changed) {
        collectReplacements(loadGraph([revisionSource(repo, revision, changed, "d")]), replacements);
      }
    }
  }
}

export function showHistory(project: Project, id: string): void {
  const { repo } = project;
  const working = loadGraph(workingSources(project));
  const active = working.records.get(id);
  console.log(active ? `${id} is active at ${active.path}:${String(active.line)}` : `${id} is not active in ${project.root}/`);
  const replacements = new Map<string, Set<string>>();
  collectReplacements(working, replacements);

  const head = git(repo, "rev-parse", "--verify", "--quiet", "HEAD");
  if (head.status === 1) {
    showReplacementChains(id, working, replacements);
    console.log("No Git history yet.");
    return;
  }
  if (head.status !== 0) {
    throw new Error(`git rev-parse failed: ${head.stderr.trim() || "no output"}`);
  }

  const headRevision = head.stdout.trim();
  const path = decisionPath(project, id);
  const snapshots = new Map<string, CompassRecord | undefined>();
  let sawDecision = active?.kind === "d";
  function snapshot(revision: string): CompassRecord | undefined {
    if (!snapshots.has(revision)) {
      let record: CompassRecord | undefined;
      for (const source of revisionSources(project, revision, path)) {
        if (source.kind === "d") {
          sawDecision = true;
          record = { id, kind: "d", path, line: 1, text: source.text };
        } else {
          record = loadGraph([source], { keepContent: id, onlyId: id }).records.get(id);
        }
        if (record) {
          break;
        }
      }
      snapshots.set(revision, record);
    }
    return snapshots.get(revision);
  }

  const headRecord = snapshot(headRevision);
  let latest = headRecord && { revision: headRevision, record: headRecord };
  const changes: string[] = [];
  for (const { revision, parentIds, label } of historyCommits(repo, path, project.principles, project.facts, `:(glob)${project.specs}/*.md`)) {
    const record = snapshot(revision);
    if (!latest && record) {
      latest = { revision, record };
    }
    const parents = parentIds ? parentIds.split(" ") : [];
    let unchanged = !parents.length && !record;
    for (const parent of parents) {
      const previous = snapshot(parent);
      if (!latest && previous) {
        latest = { revision: parent, record: previous };
      }
      unchanged ||= previous?.path === record?.path && previous?.text === record?.text;
      if (latest && unchanged) {
        break;
      }
    }
    if (!unchanged) {
      changes.push(label);
    }
  }

  if (sawDecision || (!active && !latest) || replacements.has(id)) {
    collectHistoricalReplacements(project, replacements);
    showReplacementChains(id, working, replacements);
  }
  if (changes.length) {
    console.log(`Git history for ${id}:\n${changes.join("\n")}`);
  } else {
    console.log(`No Git history for ${id}.`);
  }
  if (latest) {
    const { revision, record } = latest;
    const text = record.kind === "d" ? (record.text ?? "").trimEnd() : `## ${id}\n\n${String(record.text)}`;
    console.log(`\nLatest recorded text (${revision.slice(0, 12)}:${record.path}):\n${text}`);
  }
}

// A two-sided item is edited; a one-sided item is added or removed.
type Change =
  | { before: CompassRecord; after?: CompassRecord }
  | { before?: undefined; after: CompassRecord };

function changedRecords(base: Graph, head: Graph): Change[] {
  const changes: Change[] = [];
  for (const [id, after] of head.records) {
    const before = base.records.get(id);
    if (!before) {
      changes.push({ after });
    } else if (before.text !== after.text || before.path !== after.path) {
      changes.push({ before, after });
    }
  }
  for (const [id, before] of base.records) {
    if (!head.records.has(id)) {
      changes.push({ before });
    }
  }
  return changes;
}

/** Link records to GitHub at a revision when running there, otherwise to the working tree. */
function recordLinker(repo: string): (record: CompassRecord, revision: string | undefined) => string {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY } = process.env;
  const site = GITHUB_SERVER_URL && GITHUB_REPOSITORY ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/blob/` : undefined;
  const subdirectory = site ? gitOutput(repo, "rev-parse", "--show-prefix").trim() : "";
  return (record, revision) => {
    const [prefix, file] = site && revision ? [`${site}${revision}/`, subdirectory + record.path] : ["", record.path];
    return `[\`${record.id}\`](<${prefix}${file.split("/").map(encodeURIComponent).join("/")}#${record.id}>)`;
  };
}

function splitDiffUnits(text: string): string[] {
  const units: string[] = [];
  for (const line of text.split("\n")) {
    if (line.length > 140 && !/^(?:#|[-*]\s+[A-Z][a-z]+:)/.test(line)) {
      const sentences = line.split(/(?<=[.!?])\s+(?=[A-Z`"**])/);
      if (sentences.length > 1) {
        units.push(...sentences);
        continue;
      }
    }
    units.push(line);
  }
  return units;
}

function changedLineExcerpt(before: string, after: string): string[] {
  if (before === after) {
    return [];
  }
  const oldLines = splitDiffUnits(before);
  const newLines = splitDiffUnits(after);
  let start = 0;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (start < oldEnd && start < newEnd && oldLines[start] === newLines[start]) {
    start++;
  }
  while (start < oldEnd && start < newEnd && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  // Align the changed middle by longest common subsequence so unchanged interior lines do not use the excerpt budget.
  const width = newEnd - start + 1;
  const common = start < oldEnd && start < newEnd ? new Uint32Array((oldEnd - start + 1) * width) : undefined;
  if (common) {
    for (let i = oldEnd - 1; i >= start; i--) {
      for (let j = newEnd - 1; j >= start; j--) {
        const cell = (i - start) * width + j - start;
        common[cell] = oldLines[i] === newLines[j]
          ? 1 + (common[cell + width + 1] ?? 0)
          : Math.max(common[cell + width] ?? 0, common[cell + 1] ?? 0);
      }
    }
  }

  const excerpt: string[] = [];
  let i = start;
  let j = start;
  while (i < oldEnd || j < newEnd) {
    if (i < oldEnd && j < newEnd && oldLines[i] === newLines[j]) {
      i++;
      j++;
      continue;
    }
    if (excerpt.length === 6) {
      excerpt.push("…");
      break;
    }
    const cell = (i - start) * width + j - start;
    if (j === newEnd || (i < oldEnd && common && (common[cell + width] ?? 0) >= (common[cell + 1] ?? 0))) {
      excerpt.push(`- ${oldLines[i++] ?? ""}`);
    } else {
      excerpt.push(`+ ${newLines[j++] ?? ""}`);
    }
  }
  return excerpt;
}

function renderBrief({ repo }: Project, base: Graph, head: Graph, baseRevision: string, goalsChange: string | undefined): string {
  const title = "# Compass review: Owner Judgment First";
  const changes = changedRecords(base, head);
  if (!changes.length && !goalsChange) {
    return `${title}\nNo Compass records changed. Does this PR change a contract, rely on new external evidence, or make a lasting choice?\n`;
  }

  const recordLink = recordLinker(repo);
  const headRevision = process.env.GITHUB_SHA;
  const ownerChanges: string[] = goalsChange ? [goalsChange] : [];
  const supportingChanges: string[] = [];
  const changedInputs = new Set<string>();
  const changedDecisions = new Set<string>();
  const governedSpecs = new Set<string>();
  for (const record of head.records.values()) {
    if (record.kind === "d") {
      for (const { id } of references(record, "specs")) {
        governedSpecs.add(id);
      }
    }
  }
  for (const { before, after } of changes) {
    if (after?.kind === "d") {
      changedDecisions.add(after.id);
    }
    const record = before ? (after ?? before) : after;
    const label = before ? (after ? "Edited" : record.kind === "d" ? "Retired" : "Removed") : "Added";
    const path = before && after && before.path !== after.path
      ? `\`${before.path}\` → \`${after.path}\``
      : `\`${record.path}\``;
    let item = `- **${label}** \`${record.id}\``;
    const supersedes = after && references(after, "supersedes");
    if (supersedes?.length) {
      const notes: string[] = [];
      const links = supersedes.map(({ id }) => {
        const historical = base.records.get(id);
        if (historical?.kind === "d") {
          return recordLink(historical, baseRevision);
        }
        if (base.hasDecisions) {
          notes.push(`Note: ${id} was not present in base`);
        }
        return `\`${id}\``;
      });
      item += ` (supersedes ${links.join(", ")})`;
      if (notes.length) {
        item += ` · ${notes.join("; ")}`;
      }
    }
    item += ` (${path})`;
    if (before) {
      changedInputs.add(record.id);
    }
    if (!before && record.lead) {
      item += ` — ${record.lead}`;
    }
    if (after && record.kind === "s" && !governedSpecs.has(record.id)) {
      item += " · ungoverned (no active Decision cites this Spec)";
    }
    if (record.kind === "p" || record.kind === "d") {
      if (!after && record.lead) {
        item += ` — ${record.lead}`;
      }
      for (const [key, label] of [["principles", "Principles"], ["specs", "Specs"], ["depends", "Depends"]] as const) {
        const refs = references(record, key);
        if (!refs.length) {
          continue;
        }
        const links = refs.map(({ id }) => {
          const target = (after ? head : base).records.get(id);
          return target?.kind === referenceKinds[key] ? recordLink(target, after ? headRevision : baseRevision) : `\`${id}\``;
        });
        item += ` · ${label}: ${links.join(", ")}`;
      }
    }
    if (before && after) {
      const excerpt = changedLineExcerpt(before.text ?? "", after.text ?? "");
      if (excerpt.length) {
        item += `\n\n  \`\`\`diff\n  ${excerpt.join("\n  ")}\n  \`\`\``;
      }
    }
    (record.kind === "p" || record.kind === "d" ? ownerChanges : supportingChanges).push(item);
  }

  const current: string[] = [];
  const former: string[] = [];
  function addImpact(record: CompassRecord, previous: CompassRecord | undefined, live: boolean): void {
    const inputs = new Map<string, boolean>();
    for (const key of dependencyKeys) {
      if (previous) {
        for (const { id } of references(previous, key)) {
          if (changedInputs.has(id)) {
            inputs.set(id, live);
          }
        }
      }
      if (live) {
        for (const { id } of references(record, key)) {
          if (changedInputs.has(id)) {
            inputs.set(id, false);
          }
        }
      }
    }
    if (!inputs.size) {
      return;
    }
    const link = recordLink(record, live ? headRevision : baseRevision);
    const reasons = [...inputs].map(([id, removed]) => removed ? `(removed link: ${id})` : `\`${id}\``);
    const specUnchangedDecision = live
      && !changedDecisions.has(record.id)
      && [...inputs.keys()].some((id) => head.records.get(id)?.kind === "s" || base.records.get(id)?.kind === "s");
    const note = specUnchangedDecision
      ? " · governing Decision unchanged — verify clarification vs policy change"
      : "";
    (live ? current : former).push(`- ${link} — ${reasons.join(", ")}${note}`);
  }
  if (changedInputs.size) {
    for (const record of head.records.values()) {
      if (record.kind === "d") {
        addImpact(record, base.records.get(record.id), true);
      }
    }
    for (const record of base.records.values()) {
      if (record.kind === "d" && !head.records.has(record.id)) {
        addImpact(record, record, false);
      }
    }
  }

  return [
    title,
    "## Changed Principles & Decisions",
    ownerChanges.join("\n") || "None.",
    "## Impacted Decisions",
    "### Current",
    current.join("\n") || "None.",
    "### Former",
    former.join("\n") || "None.",
    "## Fact & Spec changes",
    supportingChanges.join("\n") || "None.",
  ].join("\n\n") + "\n";
}
