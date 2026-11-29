# Implementation brief

Checklist for a lane brief. Name each item in the brief; this file only lists what a brief keeps forgetting.

## Standards

- Name the `CODING_STANDARDS.md` rules the change touches, by line number and title.
- Range-dependent work: rule 26 (`Range-dependent conversion`) — span at the range start, end and middle, and a range that starts inside a hold or leading frame after a span.
- Span/run edges: rule 33 (`Span and run edges`) — span lengths 1, 2 and 3, plus a requested range start or end on the span edge.
- A tween feature also gets a mixed case: a Classic/Shape span plus a separate non-tween keyframe in the same layer and range.

## Smoke fixtures

- Probe constants are `{ x, y }` objects, never pairs; read them as `probe.x` / `probe.y`.
- `addNewLayer` shifts earlier indices: re-find every layer by name with `findLayer` after inserting, and never reuse an index read before the insert.
- Frame 0 must draw the foreground; a fixture whose first keyframe starts later leaves the first captured frame empty.
- Every frame the assertions read has a probe covering it — a probe on the last frame only proves the last frame.
- Readback assertions run before the live run: drawn state, layer order, quads, matrix and pose values come from Animate, not from the authored rectangle.
