## Commands

Run `npm run lint|build|test` from the repo root. `server/` has no package.json. `npm test` takes about 2 minutes (run it in the background); its summary lines start with `ℹ tests|pass|fail|skipped`.
Before closing each implementation lane, run Biome, ESLint and `npm run check:diff-noise` on changed lintable files and relevant focused tests (`npx tsx --test <file>`; the runner is not vitest).
After a JSFL change passes its real-Animate smoke, have a reviewer probe element/frame boundary cases (keyframe start, element order, unsupported modes) the fixture does not cover. A ticket that depends on an Animate API closes only when each such edge is probed in real Animate or recorded as `unverified:`; do not report it done with an open "unverified" list. Only an unprobed edge inside the ticket's scope is `unverified:`; an edge the spec excludes is "out of scope", never `unverified:`. When a probe or a review fix disproves a ticket or spec acceptance item, rewrite that item in the same turn.

When briefing an implementation lane, name the `CODING_STANDARDS.md` rules its change touches and require tests that satisfy them; JSFL slot/instance-run tests feed the extraction through `stageLayerNames` (`server/test/lottie/payload.ts`) so collisions fail in `convert`. A briefing can state current behavior: check it with a focused VM test before building on it, and report a contradiction in the same turn.
Before the final round, review `git diff HEAD` once with both `code-review` and `ponytail-review`, fix every finding, then start the final round, so review fixes never force a second live smoke. A code fix made while probing in real Animate is part of that diff: review it before the final round too.
When a change alters behavior, grep `docs/`, `docs/adr/`, `CHANGELOG.md`, `CODING_STANDARDS.md` and the tests for the old claim and rewrite each hit in the same turn. `docs/` paragraphs are single very long lines: grep with `-o` or a narrow pattern.
Run the full `npm test`, `smoke:replay` and live smoke once in the final round, not per lane. If JSFL or `convert` changes after that round (review fixes), rerun `smoke:replay` and the live smoke; earlier run evidence is stale.
Waiting: start long commands (`npm test`, live smoke) with the Shell tool's `background: true`, do other lane work meanwhile, then end the turn and resume on the completion notification. Read the `ℹ tests|pass|fail|skipped` line or the run's `summary.json` once, after the notification. Looping `sleep N` / polling is not a wait.
`smoke:replay` takes a recorded run: `npm run smoke:replay -- verification-runs/<run>` (the script adds `--strict`).

## Commits and standards

Commit only when the user asks, including during `implement`; review uncommitted work with `git diff HEAD` plus untracked files. Code standards live in `CODING_STANDARDS.md`.
In shared worktrees, preserve other lanes' changes: do not use `git restore`, `git checkout`, or `git stash`; edit only files assigned to your lane.

## Animate quirks

Before implementing JSFL, AIR descriptor checks or driving real Animate, read `docs/animate-quirks.md` and any applicable feature ticket or prototype findings. A fixture's drawing state, coordinates and frame indexes are read back and asserted before the live run, since Animate often returns different values than were written. `GLOSSARY.md` and `docs/adr/` are version-controlled.

Real-Animate smoke: prerequisites, the pre-run gates (lint, focused JSFL VM test, `smoke:replay`) and the run procedure are in `SMOKE_TESTS.md`; read it before the first live run.

For an Animate API no doc names, follow "Probing an unknown Animate API" in `docs/animate-quirks.md` before implementing.

For a local built-server MCP call, run `npm run build`, then call through an Entrance, e.g. `npm run -s call -- execute_readonly '{"name":"get_status","arguments":{}}'`; check the result before trusting a separately registered server.

## Agent skills

### Issue tracker

Issues are local markdown files under `.scratch/<feature>/`. This directory is gitignored and is not included in a clone; when working from a referenced local issue, ask the user for its contents if it is missing. See `docs/agents/issue-tracker.md`.

### Domain docs

single-context (root `GLOSSARY.md` + `docs/adr/`). See `docs/agents/domain.md`.
