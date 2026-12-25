import { relative, resolve } from "node:path";
import { findProject, launcher, type Project } from "../src/config.mts";
import { promptHint, sessionStart, statesStandingIntent, stopProblem } from "../src/hook.mts";
import { loadInbox } from "../src/inbox.mts";

// The parts of omp's extension API used here. Declared locally so the plugin needs no packages.
type Context = {
  cwd: string;
  agent: { kind: string };
  ui: { notify(message: string, type?: "info" | "warning" | "error"): void };
};
type Message = { customType: string; content: string; display: boolean; attribution: "agent" };
type StopResult = { decision: "block"; reason: string } | { continue: true; additionalContext: string };
type Omp = {
  setLabel(label: string): void;
  exec(command: string, args: string[], options: { cwd: string }): Promise<{ stdout: string; stderr: string; code: number }>;
  registerCommand(name: string, command: {
    description: string;
    handler: (args: string, ctx: Context) => Promise<void>;
  }): void;
  on(event: "session_start" | "session_clear", handler: () => void): void;
  on(
    event: "before_agent_start",
    handler: (event: { reason: string; prompt: string }, ctx: Context) => { message: Message } | undefined,
  ): void;
  on(
    event: "tool_result",
    handler: (event: { toolName: string; input: Record<string, unknown>; isError: boolean }, ctx: Context) => void,
  ): void;
  on(event: "session_stop", handler: (event: { stop_hook_active: boolean }, ctx: Context) => StopResult | undefined): void;
};

/** The project, or undefined when it is absent or its compass.json is broken (sessionStart and stopProblem report that). */
function usableProject(cwd: string): Project | undefined {
  try {
    return findProject(cwd);
  } catch {
    return undefined;
  }
}

function editedPaths(toolName: string, input: Record<string, unknown>): string[] {
  const paths: string[] = [];
  if ((toolName === "write" || toolName === "edit") && typeof input.path === "string") {
    paths.push(input.path);
  }
  if (toolName === "edit" && typeof input.input === "string") {
    for (const [, path = ""] of input.input.matchAll(/^@@:open\s+(.+)$/gm)) {
      paths.push(path.trim());
    }
  }
  return paths;
}

/** Classify an edited path, ignoring prose and files outside the repository. */
function classify({ repo, root }: Project, cwd: string, path: string): "records" | "code" | undefined {
  if (path.includes("://")) {
    return undefined;
  }
  const file = relative(repo, resolve(cwd, path)).replaceAll("\\", "/");
  if (file.startsWith(`${root}/`)) {
    return "records";
  }
  return file.startsWith("../") || file.startsWith(".compass/") || file.endsWith(".md") ? undefined : "code";
}

export default function compass(omp: Omp): void {
  let started = false;
  let changedCode = false;
  let changedRecords = false;
  let standingIntent = false;

  omp.setLabel("Compass");

  const restart = () => {
    started = false;
  };
  omp.on("session_start", restart);
  omp.on("session_clear", restart);

  omp.on("before_agent_start", ({ reason, prompt }, { cwd, agent }) => {
    if (agent.kind !== "main" || reason === "revive") {
      return undefined;
    }
    changedCode = false;
    changedRecords = false;
    standingIntent = statesStandingIntent(prompt);
    const notes = [started ? undefined : sessionStart(cwd), promptHint(cwd, prompt)].filter((note) => note !== undefined);
    started = true;
    return notes.length
      ? { message: { customType: "compass", content: notes.join("\n\n"), display: false, attribution: "agent" } }
      : undefined;
  });

  omp.on("tool_result", ({ toolName, input, isError }, { cwd, agent }) => {
    const paths = agent.kind !== "main" || isError ? [] : editedPaths(toolName, input);
    const project = paths.length ? usableProject(cwd) : undefined;
    if (!project) {
      return;
    }
    for (const path of paths) {
      const kind = classify(project, cwd, path);
      changedCode ||= kind === "code";
      changedRecords ||= kind === "records";
    }
  });

  omp.on("session_stop", ({ stop_hook_active }, { cwd, agent }) => {
    // One nudge per turn, so an agent that cannot fix the records can still finish.
    if (agent.kind !== "main" || stop_hook_active) {
      return undefined;
    }
    const reason = stopProblem(cwd);
    if (reason) {
      return { decision: "block", reason };
    }
    const project = usableProject(cwd);
    if (!project) {
      return undefined;
    }
    const reasons: string[] = [];
    if (standingIntent && !changedRecords) {
      reasons.push("the user may have set a lasting constraint and no record changed");
    }
    if (changedCode && !changedRecords) {
      reasons.push("code changed and no record was reviewed");
    }
    const pending = loadInbox(project).length;
    if (pending) {
      reasons.push(`${String(pending)} inbox item(s) are pending`);
    }
    return reasons.length
      ? {
          continue: true,
          additionalContext: `[Compass] Before finishing, check whether this turn made a lasting decision, changed a contract, or verified an external fact (${reasons.join("; ")}). If so, update ${project.root}/ and run \`${launcher} check\`, or stage it with \`${launcher} inbox add\` (JSON on stdin). If not, finish without mentioning this note.`,
        }
      : undefined;
  });

  omp.registerCommand("compass", {
    description: "Show Compass status, or run a Compass command such as check, diff or inbox list",
    handler: async (input, { cwd, ui }) => {
      const args = input.trim() ? input.trim().split(/\s+/) : ["check"];
      const { stdout, stderr, code } = await omp.exec(launcher, args, { cwd });
      const status = input.trim() ? undefined : sessionStart(cwd);
      ui.notify([status, stdout.trim(), stderr.trim()].filter(Boolean).join("\n") || "(no output)", code === 0 ? "info" : "error");
    },
  });
}
