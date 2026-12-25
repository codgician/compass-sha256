import { main } from "./plugin/src/cli.mts";

// GitHub runs this file directly, so using the action leaves the job's own Node.js untouched.
const base = process.env.INPUT_BASE || (process.env.GITHUB_EVENT_NAME === "pull_request" ? "HEAD^1" : "");

process.exitCode = main(["check"]);
if (process.exitCode === 0 && base) {
  process.exitCode = main(["diff", "--base", base]);
}
