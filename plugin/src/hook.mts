import { errorMessage, findProject, launcher } from "./config.mts";
import { loadInbox } from "./inbox.mts";
import { activeGoal, checkProject } from "./records.mts";

// Every agent integration asks these functions what to say; only the delivery differs per host.

const standingIntent =
  /\b(?:always|never|must|default to|standardize|only use|drop|retire|supersede|do not use|don't use|no longer|sole|unique)\b|(?:当作唯一|作为唯一|不要依赖|不再|统一采用|长期|原则|规则|彻底去除|以后都|一律|收口)/i;
const maxErrors = 20;

export function statesStandingIntent(prompt: string): boolean {
  return standingIntent.test(prompt);
}

/** Orientation for a new session, or undefined outside a Compass repository. */
export function sessionStart(cwd: string): string | undefined {
  try {
    const project = findProject(cwd);
    if (!project) {
      return undefined;
    }
    const lines = [`[Compass] This repository records its goals, principles, facts, decisions and specs in ${project.root}/.`];
    const goal = activeGoal(project);
    if (goal) {
      lines.push(`Current goal: ${goal.replace(/^#+\s*/, "")}`);
    }
    const inbox = loadInbox(project);
    if (inbox.length) {
      const preview = inbox.slice(0, 5).map(({ id, summary }) => `${id} (${summary})`).join("; ");
      lines.push(`Inbox: ${String(inbox.length)} pending: ${preview}${inbox.length > 5 ? "; …" : ""}. Ask the owner to accept or reject them when it fits the task.`);
    }
    lines.push(`Before changing behavior, use the compass skill. CLI: ${launcher}`);
    return lines.join("\n");
  } catch (error) {
    return `[Compass] ${errorMessage(error)}`;
  }
}

/** A reminder when the user's message may set a lasting constraint. */
export function promptHint(cwd: string, prompt: string): string | undefined {
  if (!statesStandingIntent(prompt)) {
    return undefined;
  }
  try {
    const project = findProject(cwd);
    return project && `[Compass] This message may set a lasting constraint, choice or boundary. If it does, update the matching record in ${project.root}/ or stage it with \`${launcher} inbox add\` (JSON on stdin) rather than only acknowledging it. Otherwise ignore this note.`;
  } catch {
    // sessionStart and stopProblem report a broken compass.json.
    return undefined;
  }
}

/** Why the agent should not finish yet, or undefined when the records are valid. */
export function stopProblem(cwd: string): string | undefined {
  let errors: string[];
  try {
    const project = findProject(cwd);
    if (!project) {
      return undefined;
    }
    errors = checkProject(project).graph.errors;
  } catch (error) {
    errors = [errorMessage(error)];
  }
  if (!errors.length) {
    return undefined;
  }
  const shown = errors.slice(0, maxErrors);
  if (errors.length > maxErrors) {
    shown.push(`… and ${String(errors.length - maxErrors)} more`);
  }
  return `[Compass] The records do not pass \`compass check\`:\n${shown.join("\n")}\nFix them and run \`${launcher} check\`. If you did not cause this and the task does not cover it, tell the user instead of changing the records.`;
}

export const hookEvents = {
  "session-start": "SessionStart",
  prompt: "UserPromptSubmit",
  stop: "Stop",
} as const;
export type HookEvent = keyof typeof hookEvents;

/** Answer one command hook: host JSON on stdin in, host JSON (or nothing) out. */
export function answerHook(event: HookEvent, input: string): string | undefined {
  const parsed: unknown = input.trim() ? JSON.parse(input) : {};
  const payload = new Map(Object.entries(parsed ?? {}));
  const text = (key: string) => {
    const value: unknown = payload.get(key);
    return typeof value === "string" ? value : "";
  };
  const cwd = text("cwd") || process.cwd();
  // Antigravity sends the same data in camelCase and expects its own result shape.
  const antigravity = payload.has("hookEventName");

  if (event === "stop") {
    // One nudge per turn: a model that cannot fix the records must still be able to finish.
    const continued = payload.get(antigravity ? "continuationActive" : "stop_hook_active") === true;
    const reason = continued ? undefined : stopProblem(cwd);
    return reason && JSON.stringify({ decision: antigravity ? "continue" : "block", reason });
  }
  const context = event === "prompt" ? promptHint(cwd, text("prompt")) : sessionStart(cwd);
  if (!context) {
    return undefined;
  }
  if (antigravity) {
    return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] });
  }
  // Copilot reads only the flat field, and Codex rejects output that has fields it does not know.
  return JSON.stringify(process.env.COPILOT_PLUGIN_ROOT
    ? { additionalContext: context }
    : { hookSpecificOutput: { hookEventName: hookEvents[event], additionalContext: context } });
}
