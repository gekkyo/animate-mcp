# Changelog

## Unreleased

### Added

- Added `export_lottie` to export a timeline or inclusive frame range as Lottie JSON, with a custom output directory, safe conflict handling and diagnostics for skipped elements.
- `export_lottie` writes eligible Classic translate/scale spans as two Bézier path keys and other supported Classic and Shape spans as per-frame hold keys (`tween-baked`). Both paths use a disposable OS-temp copy of a saved FLA without unsaved edits and never convert the original. A Motion span whose channels stay within position, rotation and scale exports as sampled per-frame hold keys (`tween-baked` with reason `motion`, or Bézier transform keys when its handles are usable, below); a Motion span with any other animated channel is omitted with `tween` (`motion-not-supported`). See [Lottie diagnostics](docs/lottie-diagnostics.md).
- `export_lottie` keeps a Classic span that starts before the exported range on its row/group path when it ends inside or after the range: the full-span endpoints, pivot and ease are kept, the group keys may start before frame 0 while the layer's `ip` clips playback, and a Graphic run counts its playhead from its authoring keyframe. A compact-path target takes the row/G path instead of compact `E`, because compact keys need both endpoints inside the range. The MovieClip pre-range bands were verified against the published Canvas movie (sub-range export of frames 4-11) and a non-rotating Graphic pre-range band against the edges mid-appearance comparison; the size against the previous baked output is recorded in the run. The same run probed a rotating three-frame Graphic pre-range span (edges comparison) (0-10 rotated 0 -> 20 deg, within 0.134 px), a `keyframe-range` export starting exactly on the two-span layer's mid keyframe (within 0.172 px / 0.773 % / 0.116 deg; the two-span band within 0.047 px) and a nested Graphic tween that began before the exported stage range (within 0.05 px); a pre-range span inside a nested symbol is out of scope because symbol timelines export their full local range.
- `export_lottie` writes an eligible rotating Classic span as a Lottie group transform instead of baked frames: a single-symbol stage span with `motionTweenRotate=auto` (any integer turn count, which the saved-copy probe shows Animate ignores for `auto`; including rotations that cross ±180°) or `clockwise`/`counter-clockwise` with an integer `motionTweenRotateTimes` (Animate stores an unsigned 16-bit readback but animates the signed value: -1 reads back 65535 and groups at that negative count; probed for -1/-2, other values above 32767 assume the same int16 rule and a wrong total bakes), easing position/rotation/scale around a solved pivot with unwrapped endpoint rotation. Several or partial spans on one stage layer merge into one transform when every tween on it qualifies and every frame outside the spans is a constant hold run (an off-pose run becomes an explicit hold key; a run that moves, changes item or carries a color effect keeps the hold bake); the multi/partial merge was verified live for adjacent, held-gap and lead/tail partial spans, and the group fallbacks/holds were verified live, including the `classic;group=slot-drift`, `classic;group=slot-geometry`, `classic;group=item`, `classic;group=span-count`+`rotation-mode`, `classic;group=hold` and `color-effect` diagnostics (`verification-runs/lottie-render-2026-11-21T00-18-03-084Z-40620`). The off-pose hold rule was verified live (`verification-runs/lottie-render-2026-11-23T03-01-54-225Z-26802`): constant lead/gap/tail holds matched within 0.174 px / 0.337 px (x/y) / 0.331 % / 0.456 deg (including a one-frame gap, first-frame lead, last-frame tail and equal-pose hold), color-effect holds still baked, and 2,159 B grouped against 3,833 B baked for the same rotating span with a 2 px-moving lead. the relaxed hold tolerance was verified live in run `verification-runs/lottie-render-2026-11-23T03-01-54-225Z-26802` (`smoke_hold_within`: 0.321 px / 0.390 % / 0.355 deg on 11 frames, no hold key); `classic;group=adjacent` remains VM-only; a transform key after the exported range and a sub-range starting inside a span are live-probed by the MovieClip sub-range band. Other rotation modes, non-integer turn counts and a nonzero `auto` count on a multi-frame target fall back to `tween-baked/rotation-mode`. Direction and turn-count behavior was verified on real Animate; see [Animate quirks](docs/animate-quirks.md) and [Lottie diagnostics](docs/lottie-diagnostics.md).

- `export_lottie` exports instance alpha (`colorMode` `alpha`) as the instance layer's opacity (`ks.o`, 0-100) on static frames and as per-frame hold keys on Motion spans (or Bézier opacity keys, below). A Motion span's alpha is read from `Colors > Alpha_ColorXform > Alpha_Amount` in the Motion XML (the DOM `colorAlphaPercent` does not interpolate, so the curve is evaluated per frame); a span with alpha plus another unsupported channel is still omitted whole. Nested instances multiply their own and their ancestors' layer opacity, so a zero parent hides the child. Classic tween alpha stays deferred (the span is omitted with `tween`), and brightness, tint and advanced effects still produce `color-effect`. The live smoke `verification-runs/lottie-render-2026-11-23T10-02-39-106Z-12183` compares a Motion fade, a static alpha row and a nested pair on all 11 frames within 1 % opacity, and `smoke:replay --strict` passes on it. See [Lottie diagnostics](docs/lottie-diagnostics.md).

- `export_lottie` writes a supported Motion alpha span as Lottie opacity keyframes with Bézier handles from the Motion XML (`o`/`i`), including multi-segment curves, zero-delta hold segments and overshooting handles, because the curve is the same cubic the per-frame XML samples come from; a span keeps the per-frame hold keys when a handle cannot be written as a Lottie segment or the span falls outside the exported range. A curve under a flattened ancestor alpha stays baked. The live smoke `verification-runs/lottie-render-2026-11-23T12-06-53-578Z-49023` compares a non-linear alpha dip on all 11 frames within 2 % opacity, and `smoke:replay --strict` passes. See [Lottie diagnostics](docs/lottie-diagnostics.md).

- `export_lottie` writes a supported Motion position/rotation/scale span on an eligible instance as one instance row with Lottie `p`/`r`/`s` Bézier curves taken from the Motion XML (position anchors are span-start deltas, rotation/scale anchors absolute, the pivot is the Motion transform point). `p` and `s` curve only when both dimensions share one normalized curve, a property that cannot curve keeps per-frame hold keys (mixed allowed), a span outside the exported range or one with an animated alpha stays flattened, and flattened shapes and hoisted paths keep the per-frame bake; the estimated transform point is checked against the sampled poses and a miss bakes the span, a fully curved span drops its `tween-baked`/`motion` diagnostic, and adjacent Motion spans flatten the layer. Live smoke `verification-runs/lottie-render-2026-11-23T14-06-24-006Z-17133` compares a non-linear p/r/s curve on all 11 frames and `smoke:replay --strict` passes. See [Lottie diagnostics](docs/lottie-diagnostics.md).

### Fixed

- `export_lottie` samples a mirrored Motion span (negative scale: a constant -1 flip or a 1 → -1 crossing) instead of omitting it: Animate reads such a frame with `rotation` NaN and the flip in `skewX`/`skewY` (a -1 `Scale_X` reads 0 / 180, a -1 `Scale_Y` reads 180 / 0, and a rotated mirror reads its two axis angles), which the sampler now decomposes into the matrix. A MovieClip hoisted below a Graphic takes the sampled per-frame Motion matrix for its row, so it follows a Motion span on that placement instead of staying at the stale start pose. Both were verified against Animate PNGs: the constant X and Y flips each at 0 px on 11 frames, a rotated mirror within 0.03 px / 0.02 % / 0.16°, and the 1 → -1 crossing at 0 px on 10 of 11 frames, where zero-scale frame 5 is an anti-aliased sliver in both (8.93 vs 7.03 px², dy 0.96 px); the hoisted row's origin matched every visible frame. The live smoke `verification-runs/lottie-render-2026-11-23T09-09-05-450Z-70078` compares a constant flip, the crossing and a hoisted-clip region on all 11 frames, and `smoke:replay --strict` passes on it. See [Lottie diagnostics](docs/lottie-diagnostics.md).

## 0.4.0

### Added

- Added `get_air_descriptor` and `set_air_descriptor` to read and patch an existing AIR `-app.xml` by open document or absolute path. Editing supports `dryRun`, field validation, and a same-folder `.bak`; the AIR settings dialog may rewrite the file.
- `preflight_publish` checks AIR Desktop, Android and iOS documents: the adjacent application descriptor (well-formed, `<id>`, `<versionNumber>`), declared icon PNGs and sizes, iOS `Assets.car` presence and the Android `<resdir>` adaptive icon (`mipmap-anydpi-v26/icon.xml`). Signing files, `Assets.car` contents and packaging remain unchecked.
- Added `npm run call -- <tool> '<json>'` to call a tool on the locally built server.

### Changed

- **Breaking (0.4.0):** The MCP server now lists only `search_tools`, `execute_readonly`, `execute_write`, and direct `run_jsfl`. The other operation names (for example, `publish`) are no longer individual MCP tools. Use `search_tools` with `{"query":"publish"}` to read its schema and warnings, then call `execute_write` with `{"name":"publish","arguments":{}}`; use `execute_readonly` for operations marked read-only (for example, `{"name":"get_status","arguments":{}}`). Existing client permission rules such as `mcp__animate__publish` stop matching; replace them with rules for the corresponding entrance (using your configured server name), and deny `run_jsfl` directly if needed. Approvals are per entrance, **not per inner operation**: inspect `name` and `arguments` before approval, because “always allow” for `execute_write` permits future calls to all write operations.

### Fixed

- `set_air_descriptor` rejects icon paths that escape the descriptor directory through symlinks.
- `test_movie` now polls the Output panel for up to about 6 seconds, so startup `trace` output that appears after the first 2-second read is no longer missed.
- `edit_tween` description now says `createTween` ease goes on the destination keyframe.

## 0.3.2

### Fixed

- Fixed npm/npx symlink startup by resolving the executable path before checking the server entrypoint.

## 0.3.1

### Fixed

- The publish workflow waits for npm package visibility before publishing to the MCP Registry and can recover a failed registry publish without republishing an existing npm version.

## 0.3.0

### Added

- Added `get_status` for a short Animate responsiveness probe and open-document summary; it does not report unsaved changes.
- Added read-only `preflight_publish` checks and audit findings without saving or publishing. Output-file checks are limited to safe candidate names beside the FLA, and compilation remains unchecked.
- Added `visual_regression` to save and compare named frame Baselines, with guarded overwrite and diff images for failed comparisons.

- Added `createShapeTween` to `edit_tween` for shape tweens between raw-shape keyframes, with `ease` (-100–100) and `blend` (`distributive` or `angular`). `setEase` accepts a number for shape tweens. Shape hints are not supported.

### Changed

- `inspect_timeline` reports shape tween spans with `ease` and `blend`.
- `inspect_timeline` accepts `geometry: true` to read bounds and symbol playback metadata, including interpolated tween values when available.

## 0.2.0

### Added

- Added `audit_document` to suggest unused Library items, empty keyframes, and default-looking names. Findings are review hints, not proof that items are safe to delete.
- Added `diff_captures` to compare two captured PNGs and report changed pixels with a highlighted difference image.
- Added `verify_canvas_output` to publish HTML5 Canvas output, check it in Chrome for loading errors, and capture a screenshot. Publishing is the default and overwrites existing outputs; use `publish: false` to check existing output.
- Added a tool reference in English and Japanese (`TOOLS.md` and `TOOLS.ja.md`) and included both in the npm package.

### Changed

- `publish` distinguishes verified AS3 compiler diagnostics from unavailable output and unchecked Canvas output; an empty error list does not always prove a clean build.
- `audit_document` accepts an optional document selector when multiple documents are open.
- Updated both READMEs with usage examples, architecture diagrams, and smoke-test instructions.

### Fixed

- Timeline edits report partial failures and restore the original layer by identity rather than by stale index.
- Canvas verification uses platform-native paths and ignores the browser's favicon 404.

## 0.1.9

### Added

- Added `edit_text` for adding and updating whole text fields, with text read-back in `inspect_timeline`.
- Added `import_assets` for images and audio, refusing Library name collisions before Animate can open a blocking dialog.
- Added `set_document_properties` for stage size, frame rate, and background color; `get_document_info` now reports background color.
- Added `edit_library` operations `findUsages`, `createSymbol`, and `duplicateItem`.
- Added graphic `loop`/`firstFrame` and symbol swapping to `edit_elements`.

## 0.1.8

### Added

- Added `open_document`, `save_document`, and `close_document` for explicitly targeted document operations; overwrite and discard require explicit confirmation.
- Added `convert_to_symbol` to convert explicitly addressed elements on one frame into a named symbol; linkage remains a separate `edit_library` operation.
- Added read-only `read_output` to return raw Output and Compiler Errors panel text with parsed compiler diagnostics when available; panel contents may be stale or mixed.
- Added `test_movie` for saved AS3 documents; it leaves the Player open and returns compiler diagnostics plus one bounded Output-panel delta.
- `edit_elements` can add a Library item to a named layer and frame (`{ op: "add", item, layer, frame, x?, y?, set? }`), creating the layer and extending the timeline if needed. Omitted coordinates default to the stage center.
- `edit_library` gained `getLinkage` and `setLinkage` to read and update AS3 linkage (`exportForAS`, `className`, `baseClass`, `exportInFirstFrame`) on Flash/AS3 documents. HTML5 Canvas linkage is not supported.
- `capture_frame` accepts `range: { start, end, step? }` to capture up to 24 frames as ordered PNG images, returned in `structuredContent.captures`.

### Changed

- `apply_scripts` detects linkage export/class-name changes after `export_scripts` and rejects stale exports. Existing exports created before this fingerprint change must be re-exported; preserve any unapplied script edits before using `force: true` (which discards them).
- `publish` now reports `compilerOutput` as `verified`, `unavailable`, or `not_checked` (HTML5 Canvas); `ok: true` with unavailable or unchecked diagnostics does not confirm an error-free build.
- `edit_elements` is no longer marked idempotent (`idempotentHint: false`), because `add` creates new elements on each call.

## 0.1.7

### Added

- Added `edit_elements` to set instance properties on validated timeline keyframes.
- Added `capture_frame` to return a PNG of one frame from the active AS3 or HTML5 Canvas timeline.
- Added `publish` for AS3 and HTML5 Canvas documents; Canvas compile errors cannot be detected.

### Changed

- Retry empty AS3 publish compiler output once; if it remains empty, report that no errors were reported instead of failing.
- `edit_elements` now rejects non-instance elements and marks its changes as destructive; supplied `filters` replace all existing filters, and `[]` clears them.
- `edit_elements` read-back elements now use the same fields as `inspect_timeline`, plus operation references. **Breaking:** the old `colorMode` field is replaced by `colorEffect.mode`.
- `publish` now reads the code of AS3 compiler warnings correctly (Animate prefixes them with `Warning:`, which was reported as the code).
- `edit_elements` and `edit_tween` now switch to the requested scene before editing (and restore the original) instead of silently doing nothing for color effects on a scene that is not open.
- Preserve compiler error and warning lines as plain diagnostics when Animate's location/code format cannot be parsed.

## 0.1.6

### Changed

- Added npm package description and search keywords.

## 0.1.5

### Changed

- Prepared the package for publication to the official MCP Registry.
- Changed the recommended MCP client registration name from `animate` to `animate-mcp`.

## 0.1.4

### Added

- Added `inspect_timeline` to inspect layers, keyframes, instances, and tweens.
- Added `edit_tween` to create motion and classic tweens with preset or custom easing.
- Added an `edit_timeline` operation to distribute instances across separate layers.
- Added `install_greensock` to install GreenSock-AS3 for ActionScript 3 documents.

### Changed

- `get_document_info` now reports the ActionScript version and GreenSock installation status.
- Consolidated Export workspace manifest handling and updated usage and tool documentation in both READMEs.

### Fixed

- Failed GreenSock installations no longer leave an empty `com/` directory behind.

## 0.1.3

### Added

- Added `edit_library` to create folders, move, rename, or delete items, and list unused items. Deletion requires confirmation and refuses items in use.

### Changed

- `apply_scripts` now rejects stale exports and requires a new export when the library has changed since Export.

## 0.1.2

### Added

- Added `edit_timeline` to edit layers and frames in scenes and library symbols, including shifting one layer's contents later without affecting other layers.
- `apply_scripts` can now add ActionScript or HTML5 Canvas scripts to previously scriptless frames; insertion into tween spans is refused.

### Fixed

- Re-export no longer overwrites unapplied scripts added to previously scriptless frames.
- Removed trailing commas that caused script application to fail in some JSFL environments.
