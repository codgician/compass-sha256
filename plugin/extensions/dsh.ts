import { randomUUID } from "node:crypto";
import { promptHint, sessionStart, stopProblem } from "../src/hook.mts";

// The parts of the DeepSeek Harness (dsh) plugin API used here. Declared locally so the plugin needs no packages.
type Message = {
  id: string;
  role: "user";
  content: { type: string; text?: string }[];
  source: { kind: string };
};
type Agent = {
  session: { header: { id: string; cwd: string } };
  inject(message: Message): void;
  steer(message: Message): void;
};
type Decision = { kind: "enter"; messages: Message[] } | { kind: "reject" };
type Context = {
  on(event: "agent/created", listener: (payload: { agent: Agent }) => Promise<undefined>): void;
  on(
    event: "agent/pre-step",
    listener: (payload: { agent: Agent; messages: Message[] }, next: () => Promise<Decision>) => Promise<Decision>,
  ): void;
  on(event: "agent/turn-stopping", listener: (payload: { agent: Agent; turn: number }) => void): void;
};

const message = (text: string): Message => ({
  id: randomUUID(),
  role: "user",
  content: [{ type: "text", text }],
  source: { kind: "compass" },
});

export const name = "compass";

export function apply(ctx: Context): void {
  // The last turn nudged in each session. dsh sets no limit on forced continuations, so stop at one per turn.
  const nudged = new WeakMap<Agent["session"], number>();

  ctx.on("agent/created", async ({ agent }) => {
    const orientation = sessionStart(agent.session.header.cwd);
    if (orientation) {
      agent.inject(message(orientation));
    }
    return undefined;
  });

  ctx.on("agent/pre-step", async ({ agent, messages }, next) => {
    const decision = await next();
    const prompt = messages
      .filter(({ source }) => source.kind === "user")
      .flatMap(({ content }) => content.map(({ text }) => text ?? ""))
      .join("\n");
    const hint = decision.kind === "enter" ? promptHint(agent.session.header.cwd, prompt) : undefined;
    return decision.kind === "enter" && hint
      ? { ...decision, messages: [...decision.messages, message(hint)] }
      : decision;
  });

  ctx.on("agent/turn-stopping", ({ agent, turn }) => {
    const { session } = agent;
    const problem = nudged.get(session) === turn ? undefined : stopProblem(session.header.cwd);
    if (problem) {
      nudged.set(session, turn);
      agent.steer(message(problem));
    }
  });
}
