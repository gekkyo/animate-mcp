# Final round

Read this before closing a ticket or starting the final round.

## Before the final round

1. After a JSFL change passes its real-Animate smoke, have a reviewer probe element/frame boundary cases (keyframe start, element order, unsupported modes) the fixture does not cover. A ticket that depends on an Animate API closes only when each such edge is probed in real Animate or recorded as `unverified:`; do not report it done with an open "unverified" list. Only an unprobed edge inside the ticket's scope is `unverified:`; an edge the spec excludes is "out of scope", never `unverified:`. When a probe or a review fix disproves a ticket or spec acceptance item, rewrite that item in the same turn.
2. For a ticket that adds or changes a fixture or a JSFL export path, run a minimal live check once: build the new fixture with its builder in real Animate and assert its readbacks, then run `export_lottie` on it and compare the original document state before and after (`isModified`, `currentFrame`, current layer, selection). A new output path's smoke also asserts the exported JSON shape (for example `assertAlphaCurve`), not only the pixels: a fallback can render identically.
3. For every new branch, delete it once and confirm a focused test fails (mutation check); a branch no test notices is untested. `smoke:live` stops at lint and the unit tests, which a mutation fails, so run a mutated build through `node server/verification/smoke/scenarios/smoke-lottie-render.mjs` directly, then restore the file and confirm `git diff server/src` is empty. When the mutation targets a new assertion, record which check failed and confirm it is the new one: an older check that fails first leaves the new one unproven. Measure any live-render tolerance (for example 1 % against the Animate PNG) in one probe before writing it into a spec or acceptance item; if the measured error is ~0, implement a structural guard only, because a tolerance check would be dead code. A probe that misses its tolerance by a hair stays failed: keep the tolerance, record the miss with its run directory in the docs, and treat any loosening as its own decision with the user. A recorded mismatch cause is either measured or explicitly labelled estimated/inferred: a hypothesis dressed as a class name gets committed as fact (the first dotLottie Reflect record said "rotated-outline AA class" where the diagnosis showed a period-band seam).
4. Review `git diff HEAD` once with both `code-review` and `ponytail-review` and fix every finding, so review fixes never force a second live smoke. A code fix made while probing in real Animate is part of that diff: review it too. After a review-fix round (for example an oracle review), re-review the fix diff before committing: fixes introduce regressions of their own. Any edit after the last verification, including a review nice-to-have, restarts `npm run lint`, `npm run build` and the focused tests before you report green.
5. Grep `docs/`, `docs/adr/`, `CHANGELOG.md`, `CODING_STANDARDS.md` and the tests for any claim the change altered and rewrite each hit in the same turn. `docs/` paragraphs are single very long lines: grep with `-o` or a narrow pattern.

## The round (once, not per lane)

1. Run the live smoke (`SMOKE_TESTS.md`) first, then `npm test` and `smoke:replay` only when it is green: a red live smoke makes a parallel `npm test` stale. Use the Shell tool's `background: true`; read the `ℹ tests|pass|fail|skipped` line or the run's `summary.json` once, after the completion notification.
2. `smoke:replay` takes a recorded run: `npm run smoke:replay -- verification-runs/<run>` (the script adds `--strict`). Replays of runs recorded before the change fail by design; only a new live run closes them. When a change adds a fixture band, pass the new run's directory explicitly: the no-argument run skips a band the recording predates and counts it under `skipped:`.
3. If JSFL or `convert` changes after the round, rerun `smoke:replay` and the live smoke; earlier run evidence is stale. Test-only or docs-only changes keep it valid.

## After the round passes

1. Run `npm run check:added-unverified` and judge every listed line against the label-scope rule in `CODING_STANDARDS.md`: an edge inside the ticket's scope stays labelled; anything else is rewritten as a plain reason or "out of scope". A claim must not present an unmeasured range as measured.
2. Run `npm run check:probe-citations` and give every listed line a replayable `verification-runs/` citation (`CODING_STANDARDS.md` §21).
3. Tick the ticket's checkboxes in `.scratch/<feature>/issues/` and record the run directory there.
4. Ask the user before committing.
