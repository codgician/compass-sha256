import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Project } from "./config.mts";
import {
  decisionPath, dependencyKeys, goalState, loadGraph, references, scanGoals, validDate, workingSources,
  type ReferenceKey,
} from "./records.mts";

export type DecisionFields = Partial<Record<ReferenceKey, string[]>>;

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Read piped text; a terminal or closed stdin counts as empty. */
export function readStdin(): string {
  return process.stdin.isTTY ? "" : readFileSync(0, "utf8");
}

export function writeDecision(
  project: Project,
  id: string,
  fields: DecisionFields,
  date: string,
  prose: string,
  oldId?: string,
): void {
  const { repo } = project;
  const path = decisionPath(project, id);
  const destination = resolve(repo, path);
  if (existsSync(destination)) {
    throw new Error(`${path} already exists`);
  }
  if (!validDate(date)) {
    throw new Error("--date must be a valid calendar date (YYYY-MM-DD)");
  }

  const dependents: string[] = [];
  if (oldId) {
    const decisions = loadGraph(workingSources(project, "d"));
    if (decisions.errors.length) {
      throw new Error(decisions.errors.join("\n"));
    }
    const old = decisions.records.get(oldId);
    if (!old) {
      throw new Error(`${decisionPath(project, oldId)} does not exist`);
    }
    for (const key of dependencyKeys) {
      const inherited = references(old, key);
      if (!fields[key] && inherited.length) {
        fields[key] = inherited.map(({ id }) => id);
      }
    }
    fields.supersedes = [oldId];
    for (const record of decisions.records.values()) {
      if (record.id !== oldId && references(record, "depends").some(({ id }) => id === oldId)) {
        dependents.push(record.path);
      }
    }
  }
  if (!fields.principles) {
    throw new Error("--principles requires at least one principle ID");
  }
  for (const dependency of fields.depends ?? []) {
    if (dependency === id) {
      throw new Error(`--depends cannot reference itself (${id})`);
    }
    if (dependency === oldId || !existsSync(resolve(repo, decisionPath(project, dependency)))) {
      throw new Error(`--depends references a decision that will not be active: ${dependency}`);
    }
  }

  const supplied = prose.replace(/\r\n?/g, "\n");
  const body = supplied.trim()
    ? supplied.replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "")
    : "**Choice.** TBD.\n\n**Cost & rejected.** TBD.";
  const lines = ["---", `date: ${date}`];
  for (const key of [...dependencyKeys, "supersedes"] as const) {
    const ids = fields[key];
    if (ids) {
      lines.push(`${key}: [${ids.join(", ")}]`);
    }
  }
  lines.push("---", "", `# ${id}`, "", body, "");
  const text = lines.join("\n");
  const { errors } = loadGraph([{ path, kind: "d", text }]);
  if (errors.length) {
    throw new Error(errors.join("\n"));
  }

  mkdirSync(resolve(repo, project.decisions), { recursive: true });
  writeFileSync(destination, text, { flag: "wx" });
  if (oldId) {
    unlinkSync(resolve(repo, decisionPath(project, oldId)));
  }
  console.log(path);
  if (dependents.length) {
    console.error(`Update depends from ${String(oldId)} to ${id} in:\n${dependents.map((path) => `- ${path}`).join("\n")}`);
  }
}

export function advanceGoals({ repo, goals }: Project): void {
  const path = resolve(repo, goals);
  const text = readFileSync(path, "utf8");
  const lines = text.split(/\r\n|\n|\r/);
  const { active, next, unchecked } = scanGoals(lines);
  const [activeIndex] = active;
  if (activeIndex === undefined || active.length !== 1) {
    throw new Error(`${goals} must have exactly one Active slice to advance`);
  }
  if (unchecked.length) {
    const criteria = unchecked.map((index) => `${goals}:${String(index + 1)}: ${(lines[index] ?? "").trimStart()}`);
    throw new Error(`Cannot advance with unchecked Active criteria:\n${criteria.join("\n")}`);
  }
  if (next === undefined) {
    throw new Error(`${goals} has no Next slice to promote`);
  }
  lines[activeIndex] = (lines[activeIndex] ?? "").replace(goalState, "$1Done");
  lines[next] = (lines[next] ?? "").replace(goalState, "$1Active");
  writeFileSync(path, lines.join(text.match(/\r\n|\n|\r/)?.[0] ?? "\n"));
}
