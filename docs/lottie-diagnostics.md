# Lottie export diagnostics

Diagnostics are returned as `{ frame, layer, kind }`, plus a `reason` for kinds that have one. Frame numbers are 1-based. A diagnostic means the affected content was omitted or could not be represented, except `tween-baked`, which is informational; no diagnostic fails the entire export.

## Fixed diagnostic kinds

| Kind | Meaning |
| --- | --- |
| `open-contour` | An open contour contains a cycle, half-edge/vertex data cannot be read, or a shape slot changes between open and closed topology. |
| `hole` | The shape contains an interior no-fill contour (a hole). |
| `multiple-contours` | More than one solid interior contour was found. |
| `non-solid-fill` | The shape has an unsupported or non-solid fill; a stroke-only contour with a supported stroke is exported without a fill item. |
| `non-finite-contour` | A contour vertex is not finite. |
| `curve` | Curve controls are unreadable/inconsistent, or a non-curve path is not a supported rectangle. |
| `too-many-edges` | Contour traversal exceeded its 4096-edge guard. |
| `mixed-stroke` | Stroke coverage or edge attributes differ, or cap/join/miter settings change across frames in one shape slot. |
| `non-solid-stroke` | Stroke style is unsupported, width is invalid, or cap/join/miter metadata is outside the supported values. |
| `non-opaque-stroke` | Animate reports an unsupported `stroke.alpha` value. Alpha encoded in the stroke color is exported. |
| `non-rectangle` | A straight-edged contour is not an axis-aligned rectangle. |
| `symbol` | A supported symbol's playback setting is invalid, or reading/expanding its timeline fails. |
| `color-effect` | An instance at any nesting depth uses an unsupported color effect; its subtree is omitted. |
| `matrix` | A composed symbol matrix is unreadable/degenerate, or a stroked path uses a non-similarity composed transform. |
| `nested-symbol` | An instance's effective `symbolType` is unsupported (such as Button), or its library item has no timeline, at any depth. |
| `frame-script` | An exported main-timeline keyframe has a non-blank script (ignored), or any keyframe script in a MovieClip has an unsupported statement/target or a script-jump cycle; the whole MovieClip falls back to simple looping. |
| `mask` | A stage or symbol timeline layer is a mask or masked layer. |
| `tween` | A stage or symbol timeline tween frame was omitted. `motion-not-supported` means a Motion tween, `convert-failed` means conversion threw, and `not-keyframed` means conversion left non-keyframes. Other omissions, such as unsupported color effects or a never-saved document, may have no `reason` (VM: `server/test/lottie/export-lottie.test.ts`). |
| `tween-baked` | A tween frame was converted for ordinary extraction (one hold key per exported frame), or an eligible rotating span fell back from a group transform. Reasons: `classic` (ordinary Classic conversion could not be compacted), `shape` (Shape tween), `unsupported-ease` (custom or out-of-range numeric easing), `ease-out-of-tolerance` (translate/scale approximation exceeded tolerance), `rotation-mode` (rotating Classic span has an unsupported rotation mode or turn count), `skew` (a per-frame instance matrix is singular or not orthogonal), and `group-out-of-tolerance` (pivot-based group approximation exceeded tolerance or the pivot fit was degenerate). Informational; ordinary contour limitations still apply. |
| `text` | A text element is unsupported. |
| `group` | A group element is unsupported. |
| `drawing-object` | A drawing-object element is unsupported. |
| `image` | A bitmap instance is unsupported. |
| `audio` | A sound instance is unsupported. |
| `unsupported` | The element type is not otherwise classified. |

For other unsupported element types, `kind` may be the Animate `elementType` or `instanceType` string.

Alpha and color effects on symbol instances are unsupported and produce `color-effect` (verified on real Animate: colorMode `advanced`, 50% alpha).

Graphic/MovieClip instances are recursively flattened according to the instance's `symbolType` (VM coverage: `server/test/lottie/export-lottie.test.ts`). MovieClips simulate keyframe entry scripts `stop()`, `play()`, `gotoAndPlay()` and `gotoAndStop()` with optional `this.` and literal 1-based frame numbers or quoted `name` frame labels; semicolons are optional at line ends, and blank lines and comments are ignored. Before playback, every keyframe script in that MovieClip is parsed, including statements after a goto and keyframes that playback never reaches. Any unsupported statement, target or jump cycle emits `frame-script` and uses simple-loop playback for the whole MovieClip, not a mixture of playback modes. Graphic scripts are ignored silently; non-blank main-timeline scripts are ignored with `frame-script` diagnostics. A nested child's elapsed time is its parent's selected inner frame minus the child's exposure start: a stopped parent therefore freezes the child, even if that child MovieClip would independently continue at runtime. This mapping restarts child playback when its parent rewinds or changes keyframes; a child inside a held `single frame` Graphic remains fixed. **unverified:** Runtime Flash may instead continue child playback across parent rewinds or keyframe changes; whether a goto re-runs the target keyframe script and ignores later statements on the source keyframe, as this simulator does, and frame-script playback overall have not been compared against real Animate output. These are VM-tested exporter rules, not verified Flash runtime behavior.

## Baked tween

Both baking and Bézier output require a saved FLA without unsaved edits. Animate converts spans with `timeline.convertToKeyframes` on a disposable copy in the OS temp folder, closes it without saving, and deletes it. The original document, its selection, frame and layer locks stay unchanged. If a copy is needed and the document has unsaved edits, export stops with this exact message (real Animate: `verification-runs/lottie-render-2026-11-19T05-22-12-965Z-77436/mcp-calls.jsonl`):

> The document has a tween span and unsaved edits; save and run again before exporting Lottie.

With an explicit `outputDir`, a never-saved document can still export non-tween content; its tween frames are reported as `tween`. Documents with only unsupported Motion tweens do not require a copy (VM: `server/test/lottie/export-lottie.test.ts`).

A supported Classic tween span (`frame.tweenType === "motion"`) on the stage or inside a Graphic/MovieClip that does not qualify for Bézier output uses one hold key per frame from Animate's interpolated values. Each baked frame emits `tween-baked`, normally with reason `classic`; the span's end keyframe is an ordinary frame unless it begins another tween.

An eligible rotating Classic span can instead use a Lottie group transform: a complete stage-level span with a single static symbol instance and a supported numeric ease, rotating with `motionTweenRotate=auto` (zero turns) or with `motionTweenRotate` `clockwise`/`counter-clockwise` and a non-negative integer `motionTweenRotateTimes`. Other rotation modes and invalid turn counts fall back to bake with `tween-baked/rotation-mode`. The endpoint rotation in the `G` row is the unwrapped total: `auto` uses the shortest signed endpoint delta (a span crossing the ±180° boundary stays continuous), `clockwise` adds whole positive turns, and `counter-clockwise` adds whole negative turns. The `G` row carries the local pivot `c`, the eased world positions of `c` at both endpoints, and endpoint rotation and scale. The emitted group uses `c` as its anchor, eases position/rotation/scale together, and keeps the path in symbol-local coordinates. Position tolerance is 0.5 px, scale tolerance 1%, and rotation tolerance 1 degree. A successful group export is not reported as `tween-baked`.
Group output applies only when the exported range is exactly one rotating Classic tween span; otherwise the tween uses `tween-baked`.

For `group-out-of-tolerance`, detail fields include failing-channel maxima, ease, and endpoint transforms. `frames` contains samples within ±2 frames of each failing channel's maximum-error frame. Position errors are pixels; scale errors are percentages and rotation errors are degrees. A degenerate fit reports `channels=position:degenerate-pivot`. The `rotation-mode` and `skew` reasons have no additional detail fields.

A supported Shape span (`frame.tweenType === "shape"`) uses the same disposable-copy path. Its converted frames use Animate's per-frame contour vertices and report `tween-baked` with reason `shape` (VM and pure tests in `server/test/lottie/`; real render in `verification-runs/lottie-render-2026-11-19T05-29-27-379Z-7905/tween/`).

A span whose start or end keyframe has a color effect keeps `tween`. The tested Classic alpha span exposed intermediate opacity only after conversion to keyframes, but the exporter does not flatten instance color effects (see [Animate quirks](animate-quirks.md)). FLAs with an AS3 document class or source path also keep `tween`, because a temp copy can lose relative class resolution; these exports don't require saving first. If Animate throws during conversion, `tween` has reason `convert-failed`; if the frames are not ordinary timeline keyframes afterward, the reason is `not-keyframed`. Motion spans (`motion object`) are not converted and emit `tween` with `motion-not-supported`: even full-span conversion left the tested tween as a motion object with a stale matrix. These fallback paths are covered by `server/test/lottie/export-lottie.test.ts`.

### Easing approximation

A complete stage Classic span can use two cubic Bézier path keys if it only translates/scales a single static symbol with one unstroked path. Both endpoints must be in the export range and the path must stay in the same output slot. The exporter checks the numeric ease (-100 to 100) against the converted frames on the disposable copy: position within 0.5 px, scale within 1%, and exported path vertices and tangents within 0.5 px with no style or topology changes. Compact spans do not emit `tween-baked`. For stage spans that reach the ease check, custom or unsupported ease falls back to `tween-baked/unsupported-ease`, and matrix samples outside tolerance fall back to `tween-baked/ease-out-of-tolerance`. Nested spans, clipped spans, and other ineligible geometry retain baked hold keys rather than being compacted. See `server/test/lottie/{convert,export-lottie}.test.ts` and [Animate quirks](animate-quirks.md).

Evidence: hold keys of a rotating span (`server/test/lottie/convert.test.ts`), MovieClip baking and per-keyframe Graphic playback (`server/test/lottie/export-lottie.test.ts`), and `smoke-lottie-render` on real Animate (rotation on stage and eased scale inside a Graphic, `verification-runs/lottie-render-2026-11-19T05-13-19-526Z-46565/tween/`). A separate real-Animate probe matched export to MovieClip timeline positions with a custom position ease and matched a tweened three-frame Graphic to Animate's PNG colors. The same probe verified the alpha and AS3 dependency limitations above; see [Animate quirks](animate-quirks.md).

## Precedence

For one raw shape, topology checks run in this order: `hole`, `multiple-contours`, `non-solid-fill`. A contour with neither a supported fill nor a stroke is silently omitted. Read/geometry failures can therefore precede stroke diagnostics. Open path graphs must have no interior contour and no cycles; they are split into open chains at branch vertices, with each chain emitted as an independent path, and disjoint open contours emitted independently. A real-Animate T-junction smoke (three split paths, 8px stroke, round caps) had no junction gap: the 21×21 junction mask contained 224 red pixels in both Animate and lottie-web, with zero mask differences. The full fixture differed by only 7 thresholded pixels (Animate 886, lottie-web 879), localized to the outside end caps; the alpha-normalized mask differed by 4 pixels at the bottom cap. Offline lottie-web renders of this T with butt, round and square caps all had the same 224-pixel junction mask, so this geometry did not produce a notch with any tested cap. For changing vertex counts, the pinned lottie-web 5.13.0 render of exporter-produced JSON (2 real vertices padded with a duplicate endpoint, then 3 real vertices) showed the square cap following the last nonzero segment: horizontal at the padded frame and diagonal at the 3-vertex frame. See `verification-runs/lottie-render-2026-11-18T13-46-35-778Z-36334/` and `verification-runs/lottie-cap-padding-2026-11-18/`. If one shape slot alternates between open and closed paths, frames whose topology differs from its first supported path yield `open-contour` and hold the previous supported path, so emitted Lottie `c` stays constant. Fill presence may vary in a slot: the exporter keeps the path and switches fill opacity between 0 and 100 rather than relying on Lottie fill-item topology changes. Within stroke diagnostics, edge disagreement yields `mixed-stroke` first; for uniform edges, unsupported style yields `non-solid-stroke`, then unsupported `stroke.alpha` metadata yields `non-opaque-stroke`, then width and cap/join/miter metadata yield `non-solid-stroke`. Alpha encoded in 8-digit fill and stroke colors is supported. Diagnostics are deduplicated by frame, layer, and kind.
