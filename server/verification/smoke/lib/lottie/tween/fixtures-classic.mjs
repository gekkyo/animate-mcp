// One group of tween smoke fixtures; fixtures.mjs merges them in authoring order.
import { TWEEN_FRAME_COUNT } from "./fixtures-shared.mjs";

export const CLASSIC_FIXTURES = {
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
                // Three-key p/r/s handles must export as one instance row with Bezier transform keys.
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
    // Classic alpha spans: the two ticket-02 bands (alpha 100 -> 25 with and without a numeric
    // ease); the alpha-guard fixture below covers MovieClip instance-row opacity holds. A separate
    // small document keeps the stage-read load low (docs/animate-quirks.md).
    alpha: {
        stageHeight: 160,
        specs: [
            {
                layer: "smoke_alpha_classic",
                x: 60,
                y: 25,
                endX: 380,
                endY: 25,
                rotation: 0,
                scale: 1,
                ease: 0,
                alphaStart: 100,
                alphaEnd: 25,
            },
            {
                layer: "smoke_alpha_classic_ease",
                x: 60,
                y: 95,
                endX: 380,
                endY: 95,
                rotation: 0,
                scale: 1,
                ease: 50,
                alphaStart: 100,
                alphaEnd: 25,
            },
        ],
        regions: [
            {
                layer: "smoke_alpha_classic",
                top: 0,
                bottom: 70,
                type: "motion",
                reason: "classic",
                alphaHoldKeys: true,
                alphaFrameKeys: true,
            },
            {
                layer: "smoke_alpha_classic_ease",
                top: 70,
                bottom: 140,
                type: "motion",
                reason: "classic",
                alphaHoldKeys: true,
                alphaFrameKeys: true,
            },
        ],
        groupRotations: [],
        includeShapeMotion: false,
    },
    // A stage multi-frame MovieClip keeps its playhead on the instance row while Classic alpha
    // interpolations use per-frame opacity holds.
    "alpha-guard": {
        stageHeight: 80,
        specs: [
            {
                layer: "smoke_alpha_movieclip",
                item: "tween_hold_mc3",
                x: 60,
                y: 25,
                endX: 380,
                endY: 25,
                rotation: 0,
                scale: 1,
                ease: 0,
                alphaStart: 100,
                alphaEnd: 25,
            },
        ],
        regions: [
            {
                layer: "smoke_alpha_movieclip",
                top: 0,
                bottom: 70,
                type: "motion",
                reason: "group",
                alphaHoldKeys: true,
            },
        ],
        groupRotations: [],
        includeShapeMotion: false,
    },
    // Static alpha keys around a Classic alpha span: a later static key after the fade, and a lead/
    // tail hold. Each keeps its own O hold value while the span's converted fade rides the same
    // instance row; the fixture asserts both alphas and the span shape in Animate's readback.
    "alpha-holds": {
        stageHeight: 160,
        specs: [
            {
                layer: "smoke_alpha_static_tail",
                item: "tween_hold_mc3",
                x: 60,
                y: 25,
                alphaStart: 100,
                alphaEnd: 40,
                spans: [{ start: 0, end: 9, ease: 0 }],
                keys: [
                    { frame: 9, x: 380, y: 25, alpha: 25 },
                    { frame: 10, alpha: 40 },
                ],
            },
            {
                layer: "smoke_alpha_lead_tail",
                item: "tween_hold_mc3",
                x: 60,
                y: 95,
                alphaStart: 40,
                alphaEnd: 40,
                spans: [{ start: 2, end: 9, ease: 0 }],
                keys: [
                    { frame: 2, alpha: 100 },
                    { frame: 9, x: 380, y: 95, alpha: 25 },
                    { frame: 10, alpha: 40 },
                ],
            },
        ],
        regions: [
            {
                layer: "smoke_alpha_static_tail",
                top: 0,
                bottom: 70,
                type: "motion",
                reason: "group",
                readback: {
                    startType: "motion",
                    duration: 9,
                    middleType: "motion",
                    middleStart: 0,
                    endType: "none",
                },
                alphaHoldKeys: true,
                alphaKeyAt: [
                    { frame: 0, value: 100 },
                    { frame: 9, value: 25 },
                    { frame: 10, value: 40 },
                ],
            },
            {
                layer: "smoke_alpha_lead_tail",
                top: 70,
                bottom: 140,
                type: "motion",
                reason: "group",
                readback: {
                    startType: "none",
                    duration: 2,
                    middleType: "motion",
                    middleStart: 2,
                    endType: "none",
                },
                alphaHoldKeys: true,
                alphaKeyAt: [
                    { frame: 0, value: 40 },
                    { frame: 1, value: 40 },
                    { frame: 2, value: 100 },
                    { frame: 9, value: 25 },
                    { frame: 10, value: 40 },
                ],
            },
        ],
        groupRotations: [],
        includeShapeMotion: false,
    },
    // A Classic alpha span whose end keyframe carries another MovieClip: the old item's row ends
    // at N-1 and the new item starts its own row at N (ticket 02, probe in docs/animate-quirks.md).
    // The second band eases the span (50), so the shortened span re-fits its ease for the old item's
    // 0..9 frames instead of keeping the authored curve (alpha-ease-recompute ticket 01). The third
    // band moves as well, so the re-fitted transform curve is measured live (position PNG compare
    // plus the exported p handles).
    "alpha-end-swap": {
        stageHeight: 230,
        specs: [
            {
                layer: "smoke_alpha_end_swap",
                item: "tween_hold_mc3",
                x: 60,
                y: 25,
                alphaStart: 100,
                alphaEnd: 25,
                spans: [{ start: 0, end: 10, ease: 0 }],
                keys: [{ frame: 10 }],
                endSwapItem: "tween_hold_mc5",
                endSwapAlpha: 25,
            },
            {
                layer: "smoke_alpha_end_swap_ease",
                item: "tween_hold_mc3",
                x: 60,
                y: 95,
                alphaStart: 100,
                alphaEnd: 25,
                spans: [{ start: 0, end: 10, ease: 50 }],
                keys: [{ frame: 10 }],
                endSwapItem: "tween_hold_mc5",
                endSwapAlpha: 25,
            },
            // The third band also moves: the span's position ease must be re-fitted too, so the
            // exported G row's p handles carry the recomputed ease, not the authored 50. The move is
            // relative (dx/dy) because addItemToDocument centers the box (docs/animate-quirks.md).
            {
                layer: "smoke_alpha_end_swap_move",
                item: "tween_hold_mc3",
                x: 60,
                y: 165,
                alphaStart: 100,
                spans: [{ start: 0, end: 10, ease: 50 }],
                keys: [{ frame: 10, dx: 300, dy: 30 }],
                endSwapItem: "tween_hold_mc5",
                endSwapAlpha: 40,
            },
        ],
        regions: [
            {
                layer: "smoke_alpha_end_swap",
                top: 0,
                bottom: 70,
                type: "motion",
                reason: "group",
                alphaHoldKeys: true,
                // The old item's row covers frames 0-9; frame 10 is the new item's own static row.
                // Both bands start at 100, so the last fade hold tells them apart: Animate's
                // converted readback ends at 32 for ease 0 and at 29 for ease 50 (run
                // verification-runs/lottie-render-2026-11-28T00-11-44-122Z-29241).
                alphaKeyAt: [
                    { frame: 0, value: 100 },
                    { frame: 9, value: 32 },
                ],
            },
            {
                layer: "smoke_alpha_end_swap_ease",
                top: 70,
                bottom: 140,
                type: "motion",
                reason: "group",
                alphaHoldKeys: true,
                alphaKeyAt: [
                    { frame: 0, value: 100 },
                    { frame: 9, value: 29 },
                ],
            },
            {
                layer: "smoke_alpha_end_swap_move",
                top: 140,
                bottom: 210,
                type: "motion",
                reason: "group",
                alphaHoldKeys: true,
                // 100 -> 40 at ease 50: frame 9 is 100 - 60 * 0.945 = 43.3, so 43 after Animate's integer
                // readback; it differs from the other bands' 32 and 29. The end alpha stays high on
                // purpose: a 40 x 20 box at 5-10 % alpha measures under the 100 px ink area the
                // comparison needs to see it (run verification-runs/lottie-render-2026-11-28T04-33-20-798Z-31033).
                alphaKeyAt: [
                    { frame: 0, value: 100 },
                    { frame: 9, value: 43 },
                ],
                // The old item keeps frames 0-9 of the 10-frame span, so the exported position
                // curve is the re-fitted ease (42.857), not 50.
                endSwapMoveCurve: { ease: 50, spanFrames: 10 },
            },
        ],
        groupRotations: [],
        includeShapeMotion: false,
    },
    // Custom/per-property Classic alpha easing: the exporter bakes per frame rather than writing a
    // curve. Authoring uses frame.setCustomEase (the Ticket 04 probe's API).
    "alpha-ease": {
        stageHeight: 160,
        specs: [
            {
                layer: "smoke_alpha_custom_all",
                x: 60,
                y: 25,
                endX: 380,
                endY: 25,
                rotation: 0,
                scale: 1,
                ease: 0,
                customEase: "all",
                alphaStart: 100,
                alphaEnd: 25,
            },
            {
                layer: "smoke_alpha_custom_color",
                x: 60,
                y: 95,
                endX: 380,
                endY: 95,
                rotation: 0,
                scale: 1,
                ease: 0,
                customEase: "color",
                alphaStart: 100,
                alphaEnd: 25,
            },
        ],
        regions: [
            {
                layer: "smoke_alpha_custom_all",
                top: 0,
                bottom: 70,
                type: "motion",
                reason: "classic",
                alphaHoldKeys: true,
            },
            {
                layer: "smoke_alpha_custom_color",
                top: 70,
                bottom: 140,
                type: "motion",
                reason: "classic",
                alphaHoldKeys: true,
            },
        ],
        groupRotations: [],
        includeShapeMotion: false,
    },
};
