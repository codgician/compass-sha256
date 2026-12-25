import { promptHint, sessionStart, stopProblem } from "../src/hook.mts";

// The parts of pi's extension API used here. Declared locally so the plugin needs no packages.
type Context = { cwd: string };
type Entry = { type: "custom_message"; customType: string; content: string; display: boolean };
type Message = Omit<Entry, "type">;
type Pi = {
  on(event: "session_start", handler: () => void): void;
  on(
    event: "before_agent_start",
    handler: (event: { messageType?: "user" | "custom"; prompt?: string }, ctx: Context) => { message: Message } | undefined,
  ): void;
  on(
    event: "agent_before_settle",
    handler: (event: { entries: unknown[] }, ctx: Context) => { entries: unknown[]; continue: true } | undefined,
  ): void;
};

const message = (content: string): Message => ({ customType: "compass", content, display: false });

export default function compass(pi: Pi): void {
  let started = false;
  let nudged = false;

  pi.on("session_start", () => {
    started = false;
  });

  pi.on("before_agent_start", (event, { cwd }) => {
    nudged = false;
    const notes = [
      started ? undefined : sessionStart(cwd),
      event.messageType === "custom" ? undefined : promptHint(cwd, event.prompt ?? ""),
    ].filter((note) => note !== undefined);
    started = true;
    return notes.length ? { message: message(notes.join("\n\n")) } : undefined;
  });

  pi.on("agent_before_settle", ({ entries }, { cwd }) => {
    // One nudge per run, so an agent that cannot fix the records can still finish.
    const problem = nudged ? undefined : stopProblem(cwd);
    if (!problem) {
      return undefined;
    }
    nudged = true;
    return { entries: [...entries, { type: "custom_message", ...message(problem) }], continue: true };
  });
}
