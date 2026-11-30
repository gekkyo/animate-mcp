# Implementation brief

Checklist for a lane brief. Name each item in the brief; this file only lists what a brief keeps forgetting.

## Standards

- Name the `docs/CODING_STANDARDS.md` rules the change touches, by line number and title.
- Range-dependent work: rule 26 (`Range-dependent conversion`) — span at the range start, end and middle, and a range that starts inside a hold or leading frame after a span.
- Span/run edges: rule 33 (`Span and run edges`) — span lengths 1, 2 and 3, plus a requested range start or end on the span edge.
- A tween feature also gets a mixed case: a Classic/Shape span plus a separate non-tween keyframe in the same layer and range.
- Lifting an omission (e.g. mask/masked layers no longer skipped): grep every place that special-cases that kind (`symbolBounds`/viewport, pivot, bounds) and add a fixture made of ONLY that kind; an extra normal layer or `boundsRect` hides the clipping bug.
- A new JSFL branch ships its fixture knob and a dedicated test in the same lane.
- Every new smoke `assert*` helper gets an offline test too: valid sample from the run's readback passes, a one-field mutation throws.
- Every new gate (a condition that omits, bakes or accepts) gets one test that fails when the gate is removed; the lane reports that mutation check. An untested rotation/scale gate was found only in review. A gate whose removal no test can observe is dead code: do not add it. The same applies to an existing omit test: it must reach the gate it names (a fixture that fails another check first passes for the wrong reason).
- Widening a shared function for one scope (symbol vs stage): pass the scope in, and add a test that feeds the untouched scope a positive input and still gets HEAD's omit. A symbol-only change once leaked into stage output and only review caught it.
- VM fixture frame records copy the shape of a probe's readback TSV (a span's terminal record is `startFrame = end`, `duration = frameCount - end`, not `duration 1`); a fixture shape that differs says why in a comment. A `duration 1` terminal hid a sampler bug until review.
- A new export path states its side effects on the export flow (copy, dirty-state, saved/never-saved document) and tests each branch; a mask path that forces the copy was found only in review.
- Run long commands with `background: true` and wait for the completion notice; never `sleep` or poll.
- Before authoring a probe or fixture that calls `createMotionObject`, read the modal notes in `docs/animate-quirks.md` (never on a raw-shape layer; one instance per tween frame).
- A pure-move lane (split/rename) reports: declaration-level old-vs-new comparison, export set equality, order of side effects (file writes, logs), and any lint autofix that edited a body.
- Review briefs say scratch files go to `$TMPDIR`, never the repo.

## Wire formats

- A wire row (e.g. the `K|` mask row) with an ordering, separator or emptiness invariant is checked in both `protocol.ts` and `convert.ts`, with one test per rejected branch (empty field, non-integer, negative, unknown mode, wrong order).
- Per-frame or per-row duplicate checks use a `Set`, not `rows.some`; run `simplify` over the lane's diff before review so duplicated loops and aliases are gone first.

## Smoke fixtures

- Probe constants are `{ x, y }` objects, never pairs; read them as `probe.x` / `probe.y`.
- `addNewLayer` shifts earlier indices: re-find every layer by name with `findLayer` after inserting, and never reuse an index read before the insert.
- Frame 0 must draw the foreground; a fixture whose first keyframe starts later leaves the first captured frame empty.
- Every frame the assertions read has a probe covering it — a probe on the last frame only proves the last frame.
- Holes and multi-contour shapes are authored as one `fl.drawingLayer` path (`makeShape(false, true)`): primitive rectangles plus merge leave separate elements and `punch` is unavailable (`docs/animate-quirks.md`).
- Before adding a helper to a `render/mask/` band or `MASK_JSFL_HELPERS`, grep for an existing one (`stageQuad`, `composeMatrix`, `poseMatrix`, `quadRect`); two slices in a row duplicated them.
- Readback assertions run before the live run: drawn state, layer order, quads, matrix and pose values come from Animate, not from the authored rectangle.
