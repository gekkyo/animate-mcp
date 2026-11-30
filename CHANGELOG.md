# Changelog

## Unreleased

### Added

- Added `export_lottie`: exports a timeline or frame range as minified Lottie JSON with a custom output directory, safe conflict handling and diagnostics for skipped elements. Works on a disposable copy of the saved FLA; the original is not changed. Beta. See [Lottie diagnostics](docs/lottie-diagnostics.md) for what is skipped and why.
- Tweens: Classic and Shape spans (baked or as Bézier keys), Motion spans (position, rotation, scale), and rotating Classic spans (as a group transform). Other animated Motion channels are omitted.
- Alpha: instance alpha exports as layer opacity, including Motion and Classic alpha tweens.
- Gradients: static linear and radial gradient fills, and straight-rectangle `Reflect`/`Repeat` linear fills, export as Lottie gradient fills.
- Masks:
  - Stage masks: solid contours with holes, several contours, Shape-tweened masks, several mask stacks, one mask over several layers.
  - Mask content: Graphic or one-frame MovieClip instances, static, Classic-tweened or Motion-tweened (translation only).
  - Inside Graphic/MovieClip symbol definitions: static, instance and tweened masks, including multi-contour and hole instance masks.
  - Unsupported mask forms are omitted with a `mask` diagnostic.
- No frame-count limit: symbols over 240 frames export as an Instance row with a definition ([ADR 0009](docs/adr/0009-lottie-no-frame-limit.md)).

### Fixed

- Flattened shape layers are wrapped in one group, so static instance alpha is no longer drawn opaque by lottie-web 5.13.0.
- Gradient strokes report `non-solid-stroke` and are omitted instead of exporting the fallback solid colour.
- A saved document is no longer left marked modified by an export.
- A Graphic instance whose `firstFrame` lies past its symbol's last frame is clamped to that frame, so the instance row and the flattened path show the same inner frame.
- Failed exports keep the original error and also report restore or cleanup failures and the leftover copy path. Copy creation and removal are checked before overwriting or deleting anything.

### Changed

- The `search_tools`, `execute_readonly`, `execute_write` and `run_jsfl` parameters now carry a description and a usage example, and the `run_jsfl` description is shorter, for a better MCP schema quality score. Tool names are unchanged.

### Fixed

- The Run queue no longer stalls on a hung Animate process check (`pgrep`/`tasklist`): the check is bounded by the Run deadline and killed, and the next Run proceeds. A custom `ANIMATE_MCP_LAUNCH_COMMAND` child is also killed when its launch times out.
- Stale-file cleanup in `ANIMATE_MCP_RUNS_DIR` removes only files the Runner itself created (`<uuid>.jsfl`, `.result.json`, `.started`); other files in that directory survive, and a pre-existing directory keeps its mode instead of being changed to 0700.
- `install_greensock` refuses a download above 50 MB and kills an extraction that runs longer than 60 seconds.
- `set_air_descriptor` keeps the first `.bak` when the descriptor is edited again, so the backup still holds the original file.
- `export_scripts` stages the new export and swaps it in only on success, so a failed export keeps the previous workspace. Export and Apply also refuse symlinked workspace paths that escape the export directory, and manifest writes use a unique temporary file so concurrent Export and Apply do not race on it.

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
