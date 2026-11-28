---
name: prove-it
description: "Use right before you report a code change as done, fixed or working. Run the real checks, show their output, and reproduce the original problem as gone, so the user gets evidence instead of a claim."
---

# Prove it before you say done

"Done" is a claim. Before you make it, collect evidence the user can check without redoing your work.

## 1. Find the real checks

Use the project's own commands, not ones you invent. Look in this order:

- Instructions in the repo: `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `README.md`
- `package.json` scripts (`test`, `typecheck`, `lint`), `Makefile` / `justfile` targets
- `pyproject.toml` or `tox.ini` (pytest), `Cargo.toml` (`cargo test`), `go.mod` (`go test ./...`),
  `pom.xml` / `build.gradle`, `*.csproj` (`dotnet test`)
- The CI workflow (`.github/workflows/*.yml`): what CI runs is what has to pass

Run the narrowest check that covers your change first, then the full suite if it's reasonably fast.

## 2. Reproduce the original problem as gone

If the task was a bug or a failing behaviour, show it no longer happens: run the failing test, the command
or the request that showed it, and capture what it does now. A passing suite that never ran the broken path
proves nothing about the fix.

## 3. Report the evidence

In your final message, for each check:

- the exact command,
- whether it passed (exit code),
- the few lines of output that show it (the summary line, the formerly failing case), not the whole log.

## 4. Say what you couldn't verify

If a check can't run (missing service, no credentials, needs a device, too slow), say so plainly and say
what the user should run. Never turn "I couldn't run it" into "it works". A partial result reported
honestly beats a confident wrong one.

If a check fails, you are not done: fix it, or report the failure with its output.

## Example

> Fixed the off-by-one in `paginate()`.
>
> - `npm test -- paginate` passes (exit 0): `✓ returns the last page when total is a multiple of size`
>   (this test failed before the fix with `expected 3 items, got 0`).
> - `npm test` passes: 214 tests, 0 failed.
> - Not verified: the admin UI's page buttons; check them with `npm run dev` → /admin/users.

## Check

Before you send your final message, re-read it: each "works" or "fixed" has a command and its output
beside it, or is listed under what you couldn't verify.
