# Koru repository instructions

## Start of a task

Read these files before implementing changes:

1. `context.md` for development rules and product principles.
2. `koru_architecture_and_project_documentation.md` for architecture and behavior.
3. `PROJECT_STATUS.md` for completed work, verification evidence, and the next milestone.
4. `README.md` and `package.json` for supported commands and tooling.

Inspect the working tree before editing. Treat status notes as a handoff and verify them against the current files. Preserve unrelated changes.

## Language

Communicate with the project owner in Turkish. Write all code identifiers, comments, documentation, product copy, branch names, commit messages, pull requests, issues, release notes, and other GitHub-bound content in English.

## Continuing work

When the owner asks to continue, including “devam edelim”, resume the next incomplete milestone in `PROJECT_STATUS.md`, subject to the owner's current instructions. If the owner asks only for an explanation or status, answer that question without starting a new implementation milestone.

Keep work scoped to the current milestone. Core must remain independent of server and UI code. Do not infer authorization to publish, deploy, or send external messages from a request to continue local development.

## Verification and handoff

Use the checks defined in `package.json` and the project agreement. On Windows PowerShell, use `pnpm.cmd` when execution policy blocks `pnpm.ps1`; do not change the execution policy.

Update `PROJECT_STATUS.md` after material implementation work with completed scope, actual checks and their results, unresolved issues, and the next milestone. Distinguish historical verification from checks run against new changes. Never report a configured CI matrix as a completed CI run.
