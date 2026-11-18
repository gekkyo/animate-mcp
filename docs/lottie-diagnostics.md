# Lottie export diagnostics

Diagnostics are returned as `{ frame, layer, kind }`. Frame numbers are 1-based. A diagnostic means the affected content was omitted or could not be represented; it does not fail the entire export.

## Fixed diagnostic kinds

| Kind | Meaning |
| --- | --- |
| `open-contour` | The contour is open or its half-edge/vertex data cannot be read. |
| `hole` | The shape contains an interior no-fill contour (a hole). |
| `multiple-contours` | More than one solid interior contour was found. |
| `non-solid-fill` | The shape has no supported solid interior fill. Stroke-only contours currently use this diagnostic. |
| `non-finite-contour` | A contour vertex is not finite. |
| `curve` | Curve controls are unreadable/inconsistent, or a non-curve path is not a supported rectangle. |
| `too-many-edges` | Contour traversal exceeded its 4096-edge guard. |
| `mixed-stroke` | Stroke coverage or edge attributes differ, or cap/join/miter settings change across frames in one shape slot. |
| `non-solid-stroke` | Stroke style is unsupported, width is invalid, or cap/join/miter metadata is outside the supported values. |
| `non-opaque-stroke` | Animate reports an unsupported `stroke.alpha` value. Alpha encoded in the stroke color is exported. |
| `non-rectangle` | A straight-edged contour is not an axis-aligned rectangle. |
| `symbol` | A symbol timeline or playback setting is missing or unreadable. |
| `color-effect` | The instance uses an unsupported color effect. |
| `matrix` | A symbol matrix is unreadable/degenerate, or a stroked symbol uses a non-similarity transform. |
| `nested-symbol` | A symbol contains another symbol instance. |
| `mask` | The source layer is a mask or masked layer. |
| `tween` | The source frame is part of a tween. |
| `text` | A text element is unsupported. |
| `group` | A group element is unsupported. |
| `drawing-object` | A drawing-object element is unsupported. |
| `image` | A bitmap instance is unsupported. |
| `audio` | A sound instance is unsupported. |
| `unsupported` | The element type is not otherwise classified. |

For other unsupported element types, `kind` may be the Animate `elementType` or `instanceType` string.

Alpha and color effects on symbol instances are unsupported and produce `color-effect` (verified on real Animate: colorMode `advanced`, 50% alpha).

## Precedence

For one raw shape, topology checks run in this order: `hole`, `multiple-contours`, `non-solid-fill`. Read/geometry failures can therefore precede stroke diagnostics. Within stroke diagnostics, edge disagreement yields `mixed-stroke` first; for uniform edges, unsupported style yields `non-solid-stroke`, then unsupported `stroke.alpha` metadata yields `non-opaque-stroke`, then width and cap/join/miter metadata yield `non-solid-stroke`. Alpha encoded in 8-digit fill and stroke colors is supported. Diagnostics are deduplicated by frame, layer, and kind.
