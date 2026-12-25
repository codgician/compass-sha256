import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ifPresent, type Project } from "./config.mts";

export type Kind = "p" | "f" | "d" | "s";
export type ReferenceKey = keyof typeof referenceKinds;
type Reference = { id: string; line: number };
export type CompassRecord = {
  id: string;
  kind: Kind;
  path: string;
  line: number;
  text?: string;
  lead?: string;
  refs?: Partial<Record<ReferenceKey, Reference[]>>;
};
export type Source = { path: string; kind: Kind; text: string };
export type Graph = {
  records: Map<string, CompassRecord>;
  errors: string[];
  hasDecisions: boolean;
};
type ParseOptions = {
  keepContent?: true | string | undefined;
  onlyId?: string | undefined;
  citedFacts?: Set<string> | undefined;
};

export const ledgers = ({ principles, facts }: Project) => [[principles, "p"], [facts, "f"]] as const;
export const recordDirs = ({ decisions, specs }: Project) => [[decisions, "d"], [specs, "s"]] as const;
export const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const identifierPattern = /(?<![\w-])[a-z0-9]+(?:-[a-z0-9]+)*(?![\w-])/g;
const metadataPattern = /^- ([^:]+):[ \t]*(.*)$/s;
const requiredFields = {
  p: ["Boundary"],
  f: ["Context", "Evidence"],
} as const;
const optionalFields: Record<"p" | "f", readonly string[]> = {
  p: [],
  f: ["Probe"],
};
export const referenceKinds = {
  principles: "p",
  facts: "f",
  specs: "s",
  depends: "d",
  supersedes: "d",
} as const;
const kindNames = { p: "principle", f: "fact", d: "decision", s: "spec" } as const;
export const dependencyKeys = ["principles", "facts", "specs", "depends"] as const;
const noReferences: readonly Reference[] = [];

export function references(record: CompassRecord, key: ReferenceKey): readonly Reference[] {
  return record.refs?.[key] ?? noReferences;
}

function diagnostic(graph: Graph, path: string, line: number, message: string): void {
  graph.errors.push(`${path}:${String(line)}: ${message}`);
}

function registerRecord(graph: Graph, record: CompassRecord): boolean {
  const { id, path, line } = record;
  const previous = graph.records.get(id);
  if (previous) {
    diagnostic(graph, path, line, `duplicate ID ${id} (first defined at ${previous.path}:${String(previous.line)})`);
    return false;
  }
  graph.records.set(id, record);
  return true;
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function decisionPath({ decisions }: Project, id: string): string {
  return `${decisions}/${id}.md`;
}

export function referenceError(key: ReferenceKey, id: string): string | undefined {
  if (!idPattern.test(id)) {
    return `${key} expects lowercase kebab-case IDs; got ${JSON.stringify(id)}`;
  }
  return undefined;
}

function parseReferences(
  graph: Graph,
  record: CompassRecord,
  key: ReferenceKey,
  line: number,
  value: string,
): Reference[] {
  const refs: Reference[] = [];
  for (const token of value.split(",")) {
    const id = token.trim();
    const error = referenceError(key, id);
    if (error) {
      diagnostic(graph, record.path, line, error);
    } else {
      refs.push({ id, line });
    }
  }
  return refs;
}

function parseMetadata(
  graph: Graph,
  record: CompassRecord,
  required: readonly string[],
  lines: string[],
  start: number,
  end: number,
): void {
  const seen = new Set<string>();
  for (let i = start; i < end; i++) {
    const [, key = "", rawValue = ""] = metadataPattern.exec(lines[i] ?? "") ?? [];
    if (seen.has(key)) {
      diagnostic(graph, record.path, i + 1, `duplicate metadata key ${key}`);
      continue;
    }
    seen.add(key);
    const value = rawValue.trim();
    if (!required.includes(key) && !(record.kind === "f" && optionalFields.f.includes(key))) {
      diagnostic(graph, record.path, i + 1, `unknown metadata key ${key}`);
    } else if (key === "Context") {
      const date = /^([^;]+);\s*\S/.exec(value)?.[1];
      if (!date || !validDate(date)) {
        diagnostic(graph, record.path, i + 1, "Context must be a valid calendar date (YYYY-MM-DD) followed by ';' and a scope");
      }
    } else if (!value) {
      diagnostic(graph, record.path, i + 1, `${key} must not be empty`);
    }
  }
  for (const key of required) {
    if (!seen.has(key)) {
      diagnostic(graph, record.path, record.line, `${record.id} is missing ${key} metadata`);
    }
  }
}

function* markdownLines(
  lines: string[],
  start = 0,
  fenced?: Set<number>,
  unclosed?: (line: number) => void,
): Iterable<number> {
  let fence: { marker: string; length: number; line: number } | undefined;
  for (let i = start; i < lines.length; i++) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i] ?? "");
    const markers = delimiter?.[1];
    const suffix = delimiter?.[2] ?? "";
    if (fence) {
      fenced?.add(i);
      if (markers && markers.charAt(0) === fence.marker && markers.length >= fence.length && !suffix.trim()) {
        fence = undefined;
      }
    } else if (markers && (markers.startsWith("~") || !suffix.includes("`"))) {
      fence = { marker: markers.charAt(0), length: markers.length, line: i + 1 };
      fenced?.add(i);
    } else {
      yield i;
    }
  }
  if (fence) {
    unclosed?.(fence.line);
  }
}

function leadSentence(lines: string[], fenced: Set<number>, start: number, end: number): string {
  let stop = start + 1;
  while (stop < end && lines[stop]?.trim() && !fenced.has(stop)) {
    stop++;
  }
  const paragraph = lines.slice(start, stop).join(" ").trim().replace(/\s+/g, " ");
  return paragraph.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? paragraph;
}

function parseDecision(graph: Graph, { path, text }: Source, { keepContent, onlyId }: ParseOptions): void {
  const id = path.slice(path.lastIndexOf("/") + 1, -3);
  if (!idPattern.test(id)) {
    diagnostic(graph, path, 1, "invalid decision filename; expected a lowercase kebab-case slug followed by .md");
    return;
  }
  if (onlyId && id !== onlyId) {
    return;
  }

  const lines = text.split(/\r\n|\n|\r/);
  if (lines[0] !== "---") {
    diagnostic(graph, path, 1, "decision frontmatter must start with '---' on line 1");
    return;
  }
  const close = lines.indexOf("---", 1);
  if (close === -1) {
    diagnostic(graph, path, 1, "unclosed decision frontmatter; expected closing '---'");
    return;
  }

  const record: CompassRecord = { id, kind: "d", path, line: 1 };
  if (!registerRecord(graph, record)) {
    return;
  }
  const seen = new Set<string>();
  for (let i = 1; i < close; i++) {
    const field = /^([^:\s]+):(?:[ \t]+(.*))?$/.exec(lines[i] ?? "");
    if (!field) {
      diagnostic(graph, path, i + 1, "frontmatter fields must be single-line 'key: value' entries");
      continue;
    }
    const [, key = "", rawValue = ""] = field;
    if (seen.has(key)) {
      diagnostic(graph, path, i + 1, `duplicate frontmatter key ${key}`);
      continue;
    }
    seen.add(key);
    const value = rawValue.trim();
    if (key === "date") {
      if (!validDate(value)) {
        diagnostic(graph, path, i + 1, "date must be a valid calendar date (YYYY-MM-DD)");
      }
    } else if (Object.hasOwn(referenceKinds, key)) {
      const list = /^\[(.*)\]$/.exec(value)?.[1]?.trim();
      if (!list || list.endsWith(",")) {
        diagnostic(graph, path, i + 1, `${key} must be a non-empty inline list without a trailing comma`);
      } else {
        const ref = key as ReferenceKey;
        (record.refs ??= {})[ref] = parseReferences(graph, record, ref, i + 1, list);
      }
    } else {
      diagnostic(graph, path, i + 1, `unknown frontmatter key ${key}`);
    }
  }
  for (const key of ["date", "principles"]) {
    if (!seen.has(key)) {
      diagnostic(graph, path, 1, `${id} is missing ${key} frontmatter`);
    }
  }

  let start = close + 1;
  while (start < lines.length && !lines[start]?.trim()) {
    start++;
  }
  const heading = lines[start] ?? "";
  if (!/^#[ \t]+(.+?)\s*$/.test(heading) || heading.slice(1).trim() !== id) {
    diagnostic(graph, path, Math.min(start + 1, lines.length), `decision body must start with '# ${id}'`);
    return;
  }

  const retainContent = keepContent === true || keepContent === id;
  const fenced = retainContent ? new Set<number>() : undefined;
  let prose: number | undefined;
  for (const i of markdownLines(lines, start + 1, fenced, (line) => {
    diagnostic(graph, path, line, "unclosed code fence");
  })) {
    const line = lines[i] ?? "";
    if (prose === undefined && line.trim() && !/^ {0,3}#{1,6}(?=[ \t]|$)/.test(line)) {
      prose = i;
    }
  }
  if (prose === undefined) {
    diagnostic(graph, path, start + 1, `${id} must have a non-empty prose body`);
  }
  if (fenced) {
    let end = lines.length;
    while (end > start + 1 && !lines[end - 1]?.trim()) {
      end--;
    }
    record.text = lines.slice(0, end).join("\n");
    if (prose !== undefined) {
      record.lead = leadSentence(lines, fenced, prose, end);
    }
  }
}

function parseSource(
  graph: Graph,
  { path, kind, text }: Source,
  { keepContent, onlyId, citedFacts }: ParseOptions,
): void {
  if (kind === "d") {
    parseDecision(graph, { path, kind, text }, { keepContent, onlyId });
    return;
  }
  const required = kind === "s" ? undefined : requiredFields[kind];
  const lines = text.split(/\r\n|\n|\r/);
  const fenced = new Set<number>();
  let heading: { id: string; index: number } | undefined;

  function finish(end: number): void {
    if (!heading || (onlyId && heading.id !== onlyId)) {
      return;
    }
    const { id, index } = heading;
    const record: CompassRecord = { id, kind, path, line: index + 1 };
    if (!registerRecord(graph, record)) {
      return;
    }
    let start = index + 1;
    while (start < end && !lines[start]?.trim()) {
      start++;
    }
    while (end > start && !lines[end - 1]?.trim()) {
      end--;
    }
    const retainContent = keepContent === true || keepContent === id;
    if (retainContent) {
      record.text = lines.slice(start, end).join("\n");
    }

    if (required === undefined) {
      if (start === end) {
        diagnostic(graph, path, record.line, `${id} must have a non-empty body`);
      }
      if (retainContent) {
        while (start < end) {
          const line = lines[start] ?? "";
          if (line.trim() && !fenced.has(start) && !/^ {0,3}#{3,6}(?=[ \t]|$)/.test(line)) {
            break;
          }
          start++;
        }
        if (start < end) {
          record.lead = leadSentence(lines, fenced, start, end).replace(/^(?:[-+*]|\d+[.)])\s+/, "");
        }
      }
      return;
    }
    let metadataStart = end;
    while (metadataStart > start && !fenced.has(metadataStart - 1) && metadataPattern.test(lines[metadataStart - 1] ?? "")) {
      metadataStart--;
    }
    parseMetadata(graph, record, required, lines, metadataStart, end);
    while (start < metadataStart && (!lines[start]?.trim() || fenced.has(start))) {
      start++;
    }
    if (start === metadataStart) {
      diagnostic(graph, path, record.line, `${id} must have non-empty prose before metadata`);
    } else if (retainContent) {
      record.lead = leadSentence(lines, fenced, start, metadataStart);
    }
  }

  for (const i of markdownLines(lines, 0, fenced, (line) => {
    diagnostic(graph, path, line, "unclosed code fence");
  })) {
    const line = lines[i] ?? "";
    if (kind === "s" && citedFacts) {
      // Fact ledgers are loaded before the spec directories.
      for (const [id] of line.matchAll(identifierPattern)) {
        if (graph.records.get(id)?.kind === "f") {
          citedFacts.add(id);
        }
      }
    }
    const h2 = /^ {0,3}##(?=[ \t]|$)/.exec(line);
    if (!h2) {
      continue;
    }
    const id = line.slice(h2[0].length).trim();
    finish(i);
    if (!idPattern.test(id)) {
      diagnostic(graph, path, i + 1, `malformed H2; expected a lowercase kebab-case record ID, got ${JSON.stringify(id)}`);
      heading = undefined;
    } else {
      heading = { id, index: i };
    }
  }
  finish(lines.length);
}

export function loadGraph(sources: Iterable<Source>, options: ParseOptions = {}): Graph {
  const graph: Graph = { records: new Map(), errors: [], hasDecisions: false };
  for (const source of sources) {
    if (source.kind === "d") {
      graph.hasDecisions = true;
    }
    parseSource(graph, source, options);
  }
  return graph;
}

function validateActiveDecisions(graph: Graph): void {
  for (const record of graph.records.values()) {
    if (record.kind !== "d") {
      continue;
    }
    for (const { id, line } of references(record, "supersedes")) {
      const target = graph.records.get(id);
      if (target?.kind === "d") {
        diagnostic(graph, record.path, line, `superseded decision '${id}' must be removed from active ${record.path.slice(0, record.path.lastIndexOf("/") + 1)}`);
      } else if (target) {
        diagnostic(graph, record.path, line, `supersedes references ${id}, which is not a decision`);
      }
    }
    for (const key of dependencyKeys) {
      for (const { id, line } of references(record, key)) {
        const target = graph.records.get(id);
        if (!target) {
          diagnostic(graph, record.path, line, `${key} references missing record ${id}`);
        } else if (target.kind !== referenceKinds[key]) {
          diagnostic(graph, record.path, line, `${key} references ${id}, which is not a ${kindNames[referenceKinds[key]]}`);
        } else if (id === record.id) {
          diagnostic(graph, record.path, line, `depends cannot reference itself (${id})`);
        }
      }
    }
  }
}

export function* workingSources(project: Project, selected?: Kind): Iterable<Source> {
  for (const [path, kind] of ledgers(project)) {
    if (selected && selected !== kind) {
      continue;
    }
    const text = ifPresent(() => readFileSync(resolve(project.repo, path), "utf8"));
    if (text !== undefined) {
      yield { path, kind, text };
    }
  }
  for (const [dir, kind] of recordDirs(project)) {
    if (selected && selected !== kind) {
      continue;
    }
    const files = ifPresent(() => readdirSync(resolve(project.repo, dir), { withFileTypes: true }));
    if (!files) {
      continue;
    }
    const names = files.filter((file) => file.isFile() && file.name.endsWith(".md")).map((file) => file.name).sort();
    for (const name of names) {
      const path = `${dir}/${name}`;
      yield { path, kind, text: readFileSync(resolve(project.repo, path), "utf8") };
    }
  }
}

export const goalState = /^( {0,3}##[ \t]+)(Active|Next)\b/i;

/** Locate goal slices and the unchecked criteria of Active ones, all as line indexes. */
export function scanGoals(lines: string[]) {
  const active: number[] = [];
  const unchecked: number[] = [];
  let next: number | undefined;
  let inActive = false;
  for (const index of markdownLines(lines)) {
    const line = lines[index] ?? "";
    if (/^ {0,3}#{1,2}(?=[ \t]|$)/.test(line)) {
      const state = goalState.exec(line)?.[2]?.toLowerCase();
      inActive = state === "active";
      if (inActive) {
        active.push(index);
      }
      if (state === "next") {
        next ??= index;
      }
    } else if (inActive && /^[ \t]*- \[ \](?=[ \t]|$)/.test(line)) {
      unchecked.push(index);
    }
  }
  return { active, next, unchecked };
}

export function activeGoal({ repo, goals }: Project): string | undefined {
  const lines = ifPresent(() => readFileSync(resolve(repo, goals), "utf8"))?.split(/\r\n|\n|\r/) ?? [];
  const [index] = scanGoals(lines).active;
  return index === undefined ? undefined : lines[index]?.trim();
}

/** Load and validate the working tree. Problems are in `graph.errors`. */
export function checkProject(project: Project, options?: ParseOptions): { graph: Graph; citedFacts: Set<string> } {
  const citedFacts = new Set<string>();
  const graph = loadGraph(workingSources(project), { ...options, citedFacts });
  validateActiveDecisions(graph);
  const goals = ifPresent(() => readFileSync(resolve(project.repo, project.goals), "utf8"));
  if (goals !== undefined) {
    for (const index of scanGoals(goals.split(/\r\n|\n|\r/)).active.slice(1)) {
      diagnostic(graph, project.goals, index + 1, `multiple Active slices in ${project.goals}; keep at most one Active slice at a time`);
    }
  }
  return { graph, citedFacts };
}
