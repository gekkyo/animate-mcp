// One group of tween smoke fixtures; fixtures.mjs merges them in authoring order.
import { expectedBaked, expectedColorEffect, TWEEN_FRAME_COUNT } from "./fixtures-shared.mjs";

export const GROUP_FIXTURES = {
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
};
