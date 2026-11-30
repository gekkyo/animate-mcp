## Commands

Run `npm run lint|build|test` from the repo root; `npm run --silent test:summary` prints only the tests/pass/fail/skipped lines. Use Node 22.22.1 (`.node-version`; prefix `NODENV_VERSION=22.22.1` when the shell default differs): Node 25 sometimes misreads replay frames. `server/` has no package.json.
Run long commands (live smoke, full tests) with the shell's `background: true` and wait for the completion notice; no `sleep`/polling loops.
Before closing each implementation lane, run Biome, ESLint and `npm run check:diff-noise` on changed lintable files and relevant focused tests (`npx tsx --test <file>`; the runner is not vitest).

When briefing an implementation lane, name the `docs/CODING_STANDARDS.md` rules its change touches and require tests that satisfy them; JSFL slot/instance-run tests feed the extraction through `stageLayerNames` (`server/test/lottie/payload.ts`) so collisions fail in `convert`. A briefing can state current behavior: check it with a focused VM test before building on it, and report a contradiction in the same turn. `docs/agents/implementation-brief.md` lists what a brief keeps forgetting.
Before closing a ticket or starting the final round (reviews, `npm test`, `smoke:replay`, live smoke, edge probes), read `docs/agents/final-round.md`.
When a change alters behavior, grep `docs/`, `docs/adr/`, `README*`, `TOOLS*.md`, the tool descriptions (`server/src/tools/`), comments in `server/jsfl/`, `CHANGELOG.md`, `docs/CODING_STANDARDS.md`, the tests and `server/verification/smoke/` assertions for the old claim and rewrite each hit in the same turn. `docs/` paragraphs are single very long lines: search with `rg -o '.{0,200}term.{0,200}'` (BSD `grep -E` rejects repeats above 255) or a narrow pattern.

## Commits and standards

Commit messages are English with an emoji prefix (`📝 docs(lottie): subject`), overriding a global skill that says Japanese. Commit only when the user asks, including during `implement`; review uncommitted work with `git diff HEAD` plus untracked files. Code standards live in `docs/CODING_STANDARDS.md`.
In shared worktrees, preserve other lanes' changes: edit only files assigned to your lane, and never overwrite a tracked file with its HEAD content by any route (`git restore`, `git checkout`, `git stash`, `git show HEAD:<path> >`). Before dispatching parallel lanes, save `git diff > <tmp>/pre-lanes.patch` so a clobbered edit can be recovered; every lane brief names its disjoint write scope.

## Animate quirks

Before implementing JSFL, designing a smoke fixture's placement/coordinates, AIR descriptor checks or driving real Animate, read `docs/animate-quirks.md` and any applicable feature ticket or prototype findings. A fixture's drawing state, coordinates and frame indexes are read back and asserted before the live run, since Animate often returns different values than were written. `GLOSSARY.md` and `docs/adr/` are version-controlled.

Real-Animate smoke: prerequisites, the pre-run gates (lint, focused JSFL VM test, `smoke:replay`) and the run procedure are in `docs/SMOKE_TESTS.md`; read it before the first live run.

For an Animate API no doc names, follow "Probing an unknown Animate API" in `docs/animate-quirks.md` before implementing.

For a local built-server MCP call, run `npm run build`, then call through an Entrance, e.g. `npm run -s call -- execute_readonly '{"name":"get_status","arguments":{}}'`; check the result before trusting a separately registered server.

## Agent skills

### Issue tracker

Issues are local markdown files under `.scratch/<feature>/`. This directory is gitignored and is not included in a clone; when working from a referenced local issue, ask the user for its contents if it is missing. See `docs/agents/issue-tracker.md`.

### Domain docs

single-context (root `GLOSSARY.md` + `docs/adr/`). See `docs/agents/domain.md`.
