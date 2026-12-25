# CLI

## project-discovery

Commands use the nearest `compass.json` in the current directory or a parent, without leaving the current Git repository. Without one they exit with status 1 and suggest `compass init`; a check never passes because nothing was found. A `compass.json` with a newer format version, an unknown key or a `root` outside the repository is an error.

## init-safety

`compass init` never overwrites a file, and running it again changes nothing. It adds its lines to an existing `.gitignore` and `AGENTS.md`. If the chosen directory already holds files that fail the check, it writes nothing and suggests another directory. The result passes `compass check`.

## staged-records

An inbox item leaves the inbox only when it is rejected or its content is safe elsewhere. Accepting a decision writes its file. Accepting a principle, fact or spec requires that record to exist. Accepting a goal prints everything the item held.
