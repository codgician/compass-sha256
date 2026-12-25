# Agent integrations

## session-guidance

In a Compass repository, a supported agent receives the current goal, pending inbox items and the CLI path when a session starts, and a reminder when a message may set a lasting constraint. In other repositories the integration produces no output.

## finish-check

When the records are invalid, a supported agent is asked once per turn to fix them before it finishes. It can always finish on the second attempt, so a problem it cannot fix never traps it.

## node-requirement

The CLI and hooks need Node.js 22.18 or newer. In a Compass repository a hook that cannot find it fails with a message instead of passing silently. The Nix package includes Node.js.
