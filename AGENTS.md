## Commands

Run `npm run lint|build|test` from the repo root. `server/` has no package.json. `npm test` takes about 2 minutes (run it in the background); its summary lines start with `ℹ tests|pass|fail|skipped`.
Before closing each implementation lane, run Biome and ESLint on changed lintable files and relevant focused tests (`npx tsx --test <file>`; the runner is not vitest).
After a JSFL change passes its real-Animate smoke, have a reviewer probe element/frame boundary cases (keyframe start, element order, unsupported modes) the fixture does not cover. A ticket that depends on an Animate API closes only when each such edge is probed in real Animate or recorded as `unverified:`; do not report it done with an open "unverified" list. When a probe disproves a ticket or spec acceptance item, rewrite that item in the same turn.

## Commits and standards

Commit only when the user asks, including during `implement`; review uncommitted work with `git diff HEAD` plus untracked files. Code standards live in `CODING_STANDARDS.md`.
In shared worktrees, preserve other lanes' changes: do not use `git restore`, `git checkout`, or `git stash`; edit only files assigned to your lane.

## Animate quirks

Before implementing JSFL, AIR descriptor checks or driving real Animate, read `docs/animate-quirks.md` and any applicable feature ticket or prototype findings. `GLOSSARY.md` and `docs/adr/` are version-controlled.

Real-Animate smoke prerequisites (e.g. `LOTTIE_BROWSER_PATH` for `smoke-lottie-render`) are in `SMOKE_TESTS.md`; read it before the first live run. `npm run smoke` only SKIPs `lottie-render` without that variable, so run it with the direct command listed there.

For an Animate API no doc names, follow "Probing an unknown Animate API" in `docs/animate-quirks.md` before implementing.

Before each real-Animate run, pass `npm run lint` and the focused vm test of that JSFL first (e.g. `server/test/lottie/export-lottie-*.test.ts`); fix causes found offline before spending a live run, and stop at the approved run count. After each failed live run, state a cause hypothesis from the evidence before rerunning.
Before changing a smoke assertion or tolerance, run `npm run smoke:replay` against the latest green run in `verification-runs/`.

For a local built-server MCP call, run `npm run build`, then call through an Entrance, e.g. `npm run -s call -- execute_readonly '{"name":"get_status","arguments":{}}'`; check the result before trusting a separately registered server.

## Agent skills

### Issue tracker

Issues are local markdown files under `.scratch/<feature>/`. This directory is gitignored and is not included in a clone; when working from a referenced local issue, ask the user for its contents if it is missing. See `docs/agents/issue-tracker.md`.

### Domain docs

single-context (root `GLOSSARY.md` + `docs/adr/`). See `docs/agents/domain.md`.
