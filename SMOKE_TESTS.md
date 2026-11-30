# Real-Animate tests

## Run

Start Animate on a Mac. **Manually save and close open documents**, then run from the repository root. Also close existing Test Movie Players before prompt tests. Do not interact with Animate during a run. For an automated verification probe, a read-only `get_status` that reports `documents: []` is the approved substitute for that manual confirmation (user-approved safety boundary): proceed only at 0 documents; if any document is open, stop and report without touching it, and never close a user-owned document. Real-Animate tests do not run in CI.

Before each real-Animate run, pass `npm run lint`, the focused VM test of the JSFL you changed (e.g. `npx tsx --test server/test/lottie/*.test.ts`), `node --test server/verification/test/lottie-render.test.mjs` for generated fixture syntax, and `npm run check:probe-scripts -- verification-runs/<new-run>/` to no-undef-check the probe script. Fix causes found offline instead of spending a run, and stop at the approved run count. After a failed run, state a cause hypothesis from the evidence before rerunning. Before changing a smoke assertion or tolerance, run `npm run smoke:replay` against the latest green run in `verification-runs/`.

Node 25.2.1 can intermittently fail a strict Lottie replay with an incorrect `measureInk` result. On `verification-runs/lottie-render-2026-11-25T00-34-11-706Z-64696`, the default runtime failed 7 of 35 runs, while `--no-maglev` passed 25 of 25. Maglev is strongly implicated, but the underlying V8 defect is not confirmed. For a diagnostic workaround, run `node --no-maglev server/verification/smoke/replay-lottie-render.mjs --strict verification-runs/<run-ID>`; report the normal-runtime failure separately rather than treating the workaround as a fix.

| Scope | Command | Model billing |
| --- | --- | --- |
| Smoke | `npm run build && npm run smoke` | No |
| Prompt tests | `npm run verify:prompt -- --allow-paid` | Yes |
| Both | `npm run verify:all -- --allow-paid` | Yes |

Prompt tests give natural-language instructions to an AI and verify the resulting operations in real Animate. They default to an authenticated Claude CLI. To use Codex, prefix the command with `PROMPT_E2E_PROVIDER=codex`. Model selection and billing follow the CLI configuration. `canvas` also needs Chrome.

**Codex isolation is not proven equivalent to Claude's restricted mode.** A read-only sandbox is requested, but native tools and user-level instructions may remain available. Review and approve the risks before running.

## Results and safety

- **Evidence:** `summary.json` and individual logs in `verification-runs/<run-ID>/`. Smoke also writes `smoke-report.json`. Review CLI output before sharing.
- **`smoke:live` exit line:** its last line is `SMOKE_LIVE_EXIT: <code> evidence: verification-runs/<run-ID>` (`evidence` is omitted when no live run started). It is printed on success and failure, including when an earlier gate fails; treat the code as the verdict.
- **Startup ping:** `smoke:live` sends one trivial JSFL Run before any fixture work. If Animate does not answer within 10 s it stops with `Animate is not responding: check for a modal dialog (auto-recovery, library name conflict) and close it`; close the dialog and rerun.
- **Chrome path:** the Lottie render section needs `LOTTIE_BROWSER_PATH`; without it `smoke:live` is blocked. Run `LOTTIE_BROWSER_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" NODENV_VERSION=22.22.1 npm run smoke:live` in the background.
- **Hung Animate:** a `createSavedDocument` timeout followed by `open -a "Adobe Animate 2027"` failing with -1712 (AppleEvent timeout) means the process hung, not that a product assertion failed. Stop and report; only the user decides to `killall -9 "Adobe Animate 2027"` (unsaved work is lost), then rerun.
- **Stopping:** Each scenario runs once, sequentially, without retries. Stop after three consecutive failures or an Animate exit, restart, unresponsive state, or document cleanup failure. Combined runs do not proceed to prompt tests after a smoke failure. To resume after stopping, report the evidence and cause of each failure, fix and verify the causes offline where possible, confirm Animate is responsive and document cleanup is complete, and obtain the user's approval for a new run count. If a cause remains unknown or cleanup cannot be confirmed, remain stopped.
- **Cleanup:** User documents are never closed automatically. Close any remaining Test Movie Player manually.
- **`testmovie`:** Included in prompt tests. Cleanup closes all Players. The harness checks for an empty document session, but you must manually confirm that no existing Players are open.
- **Verdicts:** SKIP and NOT_RUN do not mean verified. Check their reasons.

In an empty session, smoke `canvas` and `document-ops` each use a temporary saved baseline FLA to check that another open document is preserved. Smoke `publish` creates and publishes its own AS3 FLA and checks its SWF output. Owned documents are closed by their exact returned URI; cleanup failures stop the batch.

## Nonpaid harness tests

These use neither real Animate nor a model.

```sh
npm run test:verification
npm run test:prompt-e2e
```

<details>
<summary>Individual runs and output paths</summary>

- Smoke subset: `npm run smoke -- capture-frame edit-text` (build first).
- One prompt-test scenario (paid, explicit approval required; build first):

  ```sh
  RUN_PROMPT_E2E=1 PROMPT_E2E_SCENARIO=layer node server/verification/prompt-e2e/runner.mjs
  ```

- Scenarios: `layer` / `stage` / `script` / `investigate` / `text` / `tween` / `instance` / `symbol` / `inspect` / `library` / `capture` / `assets` / `publish` / `testmovie` / `canvas`.
- Close existing Players before standalone `testmovie` too. GreenSock installation is not covered.
- Output directory: `VERIFICATION_RUN_DIR=/path/to/dir`. Smoke report only: `SMOKE_REPORT=/path/to/report.json`.
- The old `verify:readme`, `test:readme-e2e`, and `README_*E2E*` environment variables are no longer supported. Update your commands to the new names. Historical diagnostics and run evidence are not moved or deleted.
- Scripts: `server/verification/smoke/scenarios/`. Most use disposable FLAs. **`smoke-publish.mjs <name.fla>...` publishes the named existing documents; without arguments it creates an owned disposable FLA.**
- **Lottie render comparison:** `npm run build && LOTTIE_BROWSER_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node server/verification/smoke/scenarios/smoke-lottie-render.mjs`; uses the bundled lottie-web 5.13.0 (`server/verification/assets/lottie.min.js`, MIT, SHA-256 pinned; override with `LOTTIE_WEB_PATH`) and an executable Chrome, performs no downloads, and retains PNGs/logs in `verification-runs/`. `npm run smoke` reports it as SKIP unless `LOTTIE_BROWSER_PATH` is set. `LOTTIE_FIXTURES=a,b` limits the tween fixtures to a dev-only partial probe: its run is recorded as filtered in `summary.json` and is not full live evidence. The same scenario publishes a disposable HTML5 Canvas document holding the MovieClip fixtures, captures its published movie at deterministic frames in headless Chrome, and compares those frames with the export; the capture fulfills the template's createjs request from Animate's install (`CREATEJS_PATH` overrides the default Animate 2027 path), so no network is used. A final `long` section (ADR 0009) builds a 300-frame Graphic on a 300-frame stage and a 320-frame raw-shape timeline, asserts their frame counts and coordinates by readback, exports the symbol and an 11..310 range, compares sampled frames (including 240/241) with Animate PNGs, and records `long/size.json` (Instance row vs a sheared flatten-equivalent; not gated). The `long` section is outside `smoke:replay`; its evidence is `long/summary.json` in the run directory (first green run `verification-runs/lottie-render-2026-11-28T04-10-02-145Z-87483`). A `mask` section builds one static stage mask layer over one raw-shape masked layer in a disposable Canvas document, asserts the readback layer types, parent, solid-contour edge count and rectangle bounds before export, checks the exported `hasMask`/`masksProperties` structure, compares the published Canvas clip with the lottie-web render (including the window-centre and clipped-outside pixel probes), and asserts the export left `isModified`, `currentFrame`, `currentLayer` and the selection unchanged. A second disposable document holds the same pair plus a Classic tween (`timeline.createMotionTween`, diagnosed as `tween-baked/classic`) above it, forces the disposable copy, and checks that both pair frames read back identically and that the tween output and mask survive; the smoke records the original document's parent **name** only; a separate probe (`verification-runs/mask-parent-identity-probe-20261129T072250Z/`) measured the copied timeline's parent identity. A third disposable document holds a 12-frame Shape-tween mask span over one static raw-shape masked layer: it asserts the readback start/terminal hulls, the Shape span and the held masked bounds, checks the exported animated `masksProperties` (one hold key per exported frame, every key padded to one vertex count, authored start/terminal hulls), and compares the published Canvas clip with the lottie-web render on all 12 frames with the held and start-window pixel probes (first green run `verification-runs/lottie-render-2026-11-29T08-07-20-857Z-45519`). It is live-only: `smoke:replay` replays recorded render runs and does not re-run this section. A further disposable document holds one Classic-tweened single-frame Graphic-instance mask over one static raw-shape layer (the span eases a scale/rotation/skew pose and also translates): it asserts the readback symbol frame count and local contour, both mask layer types/parents, the span's start/terminal matrix, easing and terminal skew, and derives the pixel probes from the readback matrices before export (a probe that the shrinking eased window would not discriminate fails before the live capture); it then checks the exported animated `masksProperties` and compares the published Canvas clip with the lottie-web render on all 12 frames (first green run `verification-runs/lottie-render-2026-11-29T10-56-08-520Z-30593`). Another disposable document (`mask/moving-content`) holds a rectangle mask over one Graphic instance on the masked layer with a 12-frame horizontal Classic tween: it asserts the readback symbol frame count and local contour, the mask/masked layer types and parent, the content span's start/terminal matrix, and pre-checks pixel probes where the content is inside the window on the last frame and outside it before it enters; it then checks the exported mask and the content's per-frame hold path keys and compares the published Canvas clip with the lottie-web render on all 12 frames (first green run `verification-runs/lottie-render-2026-11-29T11-28-35-130Z-86829`). Another disposable document (`mask/multiple`) holds two independent mask pairs plus one mask over two masked layers in one scope, all static: it asserts the readback layer order, types, each masked layer's parent and every drawn rectangle/fill, pre-checks one inside and one clipped probe per mask window, checks that each exported Lottie layer carries its own stack's `masksProperties` (the two layers under the shared mask duplicate that contour), and compares the published Canvas clip with the lottie-web render on every frame (first green run `verification-runs/lottie-render-2026-11-29T12-36-51-679Z-96172`). A mask fixture document may hold several mask stacks; the exporter plans each pair on its own, so an unsupported pair is omitted with `mask` without dropping the others (VM: `server/test/lottie/extraction-masks.test.ts`). Another disposable document (`mask/multi-contour`) holds one static raw mask shape with three filled contours (a ring and two disjoint rectangles) and one interior no-fill hole over one blue masked rectangle: it asserts every interior contour's `interior` flag, fill style and bounds (the hole is a contour wound against its parent in the same drawingLayer path, so a missing hole fails before export), checks the exported `masksProperties` are three additive entries then one subtractive hole in that order, and compares the published Canvas clip with the lottie-web render on every frame with ring-band, hole, both disjoint-fill and outside probes. The hole `interior` readback is probe-verified for a reverse-wound drawingLayer contour (`verification-runs/mask-instance-probe-20261129T085711Z-active/`), and the fixture is live-verified in `verification-runs/lottie-render-2026-11-29T21-51-24-166Z-36168/mask/multi-contour/` (three `a` entries then one `s`, matching published Canvas and lottie-web pixels on every frame). Another disposable document (`mask/symbol-internal`) holds a Graphic definition with one static multi-contour mask (a filled ring plus an interior no-fill hole authored as one `fl.drawingLayer` path) over one blue raw rectangle, placed twice at different x positions (translation only; rotation/scale covered by probe only): it asserts the symbol's mask/masked layer types and parent, the ring/hole and masked bounds in symbol-local coordinates, that both placements read the identical definition contour under different matrices, checks the shared comp's `masksProperties` (ring additive, hole subtractive) and the two precomp layers referencing it, and compares the published Canvas clip with the lottie-web render with band/hole/outside probes (first green run `verification-runs/lottie-render-2026-11-29T22-51-58-438Z-77013/mask/symbol-internal/`). Another disposable document (`mask/movieclip-instance`) holds a one-frame MovieClip definition with one raw rectangle as a rotated/scaled stage mask over one blue raw shape: it asserts the item type and frame count, the mask/masked layer types and parent, the inner rectangle, a non-identity pose and the composed quad derived from the readback, pre-checks that the quad centre is blue and a bounding-box corner outside the rotated quad stays white, checks the exported static `masksProperties` against the composed quad, and compares the published Canvas clip with the lottie-web render (first green run `verification-runs/lottie-render-2026-11-29T23-43-45-907Z-999/mask/movieclip-instance/`). Another disposable document (`mask/symbol-instance`) holds two outer definitions (one Graphic, one stage-level MovieClip) whose mask layers each hold a static inner instance (Graphic and one-frame MovieClip respectively) over a blue raw shape, with a rotated/scaled inner pose and different stage placements: it asserts the outer item types/frame counts, the mask/masked layer types and parent, the mask instance item type/pose, the inner one-frame one-contour definition, draws the composed stage window from the readback, pre-checks the centre/box-corner/outside probes before capture, checks both shared comps' static `masksProperties` against the symbol-local composed quad, and compares the published Canvas clip with the lottie-web render (first green run `verification-runs/lottie-render-2026-11-30T02-55-01-168Z-29705/mask/symbol-instance/`).

</details>

<details>
<summary>Preflights, diagnostics, and fixture maintenance</summary>

Run `npm run build` first.

- **Codex connection preflight (no model or Animate):**
  `PROMPT_E2E_SCENARIO=stage node server/verification/prompt-e2e/runner.mjs --codex-preflight`
  Checks config parsing, handshake, and allowlists using a temporary HOME and fake MCP. Does not use normal Codex config or authentication, or prove write approval.
- **Real-Animate fixture preflight (no model):**
  `PROMPT_E2E_SCENARIO=capture node server/verification/prompt-e2e/runner.mjs --fixture-preflight`
  Uses empty Animate to verify a disposable FLA and frame-12 PNG pixels. Other scenarios can also be selected.
- **Entrance dispatch:** With a disposable AS3 document, save `[{"tool":"get_status"}]` as `steps.json`, then run `node server/verification/smoke/scenarios/smoke-run.mjs --entrances steps.json`. Does not test client approval dialogs.
- **Persistent diagnostics:** `~/.animate-mcp/prompt-e2e-diagnostics/diagnostics.jsonl` (private permissions, rolling 64 KiB). Records categorical results, exit codes, and the CLI version probed in an isolated environment. `PROMPT_E2E_DIAGNOSTICS=1` adds allowlisted counters and enums. Raw CLI output, credentials, and MCP URLs are not recorded.
- **Input recording:** `SMOKE_RECORD_DIR=/path/to/dir` writes full tool inputs to local JSONL, including text and JSFL. Use only nonconfidential disposable data. No automatic uploads.
- **Shape updates:** `node server/verification/smoke/lib/merge-smoke-shapes.mjs <SMOKE_RECORD_DIR>` updates result shapes while preserving reviewed arguments. Excludes `run_jsfl`; tools without reviewed fixtures fail.
- **Codex limits:** Only the dedicated MCP `execute_write` entrance is preapproved; document and scenario restrictions are enforced server-side. Write approval is live-verified, but full isolation is not. Unlike Claude, there is no turn-count cap; the harness times out after five minutes.

</details>

<details>
<summary>Manual checks</summary>

1. With a document open, execute `fl.trace('hi'); 'ok'` via `run_jsfl` → Output panel shows `hi`, return value is `"ok"`. Animate comes to the front.
2. `execute_readonly` → `get_document_info` → name, size, frame rate, and timeline names.
3. Manually save and close documents, then repeat → `"No document open"`.
4. Quit Animate, then call `run_jsfl` → `"Animate not running"`.

</details>
