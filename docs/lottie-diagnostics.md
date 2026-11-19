# Lottie export diagnostics

Diagnostics are returned as `{ frame, layer, kind }`. Frame numbers are 1-based. A diagnostic means the affected content was omitted or could not be represented; it does not fail the entire export.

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
| `tween` | A stage or symbol timeline frame is part of a tween. |
| `text` | A text element is unsupported. |
| `group` | A group element is unsupported. |
| `drawing-object` | A drawing-object element is unsupported. |
| `image` | A bitmap instance is unsupported. |
| `audio` | A sound instance is unsupported. |
| `unsupported` | The element type is not otherwise classified. |

For other unsupported element types, `kind` may be the Animate `elementType` or `instanceType` string.

Alpha and color effects on symbol instances are unsupported and produce `color-effect` (verified on real Animate: colorMode `advanced`, 50% alpha).

Graphic/MovieClip instances are recursively flattened according to the instance's `symbolType` (VM coverage: `server/test/timeline/export-lottie.test.ts`). MovieClips simulate keyframe entry scripts `stop()`, `play()`, `gotoAndPlay()` and `gotoAndStop()` with optional `this.` and literal 1-based frame numbers or quoted `name` frame labels; semicolons are optional at line ends, and blank lines and comments are ignored. Before playback, every keyframe script in that MovieClip is parsed, including statements after a goto and keyframes that playback never reaches. Any unsupported statement, target or jump cycle emits `frame-script` and uses simple-loop playback for the whole MovieClip, not a mixture of playback modes. Graphic scripts are ignored silently; non-blank main-timeline scripts are ignored with `frame-script` diagnostics. A nested child's elapsed time is its parent's selected inner frame minus the child's exposure start: a stopped parent therefore freezes the child, even if that child MovieClip would independently continue at runtime. This mapping restarts child playback when its parent rewinds or changes keyframes; a child inside a held `single frame` Graphic remains fixed. **unverified:** Runtime Flash may instead continue child playback across parent rewinds or keyframe changes; whether a goto re-runs the target keyframe script and ignores later statements on the source keyframe, as this simulator does, and frame-script playback overall have not been compared against real Animate output. These are VM-tested exporter rules, not verified Flash runtime behavior.

## Precedence

For one raw shape, topology checks run in this order: `hole`, `multiple-contours`, `non-solid-fill`. A contour with neither a supported fill nor a stroke is silently omitted. Read/geometry failures can therefore precede stroke diagnostics. Open path graphs must have no interior contour and no cycles; they are split into open chains at branch vertices, with each chain emitted as an independent path, and disjoint open contours emitted independently. A real-Animate T-junction smoke (three split paths, 8px stroke, round caps) had no junction gap: the 21×21 junction mask contained 224 red pixels in both Animate and lottie-web, with zero mask differences. The full fixture differed by only 7 thresholded pixels (Animate 886, lottie-web 879), localized to the outside end caps; the alpha-normalized mask differed by 4 pixels at the bottom cap. Offline lottie-web renders of this T with butt, round and square caps all had the same 224-pixel junction mask, so this geometry did not produce a notch with any tested cap. For changing vertex counts, the pinned lottie-web 5.13.0 render of exporter-produced JSON (2 real vertices padded with a duplicate endpoint, then 3 real vertices) showed the square cap following the last nonzero segment: horizontal at the padded frame and diagonal at the 3-vertex frame. See `verification-runs/lottie-render-2026-11-18T13-46-35-778Z-36334/` and `verification-runs/lottie-cap-padding-2026-11-18/`. If one shape slot alternates between open and closed paths, frames whose topology differs from its first supported path yield `open-contour` and hold the previous supported path, so emitted Lottie `c` stays constant. Fill presence may vary in a slot: the exporter keeps the path and switches fill opacity between 0 and 100 rather than relying on Lottie fill-item topology changes. Within stroke diagnostics, edge disagreement yields `mixed-stroke` first; for uniform edges, unsupported style yields `non-solid-stroke`, then unsupported `stroke.alpha` metadata yields `non-opaque-stroke`, then width and cap/join/miter metadata yield `non-solid-stroke`. Alpha encoded in 8-digit fill and stroke colors is supported. Diagnostics are deduplicated by frame, layer, and kind.
