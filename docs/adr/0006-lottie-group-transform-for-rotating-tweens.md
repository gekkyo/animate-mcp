---
status: accepted
---

# Export rotating Classic tweens as a group transform, widening to all symbols later

The exporter flattens symbols and bakes each instance matrix into path vertices, so a rotating Classic tween is baked per frame (60-frame rectangle: 17.5 KB minified, about 4x the estimated 4.3 KB of a two-key group transform). We will emit a Lottie group `tr` (position, rotation, scale, two keys with Bezier ease) for rotating Classic tweens only, with vertices in the symbol's local coordinates; a `G` wire row carries the keys. The anchor is the tween's pivot point c (the local point Animate eases along a straight line, in practice the instance transformation point), and position is the eased-linear world position of c, `lerp(M0·c, M1·c, easedFraction)`. The first design (anchor at the origin, position = matrix translation tx/ty) was disproved in real Animate: tx/ty are not eased-linear under rotation (17 px error at the middle frame), while rotation and scale match the ease exactly. c is solved at export time from the per-frame matrices (least squares); the existing tolerance check falls back to bake if no c fits. Anything outside the verified case stays baked with a `tween-baked` reason.

## Considered Options

- **Emit a group hierarchy for every symbol now**: cleaner and smaller overall, but touches nearly every converter test and smoke fixture. Deferred, not rejected: this ADR is the first step toward it.
- **Keep baking**: accuracy is already within tolerance (0.305 px, 0.340%); only size suffers.

## Consequences

- Widened slice: single stage-level symbol with `motionTweenRotate=auto` (zero turns, including ±180° crossings) or `clockwise`/`counter-clockwise` with a non-negative integer `motionTweenRotateTimes`; the `G` row's endpoint rotation is the unwrapped total, per the saved-copy probe in [Animate quirks](../animate-quirks.md). `none`-mode rotation, `auto` with nonzero turns, and non-integer/negative counts fall back to `tween-baked/rotation-mode`. Skew, nested symbols, and partial or multiple spans stay baked (`lottie-tween-deferred`).
- Unsupported or out-of-tolerance group spans fall back to bake with a `tween-baked` reason; the measured tolerances are 0.5 px position, 1% scale, and 1 degree rotation.
- The local-coordinate path plus `tr` is the same shape the all-symbol hierarchy needs, so widening later does not redo this work.
