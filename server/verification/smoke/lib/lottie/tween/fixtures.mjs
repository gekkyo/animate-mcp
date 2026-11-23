// Tween smoke fixture layout and the JSFL that authors it (not in CI).
// Shared by the scenario, the replay runner and the offline tween-render assertions.

// Sample ten Classic/Shape span frames and their terminal keyframe, plus eleven Motion frames.
export const TWEEN_FRAME_COUNT = 11;

// Tween layers live in two documents so a bulk stage read in one cannot leave the other stale (docs/animate-quirks.md).
// Each spec also creates its layer; specs[0] is the base layer and the rest stack above it in order.
/**
 * Builds expected baked diagnostics for consecutive zero-based frame indices.
 * @param frames Zero-based frame indices.
 * @param reason Base diagnostic reason.
 * @param detail Optional exact ";detail" suffix.
 * @returns Expected diagnostic entries.
 */
const expectedBaked = (frames, reason, detail) =>
    frames.map((frame) => ({ frame, reason, ...(detail === undefined ? {} : { detail }) }));
/**
 * Builds expected color-effect diagnostics, which carry no reason.
 * @param frames Zero-based frame indices.
 * @returns Expected diagnostic entries.
 */
const expectedColorEffect = (frames) => frames.map((frame) => ({ frame, kind: "color-effect", reason: "" }));
export const TWEEN_FIXTURES = {
    // Core coverage: stage rotation, eased and compact Classic spans, a nested Graphic, a Shape tween, a supported Motion span and an alpha-unsupported Motion span.
    // Its boxes fit their bands, so rotation is checked on every frame.
    "classic-mix": {
        stageHeight: 560,
        specs: [
            {
                layer: "smoke_tween_rotate",
                x: 60,
                y: 20,
                endX: 380,
                endY: 35,
                rotation: 60,
                scale: 1.5,
                ease: 25,
                rotateMode: "auto",
                minMiddleRotation: 10,
            },
            // Its own one-frame, one-path symbol keeps this the compact E case: a symbol placed 2+
            // times (tween_box is) takes an instance row instead.
            {
                layer: "smoke_tween_plain",
                item: "tween_box_plain",
                x: 60,
                y: 285,
                endX: 380,
                endY: 300,
                rotation: 0,
                scale: 2,
                ease: -50,
            },
            {
                layer: "smoke_tween_nested",
                wrapper: "tween_nested",
                x: 60,
                y: 95,
                endX: 360,
                endY: 110,
                rotation: 60,
                scale: 1.5,
                ease: 0,
            },
            // Static instance alpha and a parent x child pair (50 x 50 = 25 % effective).
            {
                layer: "smoke_alpha_static",
                item: "tween_box",
                x: 60,
                y: 435,
                static: true,
                alpha: 50,
            },
            {
                layer: "smoke_alpha_nested",
                item: "tween_alpha_inner",
                container: "tween_alpha_outer",
                containerAlpha: 50,
                x: 60,
                y: 505,
                static: true,
                alpha: 50,
            },
        ],
        regions: [
            {
                layer: "smoke_tween_rotate",
                top: 0,
                bottom: 70,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
            },
            {
                layer: "smoke_tween_nested",
                top: 70,
                bottom: 145,
                type: "motion",
                // A static wrapper Graphic now exports as one instance row and an A section.
                reason: "group",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
            },
            { layer: "smoke_tween_shape", top: 145, bottom: 200, type: "shape", reason: "shape" },
            {
                layer: "smoke_tween_motion",
                top: 200,
                bottom: 265,
                type: "motion object",
                // Non-linear p/r/s handles must export as one instance row with Bezier transform keys.
                reason: "motion",
                transformCurve: true,
                expectedDiagnostics: [],
            },
            {
                layer: "smoke_tween_motion_alpha",
                top: 340,
                bottom: 405,
                type: "motion object",
                // Alpha is a supported Motion channel; the DOM percent stays stale, so the sampler
                // evaluates Alpha_Amount from the XML. Animate's Motion alpha render sits up to ~1.2 %
                // below the curve (probe probe-alpha-curve-2026-11-23T11-15-46-933Z), so this band
                // allows 2 % opacity.
                reason: "motion",
                alphaTolerance: 0.02,
                alphaCurve: true,
                readback: {
                    startType: "motion object",
                    duration: 10,
                    middleType: "motion object",
                    middleStart: 0,
                    endType: "motion object",
                },
            },
            {
                layer: "smoke_alpha_static",
                top: 405,
                bottom: 470,
                type: "motion",
                reason: "group",
                readback: { startType: "none" },
            },
            {
                layer: "smoke_alpha_nested",
                top: 470,
                bottom: 545,
                type: "motion",
                reason: "group",
                readback: { startType: "none" },
            },
            // The compact Classic ease path is exported as two keys inside this band.
            { layer: "smoke_tween_plain", top: 265, bottom: 340, type: "motion", reason: "bezier", compactPath: true },
        ],
        // Unwrapped endpoint rotation each eligible fixture's group keys must carry (saved-copy probe semantics).
        // The stage rotation and the nested wrapper both rotate 0 -> 60 on their own layer now.
        groupRotations: [
            { start: 0, end: 60 },
            { start: 0, end: 60 },
        ],
        includeShapeMotion: true,
    },
    // Rotation direction/count fixtures; endpoint deltas and turn totals follow the saved-copy probe in docs/animate-quirks.md.
    rotation: {
        stageHeight: 800,
        // Shapes here are taller than their bands once rotated, so a clipped band cannot measure rotation.
        clippedRotation: true,
        specs: [
            {
                layer: "smoke_tween_rotate_cross",
                x: 60,
                y: 370,
                endX: 380,
                endY: 370,
                startRotation: 170,
                rotation: -170,
                scale: 1,
                ease: 0,
                rotateMode: "auto",
                times: 0,
                minMiddleRotation: 170,
            },
            {
                layer: "smoke_tween_rotate_cw",
                x: 60,
                y: 445,
                endX: 380,
                endY: 445,
                rotation: 30,
                scale: 1,
                ease: 0,
                rotateMode: "clockwise",
                times: 1,
            },
            {
                layer: "smoke_tween_rotate_ccw",
                x: 60,
                y: 515,
                endX: 380,
                endY: 515,
                rotation: 30,
                scale: 1,
                ease: 0,
                rotateMode: "counter-clockwise",
                times: 1,
            },
            {
                layer: "smoke_tween_rotate_cw2",
                x: 60,
                y: 585,
                endX: 380,
                endY: 585,
                rotation: 30,
                scale: 1,
                ease: 0,
                rotateMode: "clockwise",
                times: 2,
            },
            {
                layer: "smoke_tween_rotate_full",
                x: 60,
                y: 655,
                endX: 60,
                endY: 655,
                rotation: 0,
                scale: 1,
                ease: 0,
                rotateMode: "clockwise",
                times: 1,
            },
            {
                layer: "smoke_tween_rotate_none",
                x: 60,
                y: 725,
                endX: 380,
                endY: 725,
                rotation: 60,
                scale: 1,
                ease: 0,
                rotateMode: "none",
            },
        ],
        // minRotationChecks is the rotation frames the last real run measured inside each band (2026-11-19T22-26-03), less one.
        regions: [
            {
                layer: "smoke_tween_rotate_cross",
                top: 340,
                bottom: 410,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 10,
            },
            {
                layer: "smoke_tween_rotate_cw",
                top: 410,
                bottom: 480,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 10,
            },
            {
                layer: "smoke_tween_rotate_ccw",
                top: 480,
                bottom: 550,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 8,
            },
            {
                layer: "smoke_tween_rotate_cw2",
                top: 550,
                bottom: 620,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 8,
            },
            {
                layer: "smoke_tween_rotate_full",
                top: 620,
                bottom: 690,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 7,
            },
            {
                layer: "smoke_tween_rotate_none",
                top: 690,
                bottom: 760,
                type: "motion",
                reason: "rotation-mode",
                checkRotation: true,
                minRotationChecks: 10,
            },
        ],
        groupRotations: [
            { start: 170, end: 190 },
            { start: 0, end: 390 },
            { start: 0, end: -690 },
            { start: 0, end: 750 },
            { start: 0, end: 360 },
        ],
        includeShapeMotion: false,
    },
    // Verified live 2026-11-23 (run lottie-render-2026-11-23T05-56-54-956Z-33861): auto/2 groups and matches the render.
    edges: {
        stageHeight: 300,
        specs: [
            {
                layer: "smoke_tween_auto_times",
                x: 60,
                y: 35,
                endX: 380,
                endY: 35,
                rotation: 30,
                scale: 1,
                ease: 0,
                rotateMode: "auto",
                times: 2,
            },
            {
                layer: "smoke_tween_cw_fractional",
                x: 60,
                y: 105,
                endX: 380,
                endY: 105,
                rotation: 30,
                scale: 1,
                ease: 0,
                rotateMode: "clockwise",
                times: 1.5,
                readbackTimes: 2,
            },
            {
                layer: "smoke_tween_cw_negative",
                x: 60,
                y: 175,
                endX: 380,
                endY: 175,
                rotation: 30,
                scale: 1,
                ease: 0,
                rotateMode: "clockwise",
                times: -1,
                readbackTimes: 65535,
            },
            // Equal authored rotations with turn metadata: no diagnostics expected either way. Its
            // target (tween_box) is shared in this document, so it takes an instance row with a
            // constant-rotation span instead of the compact E path.
            {
                layer: "smoke_tween_nonrotating_turns",
                x: 60,
                y: 245,
                endX: 380,
                endY: 245,
                rotation: 0,
                scale: 1,
                ease: 0,
                rotateMode: "auto",
                times: 2,
            },
        ],
        regions: [
            // Probe (docs/animate-quirks.md): Animate ignores auto's turn count, so times 2 groups by
            // the shortest signed endpoint delta (0 -> 30) instead of baking.
            {
                layer: "smoke_tween_auto_times",
                top: 0,
                bottom: 70,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 8,
            },
            // Group export. The old ~4.6 deg rotation error was the band-clipped last frame (ink touches the
            // band top); frames inside the band differ by <= 0.23 deg in 2026-11-20T12-47-46.
            {
                layer: "smoke_tween_cw_fractional",
                top: 70,
                bottom: 140,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 8,
            },
            // Probe (docs/animate-quirks.md): Animate stores the count as uint16 and animates the
            // signed value, so times -1 (read back 65535) groups at 30 + 360*(-1) = -330 degrees.
            {
                layer: "smoke_tween_cw_negative",
                top: 140,
                bottom: 210,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 8,
            },
            // A shared symbol on a non-rotating span: one precomp layer with a constant-rotation
            // transform and no diagnostics.
            {
                layer: "smoke_tween_nonrotating_turns",
                top: 210,
                bottom: 280,
                type: "motion",
                reason: "group",
            },
        ],
        // auto_times ignores its turn count (0 -> 30); cw_fractional stores 1.5 turns as 2
        // (30 + 720 = 750); cw_negative stores -1 as 65535 and groups at 30 - 360 = -330; the
        // non-rotating span's constant rotation is not a group rotation.
        groupRotations: [
            { start: 0, end: 30 },
            { start: 0, end: 750 },
            { start: 0, end: -330 },
        ],
        clippedRotation: true,
        includeShapeMotion: false,
    },
    // Widened group transform: several spans on one stage layer and a span covering only part of
    // the range. Each box rotates in place (its registration point is the box's top-left corner),
    // so every band is tall enough for the ink sweep and rotation is measurable on every frame.
    spans: {
        stageHeight: 400,
        specs: [
            // Two adjacent spans share the endpoint key at frame 5.
            {
                layer: "smoke_tween_spans_adjacent",
                x: 60,
                y: 45,
                startRotation: 0,
                minMiddleRotation: 30,
                keys: [
                    { frame: 5, rotation: 60 },
                    { frame: 10, rotation: 120 },
                ],
                spans: [
                    { start: 0, end: 5, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 5, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
            },
            // A held gap (frames 4-6) keeps the first span's end pose; the second span starts at 100 deg.
            {
                layer: "smoke_tween_spans_gap",
                x: 60,
                y: 135,
                startRotation: 0,
                minMiddleRotation: 30,
                keys: [
                    { frame: 4, rotation: 40 },
                    { frame: 7, rotation: 100 },
                    { frame: 10, rotation: 130 },
                ],
                spans: [
                    { start: 0, end: 4, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 7, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
            },
            // One span inside the range: frames 0-2 hold its start pose and frames 9-10 its end pose.
            {
                layer: "smoke_tween_spans_partial",
                x: 60,
                y: 225,
                startRotation: 0,
                minMiddleRotation: 30,
                keys: [{ frame: 3 }, { frame: 8, rotation: 100 }],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // The gap pose moves between frames 5 and 6, so the hold run is not constant and bakes.
            {
                layer: "smoke_tween_spans_negative",
                x: 60,
                y: 315,
                startRotation: 0,
                keys: [
                    { frame: 4, rotation: 40 },
                    { frame: 5, rotation: 130 },
                    { frame: 6, rotation: 140 },
                    { frame: 7, rotation: 140 },
                    { frame: 10, rotation: 160 },
                ],
                spans: [
                    { start: 0, end: 4, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 7, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
            },
        ],
        // Verified by verification-runs/lottie-render-2026-11-20T14-19-47-970Z-80971: the shared
        // keyframe reads motion/duration 5, a held frame belongs to the previous keyframe, and a
        // pre-span static keyframe reads none/duration 3.
        regions: [
            {
                layer: "smoke_tween_spans_adjacent",
                top: 0,
                bottom: 90,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                readback: { startType: "motion", duration: 5, middleStart: 5, endType: "none" },
            },
            {
                layer: "smoke_tween_spans_gap",
                top: 90,
                bottom: 180,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                readback: { startType: "motion", duration: 4, middleStart: 4, endType: "none" },
            },
            {
                layer: "smoke_tween_spans_partial",
                top: 180,
                bottom: 270,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                readback: { startType: "none", middleStart: 3 },
            },
            {
                layer: "smoke_tween_spans_negative",
                top: 270,
                bottom: 360,
                type: "motion",
                reason: "classic",
                // The baked detail names the group fallback cause; the held gap's frame must be asserted.
                detail: "group=hold:gap@7",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                diagnosticFrames: [0, 1, 2, 3, 7, 8, 9],
                readback: { startType: "motion", duration: 4, middleStart: 5, endType: "none" },
            },
        ],
        // The negative layer must add no group: three groups prove both spans of each positive layer merged.
        groupRotations: [{ rotations: [0, 60, 120] }, { rotations: [0, 40, 100, 130] }, { rotations: [0, 0, 100] }],
        includeShapeMotion: false,
    },
    // Group fallbacks the VM suite pins, re-authored on real Animate so a live run can verify the same
    // diagnostics, content and render. Each layer exercises one fallback except the drift layer, which
    // now keeps its group because the cover's late start reserves its sibling slot.
    "group-fallbacks": {
        stageHeight: 500,
        specs: [
            // A full-range rotating span on the bottom layer: one slot and one group, even though a
            // layer above only appears at frame 2.
            {
                layer: "smoke_tween_drift",
                x: 60,
                y: 45,
                startRotation: 0,
                keys: [{ frame: 10, rotation: 60 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // Starts at frame 2 above the grouped layer. Its blank frames 0-1 reserve its sibling
            // slot, so the grouped layer keeps one shape slot across the range.
            { layer: "smoke_drift_cover", x: 60, y: 475, startFrame: 2, static: true, noReadback: true },
            // A two-layer symbol (two separate contours) has no single group slot, so extraction
            // reports slot-geometry. The pair rotates 15 degrees, which keeps its ink inside the band.
            {
                layer: "smoke_tween_geometry",
                item: "tween_box_pair",
                x: 60,
                y: 135,
                startRotation: 0,
                keys: [{ frame: 10, rotation: 15 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // A symbol swap at the shared frame, so the spans use different library items.
            {
                layer: "smoke_tween_item",
                x: 60,
                y: 225,
                startRotation: 0,
                keys: [
                    { frame: 5, rotation: 30, libraryItem: "tween_box_alt" },
                    { frame: 10, rotation: 60 },
                ],
                spans: [
                    { start: 0, end: 5, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 5, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
            },
            // One group candidate plus one rotation-mode span, so the layer cannot group.
            {
                layer: "smoke_tween_span_count",
                x: 60,
                y: 315,
                startRotation: 0,
                keys: [
                    { frame: 4, rotation: 40 },
                    { frame: 5, rotation: 40 },
                    { frame: 10, rotation: 70 },
                ],
                spans: [
                    { start: 0, end: 4, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 5, end: 10, ease: 0, rotateMode: "none" },
                ],
            },
            // A static Outer graphic (one frame) contains only the one-frame Inner rectangle. The
            // stage-level span would qualify for a group, but a local-only group read cannot descend
            // into the child symbol, so extraction must bake the span with slot-geometry.
            {
                layer: "smoke_tween_nested_static",
                container: "tween_outer",
                x: 60,
                y: 405,
                startRotation: 0,
                keys: [{ frame: 10, rotation: 45 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
        ],
        regions: [
            {
                layer: "smoke_tween_drift",
                top: 0,
                bottom: 90,
                type: "motion",
                // The covered slot keeps one index, so this rotating span stays grouped.
                reason: "group",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
            },
            {
                layer: "smoke_tween_geometry",
                top: 90,
                bottom: 180,
                type: "motion",
                // A two-layer symbol is one instance row whose precomp layer rotates.
                reason: "group",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
            },
            {
                layer: "smoke_tween_item",
                top: 180,
                bottom: 270,
                type: "motion",
                reason: "classic",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                readback: { startType: "motion", duration: 5, middleStart: 5 },
                // The shared keyframe belongs to the second span, so the first span ends on the
                // swapped item and bakes with group=item; the second is the only candidate then.
                expectedDiagnostics: [
                    ...expectedBaked([0, 1, 2, 3, 4], "classic", "group=item"),
                    ...expectedBaked([5, 6, 7, 8, 9], "classic", "group=span-count:1/2"),
                ],
            },
            {
                layer: "smoke_tween_span_count",
                top: 270,
                bottom: 360,
                type: "motion",
                reason: "classic",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                readback: { startType: "motion", duration: 4, middleStart: 5 },
                expectedDiagnostics: [
                    ...expectedBaked([0, 1, 2, 3], "classic", "group=span-count:1/2"),
                    ...expectedBaked([5, 6, 7, 8, 9], "rotation-mode"),
                ],
            },
            {
                layer: "smoke_tween_nested_static",
                top: 360,
                bottom: 450,
                type: "motion",
                // A nested Graphic on a rotating span is one instance row with a layer transform.
                reason: "group",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
            },
        ],
        // Every rotating fixture here exports a precomp layer transform, not a vector group.
        groupRotations: [
            { start: 0, end: 60 },
            { start: 0, end: 15 },
            { start: 0, end: 45 },
        ],
        includeShapeMotion: false,
    },
    // Color effects on lead/gap/tail held frames: each layer must bake with the hold detail and still
    // report the color-effect omission on the affected exposure.
    "group-holds": {
        stageHeight: 990,
        specs: [
            {
                layer: "smoke_hold_lead",
                x: 60,
                y: 45,
                startRotation: 0,
                keys: [
                    { frame: 3, rotation: 0 },
                    { frame: 8, rotation: 60 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
                colorFrames: [0],
            },
            {
                layer: "smoke_hold_gap",
                x: 60,
                y: 135,
                startRotation: 0,
                keys: [
                    { frame: 3, rotation: 40 },
                    { frame: 5, rotation: 40 },
                    { frame: 7, rotation: 100 },
                    { frame: 10, rotation: 130 },
                ],
                spans: [
                    { start: 0, end: 3, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 7, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
                colorFrames: [5],
            },
            {
                layer: "smoke_hold_tail",
                x: 60,
                y: 225,
                startRotation: 0,
                keys: [
                    { frame: 3, rotation: 0 },
                    { frame: 8, rotation: 60 },
                    { frame: 9, rotation: 60 },
                    { frame: 10, rotation: 60 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
                colorFrames: [10],
            },
            // Off-pose holds without a color effect: each run is constant, 40 px / 15 deg / 1.3x
            // away from its neighbouring span, and must take the group path with a hold key.
            {
                layer: "smoke_hold_off_lead",
                x: 60,
                y: 315,
                keys: [
                    { frame: 0, x: 20, rotation: 0, scale: 1.3 },
                    { frame: 3, x: 60, rotation: 15 },
                    { frame: 8, x: 380, rotation: 75 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
            {
                layer: "smoke_hold_off_gap",
                x: 60,
                y: 405,
                keys: [
                    { frame: 3, x: 300, rotation: 60 },
                    { frame: 4, x: 340, rotation: 75, scale: 1.3 },
                    { frame: 7, x: 200, rotation: 100 },
                    { frame: 10, x: 380, rotation: 130 },
                ],
                spans: [
                    { start: 0, end: 3, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 7, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
            },
            {
                layer: "smoke_hold_off_tail",
                x: 60,
                y: 495,
                keys: [
                    { frame: 0, x: 60, rotation: 0 },
                    { frame: 3, x: 60, rotation: 15 },
                    { frame: 8, x: 380, rotation: 75 },
                    { frame: 9, x: 420, rotation: 90, scale: 1.3 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // A one-frame gap: the degenerate hold row covers a single frame.
            {
                layer: "smoke_hold_one_gap",
                x: 60,
                y: 585,
                keys: [
                    { frame: 3, x: 300, rotation: 60 },
                    { frame: 4, x: 340, rotation: 75, scale: 1.3 },
                    { frame: 5, x: 200, rotation: 100 },
                    { frame: 10, x: 380, rotation: 130 },
                ],
                spans: [
                    { start: 0, end: 3, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 5, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
            },
            // The lead equals the span start pose: no hold row, and the layer still groups.
            {
                layer: "smoke_hold_equal",
                x: 60,
                y: 675,
                keys: [
                    { frame: 0, x: 60, rotation: 15 },
                    { frame: 3, x: 60, rotation: 15 },
                    { frame: 8, x: 380, rotation: 75 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // A lead within the group tolerance of the span pose: it stays implicit (no hold key)
            // and the exported pose must still match the published 0.4 px / 0.4 % / 0.4 deg offset.
            {
                layer: "smoke_hold_within",
                x: 60,
                y: 765,
                keys: [
                    { frame: 0, x: 60.4, rotation: 15.4, scale: 1.004 },
                    { frame: 3, x: 60, rotation: 15 },
                    { frame: 8, x: 380, rotation: 75 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // Off-pose lead on a three-frame Graphic: one instance row per tween keyframe shares its
            // `tm` with the hold pseudo-span.
            {
                layer: "smoke_hold_g_multiframe",
                item: "tween_hold_g3",
                x: 60,
                y: 855,
                keys: [
                    { frame: 0, x: 20, rotation: 0, scale: 1.3 },
                    { frame: 3, x: 60, rotation: 15 },
                    { frame: 8, x: 380, rotation: 75 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // Off-pose gap on a three-frame MovieClip: one instance row carries its `tm` through the
            // hold pseudo-span.
            {
                layer: "smoke_hold_mc_multiframe",
                item: "tween_hold_mc3",
                x: 60,
                y: 945,
                keys: [
                    { frame: 3, x: 300, rotation: 60 },
                    { frame: 4, x: 340, rotation: 75, scale: 1.3 },
                    { frame: 7, x: 200, rotation: 100 },
                    { frame: 10, x: 380, rotation: 130 },
                ],
                spans: [
                    { start: 0, end: 3, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 7, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
            },
        ],
        regions: [
            {
                layer: "smoke_hold_lead",
                top: 0,
                bottom: 90,
                type: "motion",
                reason: "classic",
                checkRotation: true,
                minRotationChecks: 8,
                omittedFrames: [0, 1, 2],
                readback: { startType: "none", middleStart: 3 },
                expectedDiagnostics: [
                    ...expectedColorEffect([0, 1, 2]),
                    ...expectedBaked([3, 4, 5, 6, 7], "classic", "group=hold:lead@1"),
                ],
            },
            {
                layer: "smoke_hold_gap",
                top: 90,
                bottom: 180,
                type: "motion",
                reason: "classic",
                checkRotation: true,
                minRotationChecks: 9,
                omittedFrames: [5, 6],
                readback: { startType: "motion", duration: 3, middleStart: 5 },
                expectedDiagnostics: [
                    ...expectedBaked([0, 1, 2, 7, 8, 9], "classic", "group=hold:gap@6"),
                    ...expectedColorEffect([5, 6]),
                ],
            },
            {
                layer: "smoke_hold_tail",
                top: 180,
                bottom: 270,
                type: "motion",
                reason: "classic",
                checkRotation: true,
                minRotationChecks: 10,
                omittedFrames: [10],
                readback: { startType: "none", middleStart: 3 },
                expectedDiagnostics: [
                    ...expectedBaked([3, 4, 5, 6, 7], "classic", "group=hold:tail@11"),
                    ...expectedColorEffect([10]),
                ],
            },
            {
                layer: "smoke_hold_off_lead",
                top: 270,
                bottom: 360,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "none", middleStart: 3 },
            },
            {
                layer: "smoke_hold_off_gap",
                top: 360,
                bottom: 450,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "motion", duration: 3, middleStart: 4 },
            },
            {
                layer: "smoke_hold_off_tail",
                top: 450,
                bottom: 540,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "none", middleStart: 3 },
            },
            {
                layer: "smoke_hold_one_gap",
                top: 540,
                bottom: 630,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "motion", duration: 3, middleStart: 5 },
            },
            {
                layer: "smoke_hold_equal",
                top: 630,
                bottom: 720,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "none", middleStart: 3 },
            },
            {
                layer: "smoke_hold_within",
                top: 720,
                bottom: 810,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "none", middleStart: 3 },
            },
            {
                layer: "smoke_hold_g_multiframe",
                top: 810,
                bottom: 900,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "none", middleStart: 3 },
            },
            {
                layer: "smoke_hold_mc_multiframe",
                top: 900,
                bottom: 990,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "motion", duration: 3, middleStart: 4 },
            },
        ],
        // One transform per grouped off-pose layer; explicit hold keys add their own rotation key.
        groupRotations: [
            { layer: "smoke_hold_off_lead", rotations: [0, 15, 75] },
            { layer: "smoke_hold_off_gap", rotations: [0, 60, 75, 100, 130] },
            { layer: "smoke_hold_off_tail", rotations: [0, 15, 75, 90] },
            { layer: "smoke_hold_one_gap", rotations: [0, 60, 75, 100, 130] },
            { layer: "smoke_hold_equal", rotations: [15, 15, 75] },
            { layer: "smoke_hold_within", rotations: [15, 15, 75] },
            // A multi-frame Graphic exports one row per authoring keyframe, and each row repeats
            // the shared G transform; the MovieClip keeps one continuous row.
            { layer: "smoke_hold_g_multiframe", rotations: [0, 15, 75] },
            { layer: "smoke_hold_g_multiframe", rotations: [0, 15, 75] },
            { layer: "smoke_hold_g_multiframe", rotations: [0, 15, 75] },
            { layer: "smoke_hold_g_multiframe", rotations: [0, 15, 75] },
            { layer: "smoke_hold_mc_multiframe", rotations: [0, 60, 75, 100, 130] },
        ],
        includeShapeMotion: false,
    },
    // One constant off-pose hold (groups) against the same span whose lead moves by 2 px (bakes):
    // the live run records both layers' JSON bytes as the measured size gate.
    "hold-size": {
        stageHeight: 200,
        specs: [
            {
                layer: "smoke_size_group",
                x: 60,
                y: 45,
                keys: [
                    { frame: 0, x: 20, rotation: 0, scale: 1.3 },
                    { frame: 3, x: 60, rotation: 15 },
                    { frame: 8, x: 380, rotation: 75, scale: 1.5 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
            {
                layer: "smoke_size_baked",
                x: 60,
                y: 135,
                keys: [
                    { frame: 0, x: 20, rotation: 0, scale: 1.3 },
                    { frame: 2, x: 22, rotation: 0, scale: 1.3 },
                    { frame: 3, x: 60, rotation: 15 },
                    { frame: 8, x: 380, rotation: 75, scale: 1.5 },
                ],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
        ],
        regions: [
            {
                layer: "smoke_size_group",
                top: 0,
                bottom: 90,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 6,
                readback: { startType: "none", middleStart: 3 },
            },
            {
                layer: "smoke_size_baked",
                top: 90,
                bottom: 180,
                type: "motion",
                reason: "classic",
                detail: "group=hold:lead@3",
                checkRotation: true,
                minRotationChecks: 6,
                diagnosticFrames: [3, 4, 5, 6, 7],
                readback: { startType: "none", middleStart: 3 },
            },
        ],
        groupRotations: [{ layer: "smoke_size_group", rotations: [0, 15, 75] }],
        // Exported names: the grouped side is the tween_box instance row, the baked side a shape layer.
        sizeLayers: [{ group: "tween_box", baked: "Rectangle" }],
        includeShapeMotion: false,
    },
    // Nested-wire cases the JSFL now emits as instance rows: a static nested Graphic, and a
    // multi-frame Graphic with an inner Classic tween played with a firstFrame offset. That inner
    // tween is non-rotating and its target (tween_box) is shared here, so it animates an instance
    // row inside the asset with a constant-rotation span instead of a compact path.
    "nested-wire": {
        stageHeight: 300,
        specs: [
            {
                layer: "smoke_nested_static",
                container: "tween_static_outer",
                x: 60,
                y: 40,
                static: true,
            },
            {
                layer: "smoke_inner_loop",
                inner: { name: "tween_inner_loop", x: 0, y: 0, endX: 240, endY: 0, frames: TWEEN_FRAME_COUNT + 5 },
                firstFrame: 3,
                loop: "loop",
                x: 200,
                y: 170,
            },
        ],
        regions: [
            {
                layer: "smoke_nested_static",
                top: 0,
                bottom: 120,
                type: "motion",
                reason: "group",
                checkRotation: false,
                // Static instance: no stage tween, content held for the whole exported range.
                readback: { startType: "none", middleType: "none", middleStart: 0, endType: "none" },
            },
            {
                layer: "smoke_inner_loop",
                top: 120,
                bottom: 290,
                type: "motion",
                reason: "group",
                checkRotation: false,
                readback: { startType: "none", middleType: "none", middleStart: 0, endType: "none" },
            },
        ],
        groupRotations: [],
        includeShapeMotion: false,
    },
    // Non-rotating Classic spans: a held lead before an instance row (nested one-frame target), and
    // a multi-frame Graphic tween. Ticket 01's probe showed the tween does not change the Graphic's
    // playback and each tween keyframe restarts it at that keyframe's own firstFrame, so the layer
    // exports one clipped instance row per keyframe (the baked form was verified in run
    // verification-runs/lottie-render-2026-11-21T09-20-37-656Z-33170).
    nonrotating: {
        stageHeight: 300,
        specs: [
            {
                layer: "smoke_nonrotating_lead",
                container: "tween_lead_outer",
                x: 60,
                y: 45,
                keys: [{ frame: 3 }, { frame: 8, x: 380 }],
                spans: [{ start: 3, end: 8, ease: 0, rotateMode: "auto", times: 0 }],
            },
            {
                layer: "smoke_nonrotating_multiframe",
                inner: { name: "tween_loop3", x: 0, y: 0, endX: 200, endY: 0, frames: 3 },
                // A short, centred range keeps every authored frame on-canvas: in the 2026-11-21
                // 09:09 run the Graphic's own playhead offset ranged from -130 to +178 px around
                // the tween pose, so the original 60 -> 380 range put frame 0 wholly off the left
                // edge (no ink in Animate's reference or in the export).
                x: 150,
                y: 165,
                keys: [{ frame: 10, x: 330 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
        ],
        regions: [
            {
                layer: "smoke_nonrotating_lead",
                top: 0,
                bottom: 120,
                type: "motion",
                // The nested one-frame target takes the instance row; the held frames 0-2 must
                // render Animate's start pose and report no bake diagnostic.
                reason: "group",
                readback: { startType: "none", middleType: "motion", middleStart: 3, endType: "none" },
            },
            {
                layer: "smoke_nonrotating_multiframe",
                top: 120,
                bottom: 280,
                type: "motion",
                // Two instance runs (keyframes 0 and 10) share one precomp; no hold-key bake.
                reason: "group",
            },
        ],
        // The lead target is the document's only one-frame instance row; the multiframe target's two
        // runs are the instance-row path for a multi-frame Graphic.
        sharedPrecomp: { asset: "comp_tween_lead_outer", instances: 1 },
        instanceRuns: [{ asset: "comp_tween_loop3", runs: 2 }],
        groupRotations: [],
        includeShapeMotion: false,
    },
    // Playback modes ticket 01 proved reproducible by the instance row's tm, each as its own stage
    // band (a span starting at the range start, a mid-span keyframe, the range end), plus a rotating
    // multi-frame target that must stay baked. Each band's inner 3-frame Graphic moves its box, so a
    // wrong playhead changes the compared ink on that frame.
    "multiframe-modes": {
        stageHeight: 560,
        specs: [
            {
                layer: "smoke_multiframe_once",
                inner: { name: "tween_once3", x: 0, y: 0, endX: 120, endY: 0, frames: 3 },
                loop: "play once",
                x: 140,
                y: 20,
                keys: [{ frame: 10, x: 300 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // A wide raw overlay in front of the `once` band and one behind the `twospan` band: the
            // per-keyframe rows must keep the authoring stack on every keyframe and between.
            {
                layer: "smoke_order_front",
                overlayOnly: true,
                overlayOf: "smoke_multiframe_once",
                overlayInFront: true,
                overlayColor: "#404040",
                overlayRect: [10, 10, 410, 60],
            },
            {
                layer: "smoke_multiframe_single",
                inner: { name: "tween_single3", x: 0, y: 0, endX: 120, endY: 0, frames: 3 },
                loop: "single frame",
                x: 140,
                y: 130,
                keys: [{ frame: 10, x: 300 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
            {
                layer: "smoke_multiframe_first",
                inner: { name: "tween_first3", x: 0, y: 0, endX: 120, endY: 0, frames: 3 },
                firstFrame: 2,
                x: 140,
                y: 240,
                keys: [{ frame: 10, x: 300 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // Behind the two-span band: its rows must draw in front of the overlay on every frame.
            {
                layer: "smoke_order_back",
                overlayOnly: true,
                overlayOf: "smoke_multiframe_twospan",
                overlayInFront: false,
                overlayColor: "#404040",
                overlayRect: [10, 340, 410, 390],
            },
            {
                layer: "smoke_multiframe_twospan",
                inner: { name: "tween_twospan3", x: 0, y: 0, endX: 120, endY: 0, frames: 3 },
                x: 140,
                y: 350,
                keys: [
                    { frame: 5, x: 220 },
                    { frame: 10, x: 300 },
                ],
                spans: [
                    { start: 0, end: 5, ease: 0, rotateMode: "auto", times: 0 },
                    { start: 5, end: 10, ease: 0, rotateMode: "auto", times: 0 },
                ],
            },
            {
                layer: "smoke_multiframe_rotating",
                inner: { name: "tween_rotating3", x: 0, y: 0, endX: 120, endY: 0, frames: 3 },
                x: 140,
                y: 470,
                keys: [{ frame: 10, x: 300, rotation: 20 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
        ],
        regions: [
            { layer: "smoke_multiframe_once", top: 0, bottom: 110, type: "motion", reason: "group" },
            { layer: "smoke_multiframe_single", top: 110, bottom: 220, type: "motion", reason: "group" },
            { layer: "smoke_multiframe_first", top: 220, bottom: 330, type: "motion", reason: "group" },
            {
                layer: "smoke_multiframe_twospan",
                top: 330,
                bottom: 440,
                type: "motion",
                reason: "group",
                // The mid keyframe is the second span's start, so the readback samples frame 5.
                readback: { startType: "motion", duration: 5, middleType: "motion", middleStart: 5, endType: "none" },
            },
            {
                layer: "smoke_multiframe_rotating",
                top: 440,
                bottom: 550,
                type: "motion",
                // An auto/zero-turn rotating multi-frame target now takes the instance-row path with
                // the same G rotation; the Graphic still restarts its playhead at each keyframe.
                reason: "group",
            },
        ],
        instanceRuns: [
            { asset: "comp_tween_once3", runs: 2 },
            { asset: "comp_tween_single3", runs: 2 },
            { asset: "comp_tween_first3", runs: 2 },
            { asset: "comp_tween_twospan3", runs: 3 },
            { asset: "comp_tween_rotating3", runs: 2 },
        ],
        // Each run of the rotating Graphic carries the same G keys, so two layers report it.
        groupRotations: [
            { start: 0, end: 20 },
            { start: 0, end: 20 },
        ],
        includeShapeMotion: false,
    },
    // Five instances of one symbol (two rotating): one shared precomp asset is referenced by all five.
    "multi-instance": {
        stageHeight: 700,
        specs: [
            {
                layer: "smoke_multi_0",
                item: "tween_box",
                x: 60,
                y: 30,
                startRotation: 0,
                keys: [{ frame: 10, rotation: 15 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
            { layer: "smoke_multi_1", item: "tween_box", x: 60, y: 150, static: true },
            {
                layer: "smoke_multi_2",
                item: "tween_box",
                x: 60,
                y: 270,
                startRotation: 0,
                keys: [{ frame: 10, rotation: 30 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
            { layer: "smoke_multi_3", item: "tween_box", x: 60, y: 390, static: true },
            { layer: "smoke_multi_4", item: "tween_box", x: 60, y: 510, static: true },
        ],
        regions: [
            {
                layer: "smoke_multi_0",
                top: 0,
                bottom: 110,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 10,
            },
            {
                layer: "smoke_multi_1",
                top: 110,
                bottom: 230,
                type: "motion",
                reason: "group",
                checkRotation: false,
                readback: { startType: "none", middleType: "none", middleStart: 0, endType: "none" },
            },
            {
                layer: "smoke_multi_2",
                top: 230,
                bottom: 350,
                type: "motion",
                reason: "group",
                checkRotation: true,
                minRotationChecks: 10,
            },
            {
                layer: "smoke_multi_3",
                top: 350,
                bottom: 470,
                type: "motion",
                reason: "group",
                checkRotation: false,
                readback: { startType: "none", middleType: "none", middleStart: 0, endType: "none" },
            },
            {
                layer: "smoke_multi_4",
                top: 470,
                bottom: 590,
                type: "motion",
                reason: "group",
                checkRotation: false,
                readback: { startType: "none", middleType: "none", middleStart: 0, endType: "none" },
            },
        ],
        groupRotations: [
            { start: 0, end: 15 },
            { start: 0, end: 30 },
        ],
        sharedPrecomp: { asset: "comp_tween_box", instances: 5 },
        includeShapeMotion: false,
    },
    // Partial-exposure edges, each in its own band: a symbol whose first local frame is empty, an
    // exposure touching the range start whose raised op must hide the frames after it, an exposure
    // touching the range end, a one-frame exposure, and one symbol exposed on two layers at once.
    // Every layer is visible on frame 5, the frame its readback row samples.
    "partial-exposure": {
        stageHeight: 480,
        specs: [
            // Local frame 0 is empty and frames 1-10 hold the box: the exported range's first frame
            // renders nothing and the rest show the box.
            { layer: "smoke_partial_empty_first", item: "tween_empty_first", x: 60, y: 30, static: true },
            // A 7-frame symbol played as a single frame: the remap reaches local frame 6 while the
            // exposure ends at 5, so op rises past the exposure and opacity holds until frame 6.
            {
                layer: "smoke_partial_start_op",
                item: "tween_box_long7",
                x: 60,
                y: 110,
                static: true,
                endFrame: 5,
                firstFrame: 6,
                loop: "single frame",
            },
            // Exposed from frame 5 through the last exported frame.
            { layer: "smoke_partial_end", item: "tween_box_alt", x: 60, y: 190, static: true, startFrame: 5 },
            // Exposed on frame 5 only.
            {
                layer: "smoke_partial_one",
                item: "tween_box_alt",
                x: 60,
                y: 270,
                static: true,
                startFrame: 5,
                endFrame: 5,
            },
            // One two-layer symbol exposed on two stage layers at the same time: one shared definition.
            { layer: "smoke_partial_both_a", item: "tween_box_pair", x: 60, y: 350, static: true },
            { layer: "smoke_partial_both_b", item: "tween_box_pair", x: 60, y: 430, static: true },
        ],
        regions: [
            {
                layer: "smoke_partial_empty_first",
                top: 0,
                bottom: 80,
                type: "motion",
                reason: "group",
                readback: { startType: "none" },
                absentFrames: [0],
            },
            {
                layer: "smoke_partial_start_op",
                top: 80,
                bottom: 160,
                type: "motion",
                reason: "group",
                readback: { startType: "none" },
                absentFrames: [6, 7, 8, 9, 10],
            },
            {
                layer: "smoke_partial_end",
                top: 160,
                bottom: 240,
                type: "motion",
                reason: "group",
                readback: { startType: "none" },
                absentFrames: [0, 1, 2, 3, 4],
            },
            {
                layer: "smoke_partial_one",
                top: 240,
                bottom: 320,
                type: "motion",
                reason: "group",
                readback: { startType: "none" },
                absentFrames: [0, 1, 2, 3, 4, 6, 7, 8, 9, 10],
            },
            {
                layer: "smoke_partial_both_a",
                top: 320,
                bottom: 400,
                type: "motion",
                reason: "group",
                readback: { startType: "none" },
            },
            {
                layer: "smoke_partial_both_b",
                top: 400,
                bottom: 480,
                type: "motion",
                reason: "group",
                readback: { startType: "none" },
            },
        ],
        // Both simultaneous layers reference the pair's single definition.
        sharedPrecomp: { asset: "comp_tween_box_pair", instances: 2 },
        groupRotations: [],
        includeShapeMotion: false,
    },
    // Motion mirror guard: a constant -1 flip, a 1 -> -1 crossing whose samples avoid the exact zero
    // (the span starts at frame 1, so the zero sits between frames 5 and 6), and a MovieClip hoisted
    // below a Graphic whose own placement carries a Motion span. The clip's three frames are identical
    // so Animate's authoring preview, which holds a nested clip's inner frame, is a valid reference.
    "motion-edges": {
        stageHeight: 260,
        specs: [],
        regions: [
            { layer: "smoke_motion_flip", top: 0, bottom: 70, type: "motion object", reason: "motion" },
            {
                layer: "smoke_motion_cross",
                top: 80,
                bottom: 150,
                type: "motion object",
                reason: "motion",
                // The lead frame 0 is a plain held keyframe; the span covers 1..10.
                diagnosticFrames: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
                // Frame 5 is the near-zero sliver (scale 0.111): only presence and area are measurable.
                sliverFrames: [5],
                readback: {
                    startType: "motion object",
                    duration: 9,
                    middleType: "motion object",
                    middleStart: 1,
                    endType: "motion object",
                },
            },
            {
                layer: "smoke_motion_hoist",
                top: 160,
                bottom: 240,
                type: "motion object",
                reason: "motion",
                // The Motion span lives in the Graphic definition, so diagnostics carry its layer name.
                diagnosticLayer: "HoistInner",
                readback: {
                    startType: "motion object",
                    duration: 10,
                    middleType: "motion object",
                    middleStart: 0,
                    endType: "motion object",
                },
            },
        ],
        motionEdges: true,
        groupRotations: [],
    },
};

/**
 * Returns a spec's authored keyframes with a closing keyframe at the last exported frame.
 * Every fixture layer must expose all exported frames; a shorter layer leaves `frames[last]`
 * undefined (seen live 2026-11-20) and would not hold its pose through the range. The inserted
 * keyframe copies the previous pose, the same copy the legacy single-span path reads back.
 * @param spec Layer spec, with optional `keys` and `spans`.
 * @returns Keys in frame order, ending at the last exported frame for a span spec.
 */
export function tweenKeysForExport(spec) {
    const keys = spec.keys ?? [];
    if (!spec.spans || keys.at(-1)?.frame === TWEEN_FRAME_COUNT - 1) {
        return keys;
    }
    return [...keys, { frame: TWEEN_FRAME_COUNT - 1 }];
}

/**
 * Builds the Motion mirror/hoist fixture document JSFL: a constant -1 flip, a 1 -> -1 crossing that
 * samples no exact zero, and a MovieClip hoisted below a Graphic whose placement carries a Motion span.
 * @param pathURI Exact disposable document URI.
 * @param stage Stage dimensions and frame rate.
 * @returns JSFL source that creates the fixture and returns its readback rows.
 */
function buildMotionEdgesFixtureCode(pathURI, stage) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active Motion edge smoke document");
        /**
         * Tells whether the library already holds an item.
         * @param name Library item name.
         * @returns True when the item exists.
         */
        function hasLibraryItem(name) {
            var items = doc.library.items || [];
            for (var scanIndex = 0; scanIndex < items.length; scanIndex++) {
                if (items[scanIndex] && String(items[scanIndex].name) === String(name)) return true;
            }
            return false;
        }
        doc.backgroundColor = "#FFFFFF"; doc.width = ${stage.width}; doc.height = ${stage.height}; doc.frameRate = ${stage.frameRate};
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, rows = [];
        fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke";
        try {
            doc.setCustomFill(fill); doc.setCustomStroke(stroke);
            /**
             * Creates a Library item when it is missing.
             * @param type Item type.
             * @param name Item name.
             * @returns Nothing.
             */
            function newItem(type, name) {
                if (!hasLibraryItem(name) && !doc.library.addNewItem(type, name)) throw new Error("Could not create " + name);
            }
            /**
             * Draws one filled, unstroked rectangle on the active timeline.
             * @param left Left edge.
             * @param top Top edge.
             * @param right Right edge.
             * @param bottom Bottom edge.
             * @returns Nothing.
             */
            function drawRect(left, top, right, bottom) {
                doc.addNewRectangle({left: left, top: top, right: right, bottom: bottom}, 0, false, true);
            }
            /**
             * Replaces one Motion property's keyframes with a linear two-key segment.
             * @param source Motion object XML.
             * @param id Property id.
             * @param startAnchor Start anchor.
             * @param endAnchor End anchor.
             * @param spanStart First span frame.
             * @param spanEnd Last span frame.
             * @returns Updated XML.
             */
            function putChannel(source, id, startAnchor, endAnchor, spanStart, spanEnd) {
                var expression = new RegExp('(<Property[^>]*id="' + id + '"[^>]*>)([\\\\s\\\\S]*?)(</Property>)');
                var match = expression.exec(source);
                if (!match) throw new Error("Motion property missing: " + id);
                var timeScale = Number((source.match(/TimeScale="([0-9]+)"/) || [])[1] || 24000);
                var dt = (spanEnd - spanStart) * (timeScale / (doc.frameRate || 24)), delta = endAnchor - startAnchor;
                var kf0 = '<Keyframe anchor="0,' + startAnchor + '" next="' + dt * 0.25 + "," + (startAnchor + delta * 0.25) + '" previous="0,' + startAnchor + '" roving="0" timevalue="0"/>';
                var kf1 = '<Keyframe anchor="0,' + endAnchor + '" next="0,' + endAnchor + '" previous="' + -dt * 0.25 + "," + (startAnchor + delta * 0.75) + '" roving="0" timevalue="' + dt + '"/>';
                return source.slice(0, match.index) + match[1] + kf0 + kf1 + match[3] + source.slice(match.index + match[0].length);
            }
            /**
             * Writes channels into one Motion span; the span frame must be selected to read its XML.
             * @param targetTimeline Timeline holding the span.
             * @param layerIndex Zero-based layer.
             * @param channels Map of Motion property id to [startAnchor, endAnchor].
             * @param spanStart First span frame.
             * @param spanEnd Last span frame.
             * @returns Nothing.
             */
            function authorMotion(targetTimeline, layerIndex, channels, spanStart, spanEnd) {
                targetTimeline.currentLayer = layerIndex;
                targetTimeline.currentFrame = spanStart;
                targetTimeline.setSelectedFrames(spanStart, spanStart + 1);
                var spanFrame = targetTimeline.layers[layerIndex].frames[spanStart];
                if (!spanFrame || spanFrame.tweenType !== "motion object") throw new Error("Layer " + layerIndex + " has no Motion span at frame " + spanStart);
                var xml = String(spanFrame.getMotionObjectXML());
                for (var id in channels) xml = putChannel(xml, id, channels[id][0], channels[id][1], spanStart, spanEnd);
                targetTimeline.setSelectedFrames(spanStart, spanStart + 1);
                spanFrame.setMotionObjectXML(xml);
            }

            // The pair is wide so the crossing's thinnest frames keep enough ink for the scale check.
            newItem("graphic", "motion_bar"); doc.library.editItem("motion_bar"); drawRect(0, 0, 80, 16); doc.exitEditMode();
            newItem("graphic", "motion_block"); doc.library.editItem("motion_block"); drawRect(0, 0, 40, 40); doc.exitEditMode();
            newItem("graphic", "motion_pair");
            doc.library.editItem("motion_pair");
            var pairTimeline = doc.getTimeline();
            doc.library.addItemToDocument({x: 40, y: 8}, "motion_bar");
            pairTimeline.addNewLayer("Block", "normal", true);
            pairTimeline.currentLayer = 1;
            pairTimeline.currentFrame = 0;
            doc.library.addItemToDocument({x: 100, y: 20}, "motion_block");
            doc.exitEditMode();

            // Three identical inner frames: Animate's authoring preview holds a nested clip's inner frame.
            newItem("movie clip", "motion_clip");
            doc.library.editItem("motion_clip");
            var clipTimeline = doc.getTimeline();
            drawRect(0, 0, 20, 20);
            clipTimeline.insertBlankKeyframe(1); clipTimeline.currentFrame = 1; drawRect(0, 0, 20, 20);
            clipTimeline.insertBlankKeyframe(2); clipTimeline.currentFrame = 2; drawRect(0, 0, 20, 20);
            clipTimeline.currentFrame = 0;
            doc.exitEditMode();

            // Host Graphic: the clip's placement carries the Motion span that the export hoists.
            newItem("graphic", "motion_host");
            doc.library.editItem("motion_host");
            var hostTimeline = doc.getTimeline();
            hostTimeline.currentLayer = 0;
            hostTimeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 25, y: 15}, "motion_clip")) throw new Error("Could not place the Motion clip");
            hostTimeline.layers[0].name = "HoistInner";
            var hostStart = hostTimeline.layers[0].frames[0].elements[0];
            hostTimeline.insertKeyframe(10);
            hostTimeline.createMotionObject(0, 11);
            hostTimeline.currentFrame = 10;
            hostTimeline.layers[0].frames[10].elements[0].x = Number(hostStart.x) + 150;
            authorMotion(hostTimeline, 0, {Motion_X: [0, 150]}, 0, 10);
            var hostSpan = hostTimeline.layers[0].frames[0], hostMiddle = hostTimeline.layers[0].frames[5];
            if (hostSpan.tweenType !== "motion object" || Number(hostSpan.duration) !== 10 ||
                hostMiddle.tweenType !== "motion object" || Number(hostMiddle.startFrame) !== 0 ||
                hostMiddle.elements[0].libraryItem.name !== "motion_clip") {
                throw new Error("Hoist Motion span readback differs");
            }
            var hoistRow = ["tween", "smoke_motion_hoist", hostSpan.tweenType, hostSpan.duration, hostMiddle.tweenType,
                hostMiddle.startFrame, "", "", hostTimeline.layers[0].frames[10].tweenType, hostSpan.motionTweenRotate,
                hostSpan.motionTweenRotateTimes, ""].join("\\t");
            doc.exitEditMode();
            timeline = doc.getTimeline();

            // Constant -1 flip: the whole span is mirrored and follows Motion_X.
            timeline.layers[0].name = "smoke_motion_flip";
            timeline.currentLayer = 0;
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 60, y: 40}, "motion_pair")) throw new Error("Could not place the flip target");
            var flipStart = timeline.layers[0].frames[0].elements[0];
            flipStart.scaleX = -1;
            timeline.insertKeyframe(10);
            timeline.createMotionObject(0, 11);
            timeline.currentFrame = 10;
            timeline.layers[0].frames[10].elements[0].scaleX = -1;
            timeline.layers[0].frames[10].elements[0].x = Number(flipStart.x) + 100;
            authorMotion(timeline, 0, {Motion_X: [0, 100], Scale_X: [-100, -100]}, 0, 10);
            var flipSpan = timeline.layers[0].frames[0], flipMiddle = timeline.layers[0].frames[5];
            if (flipSpan.tweenType !== "motion object" || Number(flipSpan.duration) !== 10) throw new Error("Flip Motion span readback differs");
            rows.push(["tween", "smoke_motion_flip", flipSpan.tweenType, flipSpan.duration, flipMiddle.tweenType,
                flipMiddle.startFrame, flipMiddle.elements[0].rotation, flipMiddle.elements[0].scaleX,
                timeline.layers[0].frames[10].tweenType, flipSpan.motionTweenRotate, flipSpan.motionTweenRotateTimes, ""].join("\\t"));

            // 1 -> -1 crossing over frames 1..10: the zero falls between the frame 5 and 6 samples.
            timeline.addNewLayer("smoke_motion_cross", "normal", true);
            var crossLayer = timeline.currentLayer;
            timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: 60, y: 110}, "motion_pair")) throw new Error("Could not place the crossing target");
            var crossStart = timeline.layers[crossLayer].frames[0].elements[0];
            timeline.insertKeyframe(1);
            timeline.insertKeyframe(10);
            timeline.createMotionObject(1, 11);
            timeline.currentFrame = 10;
            timeline.layers[crossLayer].frames[10].elements[0].scaleX = -1;
            timeline.layers[crossLayer].frames[10].elements[0].x = Number(crossStart.x) + 100;
            authorMotion(timeline, crossLayer, {Motion_X: [0, 100], Scale_X: [100, -100]}, 1, 10);
            var crossSpan = timeline.layers[crossLayer].frames[1], crossMiddle = timeline.layers[crossLayer].frames[5];
            if (crossSpan.tweenType !== "motion object" || Number(crossSpan.duration) !== 9 ||
                crossMiddle.tweenType !== "motion object" || Number(crossMiddle.startFrame) !== 1) {
                throw new Error("Crossing Motion span readback differs");
            }
            rows.push(["tween", "smoke_motion_cross", crossSpan.tweenType, crossSpan.duration, crossMiddle.tweenType,
                crossMiddle.startFrame, crossMiddle.elements[0].rotation, crossMiddle.elements[0].scaleX,
                timeline.layers[crossLayer].frames[10].tweenType, crossSpan.motionTweenRotate, crossSpan.motionTweenRotateTimes, ""].join("\\t"));

            // The Host Graphic is static on stage; its inner Motion span drives the hoisted clip row.
            timeline.addNewLayer("smoke_motion_hoist", "normal", true);
            timeline.currentFrame = 0;
            // The Host is placed by its animated bounds, so x 120 keeps the clip on-canvas at frame 0.
            if (!doc.library.addItemToDocument({x: 120, y: 200}, "motion_host")) throw new Error("Could not place the hoist target");
            timeline.insertFrames(10, false, 0);
            rows.push(hoistRow);

            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
        } catch (error) { operationError = String(error); }
        finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        fl.setActiveWindow(doc);
        return rows.join("\\n");
    })()`;
}

/**
 * Builds the tween fixture document JSFL: classic tween layers, plus the Shape and Motion spans
 * when the fixture asks for them.
 * @param pathURI Exact disposable document URI.
 * @param stage Fixture stage dimensions and frame rate.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns JSFL source that creates the fixture and returns the readback rows.
 */
export function buildTweenFixtureCode(pathURI, stage, fixture) {
    if (fixture.motionEdges) {
        return buildMotionEdgesFixtureCode(pathURI, stage);
    }
    const [baseLayer, ...extraLayers] = fixture.specs.map(({ layer }) => layer);
    const specs = fixture.specs.map((spec) => ({ ...spec, keys: tweenKeysForExport(spec) }));
    // Only the items a spec names are created, so a plain fixture still builds one symbol. `layers`
    // is one rectangle list per symbol layer; a second layer keeps its rectangle a separate contour,
    // while two rectangles on one layer merge into one multi-contour shape that extraction rejects.
    // `frames` extends the held content, and `blankFirstFrames` leaves that many empty local frames
    // before it.
    const itemLayers = {
        tween_box_alt: { layers: [[[0, 0, 40, 20]]] },
        tween_box_pair: { layers: [[[0, 0, 40, 20]], [[50, 0, 90, 20]]] },
        // The compact ease fixture's own symbol, so its target has exactly one placement.
        tween_box_plain: { layers: [[[0, 0, 40, 20]]] },
        // A one-frame inner box for the nested instance-alpha bands.
        tween_alpha_inner: { layers: [[[0, 0, 40, 20]]] },
        // Blank local frame 0 then the box through the last exported frame, so the authoring preview
        // never wraps the Graphic (it blanks a looped Graphic after its first pass).
        tween_empty_first: { layers: [[[0, 0, 40, 20]]], frames: 11, blankFirstFrames: 1 },
        // Long enough for a single-frame remap to reach past a short exposure.
        tween_box_long7: { layers: [[[0, 0, 40, 20]]], frames: 7 },
        // Multi-frame stage targets: the same box held on three local frames, one Graphic and one
        // MovieClip, so the hold pseudo-span shares an instance row with its `tm`.
        tween_hold_g3: { layers: [[[0, 0, 40, 20]]], frames: 3 },
        tween_hold_mc3: { layers: [[[0, 0, 40, 20]]], frames: 3, itemType: "movie clip" },
    };
    const itemNames = new Set();
    for (const spec of specs) {
        if (spec.item && spec.item !== "tween_box") {
            itemNames.add(spec.item);
        }
        for (const key of spec.keys ?? []) {
            if (key.libraryItem) {
                itemNames.add(key.libraryItem);
            }
        }
    }
    const extraItems = [...itemNames].map((name) => {
        const entry = itemLayers[name];
        if (!entry) {
            throw new Error(`unknown tween fixture item: ${name}`);
        }
        return { name, ...entry };
    });
    // Multi-frame Graphics with an inner Classic tween, played by the stage instance.
    const innerSpecs = specs.filter((spec) => spec.inner).map((spec) => spec.inner);
    // Emit authoring blocks only for fixtures that need them, so a plain document stays one symbol.
    const swapCode = specs.some((spec) => (spec.keys ?? []).some((key) => key.libraryItem))
        ? `                        if (keySpec.libraryItem) {
                            // Verified Animate swap API: select exactly one instance, then swap its item.
                            doc.selectNone();
                            doc.selection = [timeline.layers[index].frames[keySpec.frame].elements[0]];
                            doc.swapElement(keySpec.libraryItem);
                        }
`
        : "";
    const colorCode = specs.some((spec) => (spec.colorFrames ?? []).length > 0)
        ? `                // Held-frame color effects: author a keyframe at the frame, then give it an alpha effect.
                var colorFrames = spec.colorFrames || [];
                for (var colorIndex = 0; colorIndex < colorFrames.length; colorIndex++) {
                    var colorFrame = colorFrames[colorIndex];
                    timeline.currentFrame = colorFrame;
                    var colorFrameData = timeline.layers[index].frames[colorFrame];
                    // Only split a held exposure; an authored keyframe is already isolated.
                    if (colorFrameData.startFrame !== colorFrame) {
                        timeline.insertKeyframe(colorFrame);
                        colorFrameData = timeline.layers[index].frames[colorFrame];
                    }
                    var colorElement = colorFrameData.elements[0];
                    if (!colorElement) throw new Error("Color-effect frame " + colorFrame + " has no element");
                    // A red-channel advanced effect stays unsupported (an alpha-only advanced
                    // effect can normalize to colorMode "alpha", which the exporter now supports).
                    colorElement.colorMode = "advanced";
                    colorElement.colorRedPercent = 80;
                }
`
        : "";
    // Static nesting: the stage instance is a one-frame Outer graphic that contains one Inner rectangle.
    const containerCode = specs.some((spec) => spec.container)
        ? `                if (spec.container) {
                    if (!hasLibraryItem(spec.container) && !doc.library.addNewItem("graphic", spec.container)) throw new Error("Could not create " + spec.container);
                    doc.library.editItem(spec.container);
                    if (!doc.library.addItemToDocument({x: 0, y: 0}, specItem)) throw new Error("Could not place " + specItem + " in " + spec.container);
                    if (spec.containerAlpha !== undefined) {
                        var containerElement = doc.getTimeline().layers[0].frames[0].elements[0];
                        doc.selectNone();
                        containerElement.selected = true;
                        doc.setInstanceAlpha(spec.containerAlpha);
                        doc.selectNone();
                        if (containerElement.colorMode !== "alpha" ||
                            Math.abs(Number(containerElement.colorAlphaPercent) - spec.containerAlpha) > 0.001) {
                            throw new Error(spec.container + " inner alpha readback differs");
                        }
                    }
                    doc.exitEditMode();
                    timeline = doc.getTimeline();
                    specItem = spec.container;
                }
`
        : "";
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active tween smoke document");
        /**
         * Tells whether the library already holds an item. A retried fixture must not call
         * addNewItem for an existing name: Animate raises a modal "name already in use" dialog.
         * @param name Library item name.
         * @returns True when the item exists.
         */
        function hasLibraryItem(name) {
            var items = doc.library.items || [];
            for (var scanIndex = 0; scanIndex < items.length; scanIndex++) {
                if (items[scanIndex] && String(items[scanIndex].name) === String(name)) return true;
            }
            return false;
        }
        doc.backgroundColor = "#FFFFFF"; doc.width = ${stage.width}; doc.height = ${stage.height}; doc.frameRate = ${stage.frameRate};
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, rows = [];
        fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke";
        try {
            doc.setCustomFill(fill); doc.setCustomStroke(stroke);
            if (!hasLibraryItem("tween_box") && !doc.library.addNewItem("graphic", "tween_box")) throw new Error("Could not create tween_box");
            doc.library.editItem("tween_box");
            doc.addNewRectangle({left: 0, top: 0, right: 40, bottom: 20}, 0, false, true);
            // The toolbar stroke style does not read back as set; verify the drawn rectangle instead (solid black, no stroke).
            var box = doc.getTimeline().layers[0].frames[0].elements[0], rawBox = box.contours ? box : box.shape, boxFills = [];
            for (var boxContour = 0; boxContour < rawBox.contours.length; boxContour++) {
                var contour = rawBox.contours[boxContour], firstEdge = contour.getHalfEdge(), edge = firstEdge, guard = 0;
                if (contour.interior && contour.fill && contour.fill.style === "solid") boxFills.push(String(contour.fill.color));
                while (edge) {
                    var edgeStroke = edge.getEdge().stroke;
                    if (edgeStroke && edgeStroke.style !== "noStroke") throw new Error("Tween box still has a stroke: " + edgeStroke.style);
                    edge = edge.getNext();
                    if (!edge || String(edge.id) === String(firstEdge.id) || guard++ > 128) break;
                }
            }
            if (boxFills.join(",") !== "#000000") throw new Error("Tween box fill readback differs: " + boxFills.join(","));
            doc.exitEditMode();
            var innerSpecs = ${JSON.stringify(innerSpecs)};
            for (var innerIndex = 0; innerIndex < innerSpecs.length; innerIndex++) {
                var innerSpec = innerSpecs[innerIndex];
                if (!hasLibraryItem(innerSpec.name) && !doc.library.addNewItem("graphic", innerSpec.name)) throw new Error("Could not create " + innerSpec.name);
                doc.library.editItem(innerSpec.name);
                var innerTimeline = doc.getTimeline();
                innerTimeline.currentLayer = 0;
                innerTimeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x: innerSpec.x, y: innerSpec.y}, "tween_box")) throw new Error("Could not place inner tween target");
                innerTimeline.insertKeyframe(innerSpec.frames - 1);
                innerTimeline.currentFrame = innerSpec.frames - 1;
                var innerEnd = innerTimeline.layers[0].frames[innerSpec.frames - 1].elements[0];
                innerEnd.x = innerSpec.endX;
                innerEnd.y = innerSpec.endY;
                innerTimeline.currentLayer = 0;
                innerTimeline.createMotionTween(0, innerSpec.frames - 1);
                doc.exitEditMode();
            }
            timeline = doc.getTimeline();
            var extraItems = ${JSON.stringify(extraItems)};
            for (var extraItemIndex = 0; extraItemIndex < extraItems.length; extraItemIndex++) {
                var extraItem = extraItems[extraItemIndex];
                if (!hasLibraryItem(extraItem.name) && !doc.library.addNewItem(extraItem.itemType || "graphic", extraItem.name)) throw new Error("Could not create " + extraItem.name);
                doc.library.editItem(extraItem.name);
                var itemTimeline = doc.getTimeline();
                if (extraItem.frames) itemTimeline.insertFrames(extraItem.frames - 1);
                // A symbol whose local first frames stay empty: extend the blank exposure, then draw
                // the content on the first non-blank keyframe.
                var itemContentFrame = extraItem.blankFirstFrames || 0;
                if (itemContentFrame > 0) itemTimeline.insertKeyframe(itemContentFrame);
                itemTimeline.currentFrame = itemContentFrame;
                for (var itemLayerIndex = 0; itemLayerIndex < extraItem.layers.length; itemLayerIndex++) {
                    var itemRectangles = extraItem.layers[itemLayerIndex];
                    if (itemLayerIndex > 0) {
                        var itemLayerName = extraItem.name + " " + itemLayerIndex;
                        itemTimeline.addNewLayer(itemLayerName, "normal", true);
                        var itemLayer = -1;
                        for (var itemScan = 0; itemScan < itemTimeline.layers.length; itemScan++) {
                            if (itemTimeline.layers[itemScan].name === itemLayerName) itemLayer = itemScan;
                        }
                        if (itemLayer < 0) throw new Error("Could not add item layer " + itemLayerName);
                        itemTimeline.currentLayer = itemLayer;
                        itemTimeline.currentFrame = itemContentFrame;
                    }
                    for (var extraRectIndex = 0; extraRectIndex < itemRectangles.length; extraRectIndex++) {
                        var extraRect = itemRectangles[extraRectIndex];
                        doc.addNewRectangle({left: extraRect[0], top: extraRect[1], right: extraRect[2], bottom: extraRect[3]}, 0, false, true);
                    }
                }
                doc.exitEditMode();
            }
            timeline = doc.getTimeline();
            timeline.layers[0].name = ${JSON.stringify(baseLayer)};
            var extraLayers = ${JSON.stringify(extraLayers)};
            for (var extraIndex = 0; extraIndex < extraLayers.length; extraIndex++) timeline.addNewLayer(extraLayers[extraIndex], "normal", true);
            var specs = ${JSON.stringify(specs)};
            for (var specIndex = 0; specIndex < specs.length; specIndex++) {
                var spec = specs[specIndex], index = -1;
                for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
                    if (timeline.layers[layerIndex].name === spec.layer) index = layerIndex;
                }
                if (index < 0) throw new Error("Missing tween layer " + spec.layer);
                if (spec.overlayOnly) {
                    // A static raw shape on its own layer that overlaps another band, so the export's
                    // element order can be compared on every frame. Lower layer index draws in front.
                    timeline.currentLayer = index;
                    timeline.currentFrame = 0;
                    timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    fill.color = spec.overlayColor;
                    doc.setCustomFill(fill);
                    doc.addNewRectangle({left: spec.overlayRect[0], top: spec.overlayRect[1],
                        right: spec.overlayRect[2], bottom: spec.overlayRect[3]}, 0, false, true);
                    var overlayElement = timeline.layers[index].frames[0].elements[0];
                    var overlayEdges = overlayElement && (overlayElement.contours || overlayElement.shape).contours;
                    for (var overlayContour = 0; overlayEdges && overlayContour < overlayEdges.length; overlayContour++) {
                        var overlayEdge = overlayEdges[overlayContour].getHalfEdge(), overlayFirst = overlayEdge && overlayEdge.id;
                        for (var overlayStep = 0; overlayEdge && overlayStep < 128; overlayStep++) {
                            var overlayStroke = overlayEdge.getEdge().stroke;
                            if (overlayStroke && overlayStroke.style !== "noStroke") throw new Error(spec.layer + " overlay has a stroke");
                            overlayEdge = overlayEdge.getNext();
                            if (overlayEdge && String(overlayEdge.id) === String(overlayFirst)) break;
                        }
                    }
                    if (!overlayElement ||
                        Math.abs(overlayElement.left - spec.overlayRect[0]) > 0.5 ||
                        Math.abs(overlayElement.top - spec.overlayRect[1]) > 0.5 ||
                        Math.abs(overlayElement.width - (spec.overlayRect[2] - spec.overlayRect[0])) > 0.5 ||
                        Math.abs(overlayElement.height - (spec.overlayRect[3] - spec.overlayRect[1])) > 0.5) {
                        throw new Error(spec.layer + " overlay bounds differ: " + overlayElement.left + "," +
                            overlayElement.top + " " + overlayElement.width + "x" + overlayElement.height);
                    }
                    var overlayTarget = -1;
                    for (var orderIndex = 0; orderIndex < timeline.layers.length; orderIndex++) {
                        if (timeline.layers[orderIndex].name === spec.overlayOf) overlayTarget = orderIndex;
                    }
                    if (overlayTarget < 0) throw new Error("Missing overlay target " + spec.overlayOf);
                    if ((index < overlayTarget) !== (spec.overlayInFront === true)) {
                        throw new Error(spec.layer + " stack order differs: " + index + "/" + overlayTarget);
                    }
                    fill.color = "#000000";
                    doc.setCustomFill(fill);
                    continue;
                }
                var stage = timeline, stageLayer = index;
                if (spec.wrapper) {
                    if (!hasLibraryItem(spec.wrapper) && !doc.library.addNewItem("graphic", spec.wrapper)) throw new Error("Could not create tween wrapper");
                    doc.library.editItem(spec.wrapper);
                    timeline = doc.getTimeline();
                    index = 0;
                }
                var specItem = spec.inner ? spec.inner.name : (spec.item || "tween_box");
${containerCode}                var startFrame = spec.startFrame || 0;
                timeline.currentLayer = index;
                if (startFrame > 0) {
                    // A new layer holds one frame, so extend it before moving the playhead later.
                    timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    timeline.currentFrame = startFrame;
                    timeline.insertBlankKeyframe(startFrame);
                } else {
                    timeline.currentFrame = 0;
                }
                if (!doc.library.addItemToDocument({x: spec.x, y: spec.y}, specItem)) throw new Error("Could not place " + specItem);
                if (spec.alpha !== undefined) {
                    // The inspector path ("alpha" colorMode) is what the exporter supports; a direct
                    // colorAlphaPercent write reads "advanced", which stays a color-effect.
                    var alphaElement = timeline.layers[index].frames[startFrame].elements[0];
                    doc.selectNone();
                    alphaElement.selected = true;
                    doc.setInstanceAlpha(spec.alpha);
                    doc.selectNone();
                    if (alphaElement.colorMode !== "alpha" ||
                        Math.abs(Number(alphaElement.colorAlphaPercent) - spec.alpha) > 0.001) {
                        throw new Error(spec.layer + " alpha readback differs: " + alphaElement.colorMode + " " +
                            alphaElement.colorAlphaPercent);
                    }
                }
                // Hold a late static layer's content through the exported range.
                if (startFrame > 0) timeline.insertFrames(${TWEEN_FRAME_COUNT - 1} - startFrame, false, startFrame);
                if (spec.startRotation !== undefined) timeline.layers[index].frames[startFrame].elements[0].rotation = spec.startRotation;
                // Read before the tween exists: a tween span's elements[0] reflects the playhead, not frame 0.
                var startRotationRead = spec.startRotation !== undefined ? timeline.layers[index].frames[startFrame].elements[0].rotation : "";
                if (spec.firstFrame !== undefined || spec.loop !== undefined) {
                    // Graphic playback is authored on the keyframe instance; a tween does not change it
                    // and each keyframe restarts there (probe, docs/animate-quirks.md).
                    var placedPlayback = timeline.layers[index].frames[startFrame].elements[0];
                    if (spec.firstFrame !== undefined) placedPlayback.firstFrame = spec.firstFrame;
                    if (spec.loop !== undefined) placedPlayback.loop = spec.loop;
                    if ((spec.firstFrame !== undefined && Number(placedPlayback.firstFrame) !== Number(spec.firstFrame)) ||
                        (spec.loop !== undefined && String(placedPlayback.loop) !== String(spec.loop))) {
                        throw new Error("Graphic playback did not stick on " + spec.layer);
                    }
                }
                if (spec.static || (spec.inner && !spec.spans)) {
                    // No stage tween: a static layer or a Graphic whose own timeline animates.
                    if (startFrame === 0) timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    // An exposure that stops before the last exported frame ends its run there.
                    if (spec.endFrame !== undefined && spec.endFrame < ${TWEEN_FRAME_COUNT - 1}) {
                        timeline.insertBlankKeyframe(spec.endFrame + 1);
                    }
                    if (spec.inner || spec.firstFrame !== undefined || spec.loop !== undefined) {
                        var playbackElement = timeline.layers[index].frames[startFrame].elements[0];
                        if (spec.firstFrame !== undefined) playbackElement.firstFrame = spec.firstFrame;
                        if (spec.loop !== undefined) playbackElement.loop = spec.loop;
                    }
                } else if (spec.spans) {
                    // Multi/partial-span fixture: author every keyframe pose first, then one tween per span.
                    var keySpecs = spec.keys || [];
                    for (var keyIndex = 0; keyIndex < keySpecs.length; keyIndex++) {
                        var keySpec = keySpecs[keyIndex];
                        timeline.currentFrame = keySpec.frame;
                        // The placement already starts a keyframe at frame 0; inserting one there
                        // pushes the original element to frame 1 and breaks the held lead run.
                        if (keySpec.frame !== 0) timeline.insertKeyframe(keySpec.frame);
                        var keyElement = timeline.layers[index].frames[keySpec.frame].elements[0];
                        if (keySpec.rotation !== undefined) keyElement.rotation = keySpec.rotation;
                        if (keySpec.scale !== undefined) { keyElement.scaleX = keySpec.scale; keyElement.scaleY = keySpec.scale; }
                        if (keySpec.x !== undefined) keyElement.x = keySpec.x;
                        if (keySpec.y !== undefined) keyElement.y = keySpec.y;
${swapCode}                    }
                    for (var tweenSpanIndex = 0; tweenSpanIndex < spec.spans.length; tweenSpanIndex++) {
                        var spanSpec = spec.spans[tweenSpanIndex];
                        timeline.currentLayer = index;
                        timeline.createMotionTween(spanSpec.start, spanSpec.end);
                        var spanKeyframe = timeline.layers[index].frames[spanSpec.start];
                        spanKeyframe.tweenEasing = spanSpec.ease;
                        if (spanSpec.rotateMode !== undefined) {
                            spanKeyframe.motionTweenRotate = spanSpec.rotateMode;
                            if (spanSpec.times !== undefined) spanKeyframe.motionTweenRotateTimes = spanSpec.times;
                        }
                    }
                } else {
                    timeline.insertKeyframe(${TWEEN_FRAME_COUNT - 1});
                    timeline.currentFrame = ${TWEEN_FRAME_COUNT - 1};
                    var end = timeline.layers[index].frames[${TWEEN_FRAME_COUNT - 1}].elements[0];
                    end.rotation = spec.rotation; end.scaleX = spec.scale; end.scaleY = spec.scale; end.x = spec.endX; end.y = spec.endY;
                    timeline.currentLayer = index;
                    timeline.createMotionTween(0, ${TWEEN_FRAME_COUNT - 1});
                    timeline.layers[index].frames[0].tweenEasing = spec.ease;
                    if (spec.rotateMode !== undefined) {
                        timeline.layers[index].frames[0].motionTweenRotate = spec.rotateMode;
                        if (spec.times !== undefined) timeline.layers[index].frames[0].motionTweenRotateTimes = spec.times;
                    }
                }
${colorCode}                if (!spec.noReadback) {
                    timeline.currentFrame = 5;
                    var span = timeline.layers[index].frames[0], middle = timeline.layers[index].frames[5], middleElement = middle.elements[0];
                    rows.push(["tween", spec.layer, span.tweenType, span.duration, middle.tweenType, middle.startFrame,
                        middleElement.rotation, middleElement.scaleX, timeline.layers[index].frames[${TWEEN_FRAME_COUNT - 1}].tweenType,
                        span.motionTweenRotate, span.motionTweenRotateTimes, startRotationRead].join("\\t"));
                }
                if (spec.wrapper) {
                    doc.exitEditMode();
                    timeline = stage;
                    timeline.currentLayer = stageLayer; timeline.currentFrame = 0;
                    if (!doc.library.addItemToDocument({x: 0, y: 0}, spec.wrapper)) throw new Error("Could not place tween wrapper");
                    timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    var wrapper = timeline.layers[stageLayer].frames[0].elements[0];
                    wrapper.loop = "loop";
                    wrapper.matrix = {a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0};
                    var lastExposure = timeline.layers[stageLayer].frames[${TWEEN_FRAME_COUNT - 1}];
                    if (wrapper.matrix.tx !== 0 || wrapper.matrix.ty !== 0 || wrapper.firstFrame !== 0 ||
                        wrapper.loop !== "loop" || !lastExposure || lastExposure.startFrame !== 0 || lastExposure.elements.length !== 1) {
                        throw new Error("Unexpected wrapper placement or playback start");
                    }
                }
            }
            if (${fixture.includeShapeMotion}) {
                var shapeLayer = timeline.addNewLayer("smoke_tween_shape", "normal", true);
                timeline.currentLayer = shapeLayer; timeline.currentFrame = 0;
                doc.addNewRectangle({left:40,top:155,right:70,bottom:175},0,false,true);
                timeline.insertBlankKeyframe(10);
                timeline.currentFrame = 10;
                doc.addNewRectangle({left:200,top:150,right:260,bottom:190},0,false,true);
                timeline.layers[shapeLayer].frames[0].tweenType = "shape";
                var sf = timeline.layers[shapeLayer].frames;
                rows.push(["tween","smoke_tween_shape",sf[0].tweenType,sf[0].duration,sf[5].tweenType,sf[5].startFrame,"","",sf[10].tweenType].join("\\t"));

                // A dedicated item keeps the exported Motion curve layer identifiable by its refId.
                if (!hasLibraryItem("tween_motion_curve")) {
                    if (!doc.library.addNewItem("graphic", "tween_motion_curve")) throw new Error("Could not create tween_motion_curve");
                    doc.library.editItem("tween_motion_curve");
                    doc.addNewRectangle({left: 0, top: 0, right: 40, bottom: 20}, 0, false, true);
                    // Read the drawing state back: the toolbar stroke style does not read back as set.
                    var motionBox = doc.getTimeline().layers[0].frames[0].elements[0];
                    var motionRaw = motionBox.contours ? motionBox : motionBox.shape, motionFills = [];
                    for (var motionContour = 0; motionContour < motionRaw.contours.length; motionContour++) {
                        var motionShape = motionRaw.contours[motionContour], motionEdge = motionShape.getHalfEdge(), motionGuard = 0;
                        if (motionShape.interior && motionShape.fill && motionShape.fill.style === "solid") {
                            motionFills.push(String(motionShape.fill.color));
                        }
                        while (motionEdge) {
                            var motionStroke = motionEdge.getEdge().stroke;
                            if (motionStroke && motionStroke.style !== "noStroke") {
                                throw new Error("Motion curve box still has a stroke: " + motionStroke.style);
                            }
                            motionEdge = motionEdge.getNext();
                            if (!motionEdge || String(motionEdge.id) === String(motionShape.getHalfEdge().id) ||
                                motionGuard++ > 128) break;
                        }
                    }
                    if (motionFills.join(",") !== "#000000") {
                        throw new Error("Motion curve box fill readback differs: " + motionFills.join(","));
                    }
                    doc.exitEditMode();
                    timeline = doc.getTimeline();
                }
                var motionLayer = timeline.addNewLayer("smoke_tween_motion", "normal", true);
                timeline.currentLayer = motionLayer; timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x:60,y:235}, "tween_motion_curve")) throw new Error("Could not place Motion target");
                timeline.insertKeyframe(10);
                timeline.createMotionObject(0,11);
                timeline.currentFrame = 10;
                var mf = timeline.layers[motionLayer].frames;
                // Motion keys are authored through the Motion XML: a property write alone stays static.
                timeline.setSelectedFrames(0,1);
                var motionXml = String(mf[0].getMotionObjectXML());
                var motionUnits = (Number((motionXml.match(/TimeScale="([0-9]+)"/) || [])[1] || 24000) / (doc.frameRate || 24)) * 10;
                /**
                 * Replaces one Motion property with a two-key numeric-ease segment.
                 * @param source Motion XML.
                 * @param id Property id.
                 * @param start Start anchor.
                 * @param end End anchor.
                 * @returns Updated XML.
                 */
                function putMotionChannel(source, id, start, end) {
                    var expression = new RegExp('(<Property[^>]*id="' + id + '"[^>]*>)([\\\\s\\\\S]*?)(</Property>)');
                    var match = expression.exec(source);
                    if (!match) throw new Error("Motion property missing: " + id);
                    var delta = end - start;
                    var first = '<Keyframe anchor="0,' + start + '" next="' + (motionUnits * 0.333) + ',' +
                        (start + delta * 0.6665) + '" previous="0,' + start + '" roving="0" timevalue="0"/>';
                    var last = '<Keyframe anchor="0,' + end + '" next="0,' + end + '" previous="' +
                        (-motionUnits * 0.333) + ',' + end + '" roving="0" timevalue="' + motionUnits + '"/>';
                    return source.slice(0, match.index) + match[1] + first + last + match[3] +
                        source.slice(match.index + match[0].length);
                }
                motionXml = putMotionChannel(motionXml, "Motion_X", 0, 100);
                motionXml = putMotionChannel(motionXml, "Motion_Y", 0, 10);
                motionXml = putMotionChannel(motionXml, "Rotation_Z", 0, 20);
                motionXml = putMotionChannel(motionXml, "Scale_X", 100, 120);
                motionXml = putMotionChannel(motionXml, "Scale_Y", 100, 120);
                timeline.setSelectedFrames(0,1);
                mf[0].setMotionObjectXML(motionXml);
                // The terminal keyframe pose drives Animate's render at that frame; match the curve end
                // (the Motion point is the box's (20,10) center) so the still compares the curve.
                // Re-read the frames with the terminal frame displayed: setMotionObjectXML replaces the
                // frame records, and an element write on a non-current frame does not persist.
                timeline.currentFrame = 10;
                var motionTerminal = timeline.layers[motionLayer].frames[10].elements[0];
                var motionStart = timeline.layers[motionLayer].frames[0].elements[0];
                var motionRadians = (20 * Math.PI) / 180, motionScale = 1.2;
                // The Motion point starts at the live element origin plus the box's (20,10) center.
                var motionPoint = {x: Number(motionStart.x) + 20, y: Number(motionStart.y) + 10};
                var motionEnd = {x: motionPoint.x + 100, y: motionPoint.y + 10};
                motionTerminal.rotation = 20;
                motionTerminal.scaleX = motionScale;
                motionTerminal.scaleY = motionScale;
                motionTerminal.x = motionEnd.x - (20 * Math.cos(motionRadians) - 10 * Math.sin(motionRadians)) * motionScale;
                motionTerminal.y = motionEnd.y - (20 * Math.sin(motionRadians) + 10 * Math.cos(motionRadians)) * motionScale;
                timeline.currentFrame = 0;
                rows.push(["tween","smoke_tween_motion",mf[0].tweenType,mf[0].duration,mf[5].tweenType,mf[5].startFrame,"","",mf[10].tweenType].join("\\t"));

                // Supported Motion alpha: a 100 -> 95 fade with non-linear (numeric-ease 50) handles,
                // authored through the Motion XML (the DOM percent does not interpolate) with the
                // span-start color effect that adds the channel. The curve path must be used here.
                var alphaLayer = timeline.addNewLayer("smoke_tween_motion_alpha", "normal", true);
                timeline.currentLayer = alphaLayer; timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x:60,y:375}, "tween_box")) throw new Error("Could not place alpha Motion target");
                timeline.insertKeyframe(10);
                timeline.createMotionObject(0,11);
                timeline.currentFrame = 0;
                var alphaFrames = timeline.layers[alphaLayer].frames;
                alphaFrames[10].elements[0].x = 260;
                alphaFrames[0].elements[0].colorMode = "alpha";
                alphaFrames[0].elements[0].colorAlphaPercent = 100;
                timeline.setSelectedFrames(0,1);
                var alphaXml = String(alphaFrames[0].getMotionObjectXML());
                var alphaChannel = new RegExp('(<Property[^>]*id="Alpha_Amount"[^>]*>)([\\\\s\\\\S]*?)(</Property>)');
                var alphaMatch = alphaChannel.exec(alphaXml);
                if (!alphaMatch) throw new Error("Alpha_Amount property missing after the color effect");
                var alphaTimeScale = Number((alphaXml.match(/TimeScale="([0-9]+)"/) || [])[1] || 24000);
                var alphaSpan = 10 * (alphaTimeScale / (doc.frameRate || 24));
                // A three-key dip (100 -> 95 -> 100) with non-linear handles: the terminal pose stays
                // at the default 100, so Animate's last still compares the curve rather than a pose.
                alphaXml = alphaXml.slice(0, alphaMatch.index) + alphaMatch[1] +
                    '<Keyframe anchor="0,100" next="' + alphaSpan * 0.1 + ',98.335" previous="0,100" roving="0" timevalue="0"/>' +
                    '<Keyframe anchor="0,95" next="' + alphaSpan * 0.1 + ',96.665" previous="' + -alphaSpan * 0.1 + ',96.665" roving="0" timevalue="' + alphaSpan / 2 + '"/>' +
                    '<Keyframe anchor="0,100" next="0,100" previous="' + -alphaSpan * 0.1 + ',98.335" roving="0" timevalue="' + alphaSpan + '"/>' +
                    alphaMatch[3] + alphaXml.slice(alphaMatch.index + alphaMatch[0].length);
                timeline.setSelectedFrames(0,1);
                alphaFrames[0].setMotionObjectXML(alphaXml);
                alphaFrames = timeline.layers[alphaLayer].frames;
                rows.push(["tween","smoke_tween_motion_alpha",alphaFrames[0].tweenType,alphaFrames[0].duration,alphaFrames[5].tweenType,alphaFrames[5].startFrame,"","",alphaFrames[10].tweenType].join("\\t"));
            }
            timeline.currentFrame = 0;
        } catch (error) { operationError = String(error); }
        finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        fl.setActiveWindow(doc);
        return rows.join("\\n");
    })()`;
}
