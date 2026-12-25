import { resolve } from "node:path";
import { parseArgs } from "node:util";
import plugin from "../.claude-plugin/plugin.json" with { type: "json" };
import { errorMessage, requireProject } from "./config.mts";
import { answerHook, hookEvents, type HookEvent } from "./hook.mts";
import { addToInbox, listInbox, resolveInbox } from "./inbox.mts";
import { init } from "./init.mts";
import { dependencyKeys, idPattern, referenceError, type ReferenceKey } from "./records.mts";
import { showCheck, showContext, showDiff, showHistory } from "./review.mts";
import { advanceGoals, readStdin, today, writeDecision, type DecisionFields } from "./write.mts";

const usage = `Usage: compass <command> [options]

  init [--root <dir>]                     Set up this repository (default root: docs)
  check                                   Validate the records
  diff [--base <rev>]                     Summarize record changes for review
       [--summary-file <path>]
  history <slug>                          Trace a record, including retired ones
  context [--json]                        List the active goal and records

  add decision <slug> --principles <slugs> [--facts <slugs>] [--specs <slugs>]
       [--depends <slugs>] [--date <YYYY-MM-DD>]        Prose on stdin
  supersede <old-slug> <new-slug> [same options]        Prose on stdin
  advance                                 Finish the Active goal and start the Next one

  inbox add                               Stage records; JSON on stdin
  inbox list [--json]
  inbox resolve <kind:slug> (--accept | --reject) [--principles <slugs>] [--date <YYYY-MM-DD>]

  hook (session-start | prompt | stop)    Answer an agent hook; JSON on stdin

Every command except hook accepts --repo <path> (default: the current directory).`;

const options = {
  repo: { type: "string" },
  root: { type: "string" },
  base: { type: "string" },
  "summary-file": { type: "string" },
  principles: { type: "string" },
  facts: { type: "string" },
  specs: { type: "string" },
  depends: { type: "string" },
  date: { type: "string" },
  json: { type: "boolean" },
  accept: { type: "boolean" },
  reject: { type: "boolean" },
} as const;
type Option = keyof typeof options;
const decisionOptions: Option[] = [...dependencyKeys, "date"];

/** Parse a command that takes exactly `operands` positional arguments and only the listed options. */
function parse(args: string[], operands: number, ...allowed: Option[]) {
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  for (const name of Object.keys(values)) {
    if (name !== "repo" && !allowed.includes(name as Option)) {
      throw new Error(`Unknown option --${name}\n\n${usage}`);
    }
  }
  if (positionals.length !== operands) {
    throw new Error(usage);
  }
  return { values, positionals, repo: resolve(values.repo ?? ".") };
}

function requireId(id: string | undefined): string {
  if (!id || !idPattern.test(id)) {
    throw new Error(`Expected a Compass record ID in lowercase kebab-case; got ${JSON.stringify(id ?? "")}`);
  }
  return id;
}

function idList(key: ReferenceKey, value: string): string[] {
  const ids = value.split(",").map((id) => id.trim());
  for (const id of ids) {
    const error = referenceError(key, id);
    if (error) {
      throw new Error(`--${error}`);
    }
  }
  return ids;
}

function decisionFields(values: Partial<Record<ReferenceKey, string>>): DecisionFields {
  const fields: DecisionFields = {};
  for (const key of dependencyKeys) {
    const value = values[key];
    if (value !== undefined) {
      fields[key] = idList(key, value);
    }
  }
  return fields;
}

function runInbox([command, ...args]: string[]): void {
  switch (command) {
    case "add": {
      const { repo } = parse(args, 0);
      addToInbox(requireProject(repo), readStdin());
      return;
    }
    case "list": {
      const { repo, values } = parse(args, 0, "json");
      listInbox(requireProject(repo), values.json ?? false);
      return;
    }
    case "resolve": {
      const { repo, values, positionals: [id = ""] } = parse(args, 1, "accept", "reject", "principles", "date");
      if (values.accept === values.reject) {
        throw new Error("inbox resolve requires either --accept or --reject");
      }
      const principles = values.principles === undefined ? undefined : idList("principles", values.principles);
      resolveInbox(requireProject(repo), id, values.accept ? "accept" : "reject", principles, values.date);
      return;
    }
    default:
      throw new Error(usage);
  }
}

function dispatch([command, ...args]: string[]): number {
  switch (command) {
    case "init": {
      const { repo, values } = parse(args, 0, "root");
      init(repo, values.root);
      return 0;
    }
    case "check":
      return showCheck(requireProject(parse(args, 0).repo));
    case "diff": {
      const { repo, values } = parse(args, 0, "base", "summary-file");
      return showDiff(requireProject(repo), values.base, values["summary-file"] ?? process.env.GITHUB_STEP_SUMMARY);
    }
    case "history": {
      const { repo, positionals: [id] } = parse(args, 1);
      showHistory(requireProject(repo), requireId(id));
      return 0;
    }
    case "context": {
      const { repo, values } = parse(args, 0, "json");
      showContext(requireProject(repo), values.json ?? false);
      return 0;
    }
    case "add": {
      const { repo, values, positionals: [kind, id] } = parse(args, 2, ...decisionOptions);
      if (kind !== "decision") {
        throw new Error(usage);
      }
      writeDecision(requireProject(repo), requireId(id), decisionFields(values), values.date ?? today(), readStdin());
      return 0;
    }
    case "supersede": {
      const { repo, values, positionals: [oldId, newId] } = parse(args, 2, ...decisionOptions);
      writeDecision(requireProject(repo), requireId(newId), decisionFields(values), values.date ?? today(), readStdin(), requireId(oldId));
      return 0;
    }
    case "advance":
      advanceGoals(requireProject(parse(args, 0).repo));
      return 0;
    case "inbox":
      runInbox(args);
      return 0;
    case "hook": {
      const [event = ""] = args;
      if (args.length !== 1 || !Object.hasOwn(hookEvents, event)) {
        throw new Error(usage);
      }
      const answer = answerHook(event as HookEvent, readStdin());
      if (answer) {
        console.log(answer);
      }
      return 0;
    }
    case "help":
    case "--help":
    case "-h":
      console.log(usage);
      return 0;
    case "--version":
      console.log(plugin.version);
      return 0;
    default:
      throw new Error(usage);
  }
}

/** Run one command and return its exit code. */
export function main(args: string[]): number {
  try {
    return dispatch(args);
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}
