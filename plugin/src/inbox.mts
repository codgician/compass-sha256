import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { ifPresent, type Project } from "./config.mts";
import { idPattern, loadGraph, workingSources } from "./records.mts";
import { today, writeDecision } from "./write.mts";

const recordKinds = { principle: "p", fact: "f", decision: "d", spec: "s" } as const;
const inboxKinds = ["principle", "goal", "decision", "spec", "fact"] as const;
type InboxKind = (typeof inboxKinds)[number];
export type InboxItem = {
  id: string;
  kind: InboxKind;
  slug: string;
  summary: string;
  quote?: string;
  source?: string;
  principles?: string[];
  body?: string;
  createdAt: string;
};

const inboxPath = ".compass/inbox.json";

export function loadInbox({ repo }: Project): InboxItem[] {
  const raw = ifPresent(() => readFileSync(resolve(repo, inboxPath), "utf8"));
  if (!raw) {
    return [];
  }
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error(`${inboxPath} must contain a JSON array`);
  }
  return parsed.map(parseItem);
}

function saveInbox({ repo }: Project, items: InboxItem[]): void {
  const path = resolve(repo, inboxPath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(items, null, 2)}\n`);
}

export function listInbox(project: Project, asJson: boolean): void {
  const items = loadInbox(project);
  if (asJson) {
    console.log(JSON.stringify(items, null, 2));
  } else {
    console.log(items.map((item) => `${item.id} — ${item.summary}`).join("\n") || "Compass inbox is empty.");
  }
}

function parseItem(candidate: unknown): InboxItem {
  if (!candidate || typeof candidate !== "object") {
    throw new Error("Each inbox candidate must be a JSON object");
  }
  const fields = new Map<string, unknown>(Object.entries(candidate));
  const text = (key: string) => {
    const value = fields.get(key);
    return typeof value === "string" ? value.trim() : "";
  };
  const kind = inboxKinds.find((kind) => kind === fields.get("kind"));
  const slug = text("slug");
  const summary = text("summary");
  if (!kind) {
    throw new Error(`Invalid inbox kind: ${JSON.stringify(fields.get("kind"))}`);
  }
  if (!idPattern.test(slug)) {
    throw new Error(`Invalid lowercase kebab-case slug: ${JSON.stringify(slug)}`);
  }
  if (!summary) {
    throw new Error(`Inbox candidate ${kind}:${slug} requires a non-empty summary`);
  }
  const createdAt = text("createdAt") || new Date().toISOString();
  const item: InboxItem = { id: `${kind}:${slug}`, kind, slug, summary, createdAt };
  for (const key of ["quote", "source", "body"] as const) {
    const value = text(key);
    if (value) {
      item[key] = value;
    }
  }
  const principles = fields.get("principles");
  if (Array.isArray(principles) && principles.length) {
    item.principles = principles.map((id: unknown) => String(id).trim()).filter(Boolean);
  }
  return item;
}

export function addToInbox(project: Project, input: string): void {
  if (!input.trim()) {
    throw new Error("Expected JSON candidate object or array on stdin");
  }
  const parsed: unknown = JSON.parse(input);
  const candidates: readonly unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const { records } = loadGraph(workingSources(project));
  const items = loadInbox(project);
  const pending = new Set(items.map((item) => item.id));
  const added: string[] = [];
  const skipped: string[] = [];
  for (const item of candidates.map(parseItem)) {
    if (pending.has(item.id) || records.has(item.slug)) {
      skipped.push(item.id);
      continue;
    }
    items.push(item);
    pending.add(item.id);
    added.push(item.id);
  }
  saveInbox(project, items);
  console.log(JSON.stringify({ added, skipped }));
}

export function resolveInbox(
  project: Project,
  id: string,
  action: "accept" | "reject",
  principles: string[] | undefined,
  date: string | undefined,
): void {
  const items = loadInbox(project);
  const item = items.find((item) => item.id === id);
  if (!item) {
    throw new Error(`Inbox item not found: ${id}`);
  }
  if (action === "reject") {
    console.log(`Rejected ${id}`);
  } else if (item.kind === "decision") {
    const chosen = principles ?? item.principles;
    if (!chosen?.length) {
      throw new Error(`Accepting decision ${id} requires --principles <slugs> (or principles on the inbox item)`);
    }
    const body = item.body ?? `**Choice.** ${item.summary}\n\n**Cost & rejected.** TBD.`;
    writeDecision(project, item.slug, { principles: chosen }, date ?? today(), body);
  } else if (item.kind === "goal") {
    // Goals have no IDs to look up, so hand back everything the item held.
    console.log(`Accepted ${id}. Update ${project.goals} with:\n${JSON.stringify(item, null, 2)}`);
  } else {
    // These records need evidence or a contract that only the author can write.
    const record = loadGraph(workingSources(project)).records.get(item.slug);
    if (record?.kind !== recordKinds[item.kind]) {
      const target = { principle: project.principles, fact: project.facts, spec: `${project.specs}/<area>.md` }[item.kind];
      throw new Error(`Add "## ${item.slug}" to ${target}, then accept ${id} again. The item stays in the inbox:\n${JSON.stringify(item, null, 2)}`);
    }
    console.log(`Accepted ${id} (${record.path}:${String(record.line)})`);
  }
  saveInbox(project, items.filter((other) => other !== item));
}
