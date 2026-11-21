import assert from "node:assert/strict";
import { appendFile, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

// Sample ten Classic/Shape span frames and their terminal keyframe, plus eleven Motion frames.
export const TWEEN_FRAME_COUNT = 11;
// Ticket tolerance: position 0.5 px, scale and opacity 1 %.
const TWEEN_POSITION_TOLERANCE = 0.5;
const TWEEN_SCALE_TOLERANCE = 0.01;
const TWEEN_ALPHA_TOLERANCE = 0.01;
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
    // Core coverage: stage rotation, eased and compact Classic spans, a nested Graphic, a Shape tween and an unsupported Motion span.
    // Its boxes fit their bands, so rotation is checked on every frame.
    "classic-mix": {
        stageHeight: 400,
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
            { layer: "smoke_tween_plain", x: 60, y: 285, endX: 380, endY: 300, rotation: 0, scale: 2, ease: -50 },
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
                reason: "classic",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
            },
            { layer: "smoke_tween_shape", top: 145, bottom: 200, type: "shape", reason: "shape" },
            {
                layer: "smoke_tween_motion",
                top: 200,
                bottom: 265,
                type: "motion object",
                reason: "motion-not-supported",
            },
            // The compact Classic ease path is exported as two keys inside this band.
            { layer: "smoke_tween_plain", top: 265, bottom: 340, type: "motion", reason: "bezier", compactPath: true },
        ],
        // Unwrapped endpoint rotation each eligible fixture's group keys must carry (saved-copy probe semantics).
        groupRotations: [{ start: 0, end: 60 }],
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
    // unverified: observe real-Animate interpolation for these rotation metadata edges.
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
            // Equal authored rotations with turn metadata: either compact or baked output is acceptable.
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
            // Observed 2026-11-20: auto + turns bakes frames 1-10 as tween-baked/rotation-mode.
            { layer: "smoke_tween_auto_times", top: 0, bottom: 70, type: "motion", reason: "rotation-mode" },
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
            // Observed: negative turns bake as tween-baked/group-out-of-tolerance. The detail embeds
            // per-run fitted values, so only the failing channel and frame are asserted.
            {
                layer: "smoke_tween_cw_negative",
                top: 140,
                bottom: 210,
                type: "motion",
                reason: "group-out-of-tolerance",
                detail: /^channels=rotation:[^>]+>1@frame\d+:/,
            },
            // Observed: equal rotations with turn metadata export compact (no diagnostics).
            {
                layer: "smoke_tween_nonrotating_turns",
                top: 210,
                bottom: 280,
                type: "motion",
                reason: "group",
            },
        ],
        // Only cw_fractional exports a group (Animate stores 1.5 turns as 2: 30 + 720 = 750).
        groupRotations: [{ start: 0, end: 750 }],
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
            // A static keyframe at frame 5 changes the gap pose, so the layer must bake.
            {
                layer: "smoke_tween_spans_negative",
                x: 60,
                y: 315,
                startRotation: 0,
                keys: [
                    { frame: 4, rotation: 40 },
                    { frame: 5, rotation: 130 },
                    { frame: 7, rotation: 130 },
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
                detail: "group=hold:gap@6",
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
    // diagnostics, content and render. Each layer exercises one fallback; no layer keeps a group.
    "group-fallbacks": {
        stageHeight: 500,
        specs: [
            // A full-range rotating span on the bottom layer: the slot-drift retry bakes it.
            {
                layer: "smoke_tween_drift",
                x: 60,
                y: 45,
                startRotation: 0,
                keys: [{ frame: 10, rotation: 60 }],
                spans: [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }],
            },
            // Starts at frame 2 above the grouped layer. The exporter processes top layers first, so
            // this layer moves the grouped layer's shape slot from frame 2 on.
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
                reason: "classic",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                expectedDiagnostics: expectedBaked([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], "classic", "group=slot-drift"),
            },
            {
                layer: "smoke_tween_geometry",
                top: 90,
                bottom: 180,
                type: "motion",
                reason: "classic",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                expectedDiagnostics: expectedBaked([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], "classic", "group=slot-geometry"),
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
                expectedDiagnostics: expectedBaked([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], "classic", "group=item"),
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
                reason: "classic",
                checkRotation: true,
                minRotationChecks: TWEEN_FRAME_COUNT,
                expectedDiagnostics: expectedBaked([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], "classic", "group=slot-geometry"),
            },
        ],
        groupRotations: [],
        includeShapeMotion: false,
    },
    // Color effects on lead/gap/tail held frames: each layer must bake with the hold detail and still
    // report the color-effect omission on the affected exposure.
    "group-holds": {
        stageHeight: 300,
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
        ],
        groupRotations: [],
        includeShapeMotion: false,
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
 * Builds the tween fixture document JSFL: classic tween layers, plus the Shape and Motion spans
 * when the fixture asks for them.
 * @param pathURI Exact disposable document URI.
 * @param stage Fixture stage dimensions and frame rate.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns JSFL source that creates the fixture and returns the readback rows.
 */
export function buildTweenFixtureCode(pathURI, stage, fixture) {
    const [baseLayer, ...extraLayers] = fixture.specs.map(({ layer }) => layer);
    const specs = fixture.specs.map((spec) => ({ ...spec, keys: tweenKeysForExport(spec) }));
    // Only the items a spec names are created, so a plain fixture still builds one symbol. Each
    // item is a list of symbol layers; a second layer keeps its rectangle a separate contour, while
    // two rectangles on one layer merge into one multi-contour shape that extraction rejects.
    const itemLayers = {
        tween_box_alt: [[[0, 0, 40, 20]]],
        tween_box_pair: [[[0, 0, 40, 20]], [[50, 0, 90, 20]]],
    };
    const itemNames = new Set();
    for (const spec of specs) {
        if (spec.item) {
            itemNames.add(spec.item);
        }
        for (const key of spec.keys ?? []) {
            if (key.libraryItem) {
                itemNames.add(key.libraryItem);
            }
        }
    }
    const extraItems = [...itemNames].map((name) => {
        const layers = itemLayers[name];
        if (!layers) {
            throw new Error(`unknown tween fixture item: ${name}`);
        }
        return { name, layers };
    });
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
                    colorElement.colorMode = "alpha";
                    colorElement.colorAlphaPercent = 50;
                }
`
        : "";
    // Static nesting: the stage instance is a one-frame Outer graphic that contains one Inner rectangle.
    const containerCode = specs.some((spec) => spec.container)
        ? `                if (spec.container) {
                    if (!doc.library.addNewItem("graphic", spec.container)) throw new Error("Could not create " + spec.container);
                    doc.library.editItem(spec.container);
                    if (!doc.library.addItemToDocument({x: 0, y: 0}, specItem)) throw new Error("Could not place " + specItem + " in " + spec.container);
                    doc.exitEditMode();
                    timeline = doc.getTimeline();
                    specItem = spec.container;
                }
`
        : "";
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active tween smoke document");
        doc.backgroundColor = "#FFFFFF"; doc.width = ${stage.width}; doc.height = ${stage.height}; doc.frameRate = ${stage.frameRate};
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, rows = [];
        fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke";
        try {
            doc.setCustomFill(fill); doc.setCustomStroke(stroke);
            if (!doc.library.addNewItem("graphic", "tween_box")) throw new Error("Could not create tween_box");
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
            var extraItems = ${JSON.stringify(extraItems)};
            for (var extraItemIndex = 0; extraItemIndex < extraItems.length; extraItemIndex++) {
                var extraItem = extraItems[extraItemIndex];
                if (!doc.library.addNewItem("graphic", extraItem.name)) throw new Error("Could not create " + extraItem.name);
                doc.library.editItem(extraItem.name);
                var itemTimeline = doc.getTimeline();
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
                        itemTimeline.currentFrame = 0;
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
                var stage = timeline, stageLayer = index;
                if (spec.wrapper) {
                    if (!doc.library.addNewItem("graphic", spec.wrapper)) throw new Error("Could not create tween wrapper");
                    doc.library.editItem(spec.wrapper);
                    timeline = doc.getTimeline();
                    index = 0;
                }
                var specItem = spec.item || "tween_box";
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
                // Hold a late static layer's content through the exported range.
                if (startFrame > 0) timeline.insertFrames(${TWEEN_FRAME_COUNT - 1} - startFrame, false, startFrame);
                if (spec.startRotation !== undefined) timeline.layers[index].frames[startFrame].elements[0].rotation = spec.startRotation;
                // Read before the tween exists: a tween span's elements[0] reflects the playhead, not frame 0.
                var startRotationRead = spec.startRotation !== undefined ? timeline.layers[index].frames[startFrame].elements[0].rotation : "";
                if (spec.static) {
                    // No tween: a late static layer only moves the shape slots of the layers above it.
                } else if (spec.spans) {
                    // Multi/partial-span fixture: author every keyframe pose first, then one tween per span.
                    var keySpecs = spec.keys || [];
                    for (var keyIndex = 0; keyIndex < keySpecs.length; keyIndex++) {
                        var keySpec = keySpecs[keyIndex];
                        timeline.currentFrame = keySpec.frame;
                        timeline.insertKeyframe(keySpec.frame);
                        var keyElement = timeline.layers[index].frames[keySpec.frame].elements[0];
                        if (keySpec.rotation !== undefined) keyElement.rotation = keySpec.rotation;
                        if (keySpec.scale !== undefined) { keyElement.scaleX = keySpec.scale; keyElement.scaleY = keySpec.scale; }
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

                var motionLayer = timeline.addNewLayer("smoke_tween_motion", "normal", true);
                timeline.currentLayer = motionLayer; timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x:60,y:235}, "tween_box")) throw new Error("Could not place Motion target");
                timeline.createMotionObject(0,11);
                timeline.currentFrame = 10;
                var mf = timeline.layers[motionLayer].frames;
                mf[10].elements[0].x = 260;
                rows.push(["tween","smoke_tween_motion",mf[0].tweenType,mf[0].duration,mf[5].tweenType,mf[5].startFrame,"","",mf[10].tweenType].join("\\t"));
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

/** Runs the tween fixture builder in Animate and returns its readback rows.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @param stage Fixture stage dimensions and frame rate.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns Tab-delimited readback rows, one per tween layer.
 */
async function createTweenFixture(runValue, pathURI, stage, fixture) {
    return String(await runValue(buildTweenFixtureCode(pathURI, stage, fixture), "create tween fixtures"));
}

/** Reads document state that a tween export must leave unchanged.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Tab-delimited path, modified flag, open document count, and current frame.
 */
async function readTweenDocumentState(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc) throw new Error("No active document");
        return [doc.pathURI, doc.isModified(), fl.documents.length, doc.getTimeline().currentFrame, doc.pathURI === ${JSON.stringify(pathURI)}].join("\\t");
    })()`;
    return String(await runValue(code, "read tween document state"));
}

/** Saves the exact tween document so Animate's dirty flag clears.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms the save.
 */
async function saveTweenDocument(runValue, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active tween smoke document"); if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false"); return doc.isModified(); })()`;
    assert.equal(await runValue(code, "save tween fixture"), false, "saved tween fixture is no longer modified");
}

/** Measures dark-ink coverage area and centroid inside a horizontal band of a PNG composited over white.
 * @param png Decoded PNG.
 * @param top First row of the band.
 * @param bottom Row after the band.
 * @returns Coverage area in pixels and centroid, or null centroid for an empty band.
 */
export function measureInk(png, top, bottom) {
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumYY = 0;
    let sumXY = 0;
    let maxInk = 0;
    let topRow = bottom;
    let bottomRow = top;
    for (let y = top; y < bottom; y++) {
        for (let x = 0; x < png.width; x++) {
            const offset = (y * png.width + x) * 4;
            const alpha = png.data[offset + 3] / 255;
            const ink = 1 - (png.data[offset] * alpha + 255 * (1 - alpha)) / 255;
            area += ink;
            maxInk = Math.max(maxInk, ink);
            // 0.5 keeps the row extents on the opaque interior; anti-aliased edges move with subpixel placement.
            if (ink > 0.5) {
                topRow = Math.min(topRow, y);
                bottomRow = Math.max(bottomRow, y);
            }
            sumX += ink * (x + 0.5);
            sumY += ink * (y + 0.5);
            sumXX += ink * (x + 0.5) ** 2;
            sumYY += ink * (y + 0.5) ** 2;
            sumXY += ink * (x + 0.5) * (y + 0.5);
        }
    }
    const cx = area > 0 ? sumX / area : null;
    const cy = area > 0 ? sumY / area : null;
    const orientation =
        area > 0
            ? (Math.atan2(2 * (sumXY / area - cx * cy), sumXX / area - cx * cx - (sumYY / area - cy * cy)) * 90) /
              Math.PI
            : null;
    return { area, cx, cy, maxInk, orientation, topRow, bottomRow };
}

/** Derives one comparison record from measured Animate and Lottie ink.
 * @param frame Zero-based frame.
 * @param region Band that was measured, with its diagnostic reason.
 * @param animate Animate reference measurement.
 * @param lottie Lottie render measurement.
 * @returns Record written to tween-comparison.json.
 */
export function buildTweenRecord(frame, region, animate, lottie) {
    // Logged so a large rotationErrorDegrees on a clipped frame reads as a measurement artifact, not a defect.
    const inkInsideBand = isInkInsideBand(region, animate, lottie);
    const record = { frame, layer: region.layer, animate, lottie };
    if (region.reason === "motion-not-supported") {
        return record;
    }
    record.inkInsideBand = inkInsideBand;
    // The opaque black interiors expose alpha independently of the anti-aliased edges.
    const scale = Math.sqrt(lottie.area / lottie.maxInk / (animate.area / animate.maxInk));
    return Object.assign(record, {
        dx: lottie.cx - animate.cx,
        dy: lottie.cy - animate.cy,
        scaleError: Math.abs(scale - 1),
        alphaError: Math.abs(lottie.maxInk - animate.maxInk),
        rotationErrorDegrees:
            animate.orientation === null || lottie.orientation === null
                ? null
                : Math.abs(((((lottie.orientation - animate.orientation + 90) % 180) + 180) % 180) - 90),
    });
}

/** Tells whether both renders keep their ink strictly inside the region's band.
 * @param region Layer band with top and bottom rows.
 * @param animate Animate measurement with topRow and bottomRow.
 * @param lottie Lottie measurement with topRow and bottomRow.
 * @returns True when neither render touches the band edge.
 */
function isInkInsideBand(region, animate, lottie) {
    return (
        animate.topRow > region.top + 0.5 &&
        animate.bottomRow < region.bottom - 0.5 &&
        lottie.topRow > region.top + 0.5 &&
        lottie.bottomRow < region.bottom - 0.5
    );
}

/** Asserts recorded or freshly measured tween comparisons against ticket tolerance.
 * @param records Per-frame, per-region measurements in frame order.
 * @param regions Layer bands with their rotation expectations.
 * @param clippedRotation Whether rotated shapes overflow their bands, which makes a clipped band unusable for rotation.
 * @returns Nothing.
 */
export function assertTweenComparison(records, regions, clippedRotation) {
    const rotationChecks = new Map();
    for (const record of records) {
        const { frame, layer, animate, lottie } = record;
        const region = regions.find((entry) => entry.layer === layer);
        assert.ok(region, `unknown fixture ${layer}`);
        assert.ok(animate.area > 100, `Animate frame ${frame} shows ${layer}`);
        if (region.reason === "motion-not-supported") {
            assert.equal(lottie.area, 0, `unconverted Motion span is omitted at frame ${frame}`);
            continue;
        }
        if (region.omittedFrames?.includes(frame)) {
            // A color effect omits the instance from Lottie while Animate still renders it.
            assert.equal(lottie.area, 0, `color-effect frame omits ${layer} from Lottie`);
            continue;
        }
        assert.ok(lottie.area > 100, `Lottie frame ${frame} shows ${layer}`);
        assert.ok(
            Math.hypot(record.dx, record.dy) <= TWEEN_POSITION_TOLERANCE,
            `${layer} frame ${frame} centroid differs by (${record.dx}, ${record.dy}) px`,
        );
        assert.ok(
            record.scaleError <= TWEEN_SCALE_TOLERANCE,
            `${layer} frame ${frame} scale differs by ${record.scaleError}`,
        );
        assert.ok(
            record.alphaError <= TWEEN_ALPHA_TOLERANCE,
            `${layer} frame ${frame} opacity differs by ${record.alphaError}`,
        );
        // A rotated shape taller than its band is clipped by the band, so its moment axis measures
        // the clipped blob rather than the rotation; assert only while the ink stays inside the band.
        if (region.checkRotation && (!clippedRotation || isInkInsideBand(region, animate, lottie))) {
            assert.ok(
                record.rotationErrorDegrees <= 1,
                `${layer} frame ${frame} rotation differs by ${record.rotationErrorDegrees} degrees`,
            );
            rotationChecks.set(layer, (rotationChecks.get(layer) ?? 0) + 1);
        }
    }
    for (const { layer, checkRotation, minRotationChecks } of regions) {
        if (!checkRotation) {
            continue;
        }
        const checked = rotationChecks.get(layer) ?? 0;
        assert.ok(
            checked >= minRotationChecks,
            `${layer} rotation was checked on ${checked} of ${TWEEN_FRAME_COUNT} frames, expected at least ${minRotationChecks}`,
        );
    }
}

/** Asserts the tween fixture JSFL readback matches the fixture's authored spans.
 * @param tweenReadback Tab-delimited readback rows, one per tween layer.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns Nothing.
 */
export function assertTweenReadback(tweenReadback, fixture) {
    const tweenRows = tweenReadback
        .trim()
        .split("\n")
        .map((line) => line.split("\t"));
    assert.equal(tweenRows.length, fixture.regions.length, "one readback row per tween layer");
    for (const [
        ,
        layer,
        spanType,
        duration,
        middleType,
        middleStart,
        middleRotation,
        ,
        endType,
        rotateMode,
        turnCount,
        startRotation,
    ] of tweenRows) {
        const region = fixture.regions.find((entry) => entry.layer === layer);
        assert.ok(region, `unknown fixture ${layer}`);
        const spec = fixture.specs.find((entry) => entry.layer === layer);
        if (region.readback) {
            // Multi/partial spans do not cover frames 0..10, so each region states the row it expects.
            for (const [field, actual] of [
                ["startType", spanType],
                ["duration", duration],
                ["middleType", middleType],
                ["middleStart", middleStart],
                ["endType", endType],
            ]) {
                const expected = region.readback[field];
                if (expected === undefined) {
                    continue;
                }
                assert.equal(
                    field === "duration" || field === "middleStart" ? Number(actual) : actual,
                    expected,
                    `${layer} ${field}`,
                );
            }
        } else {
            const isMotion = region.type === "motion object";
            assert.equal(spanType, region.type, `${layer} start kind`);
            assert.ok(isMotion ? Number(duration) >= TWEEN_FRAME_COUNT : Number(duration) === TWEEN_FRAME_COUNT - 1);
            assert.equal(middleType, region.type, `${layer} middle frame is inside the span`);
            assert.equal(Number(middleStart), 0, `${layer} middle frame belongs to the first keyframe's span`);
            assert.equal(endType, isMotion ? region.type : "none");
        }
        if (spec?.minMiddleRotation !== undefined) {
            assert.ok(
                Math.abs(Number(middleRotation)) > spec.minMiddleRotation,
                `${layer} interpolates rotation past ${spec.minMiddleRotation} degrees at frame 6`,
            );
        }
        if (spec?.rotateMode !== undefined) {
            assert.equal(rotateMode, spec.rotateMode, `${layer} reads back its authored rotation mode`);
            if (spec.times !== undefined) {
                // Observed 2026-11-20: Animate stores turns as an integer (1.5 reads 2) and wraps negatives as uint16 (-1 reads 65535).
                const expectedTurns = spec.readbackTimes ?? spec.times;
                assert.equal(Number(turnCount), expectedTurns, `${layer} reads back its authored turn count`);
            }
        }
        if (spec?.startRotation !== undefined) {
            // element.rotation is signed, so compare as the shortest angle difference.
            const delta = ((((Number(startRotation) - spec.startRotation) % 360) + 540) % 360) - 180;
            assert.ok(
                Math.abs(delta) <= 0.01,
                `${layer} reads back its authored start rotation ${spec.startRotation}, got ${startRotation}`,
            );
        }
    }
}

/** Asserts the export reported the expected frame count and per-layer diagnostics.
 * @param tweenExport Export result with frameCount and diagnostics.
 * @param tweenExport.frameCount Exported frame count.
 * @param tweenExport.diagnostics Per-frame diagnostics.
 * @param regions Layer bands with their diagnostic reasons, details, or explicit per-frame lists.
 * @returns Nothing.
 */
export function assertTweenDiagnostics({ frameCount, diagnostics }, regions) {
    assert.equal(frameCount, TWEEN_FRAME_COUNT);
    const expected = regions
        .filter(({ reason }) => reason !== "bezier" && reason !== "group")
        .flatMap(({ layer, reason, detail, diagnosticFrames, expectedDiagnostics }) => {
            if (expectedDiagnostics) {
                // An explicit list lets one layer mix reasons (hold detail plus color-effect).
                return expectedDiagnostics.map((entry) => ({
                    layer,
                    frame: entry.frame + 1,
                    kind: entry.kind ?? "tween-baked",
                    reason: entry.reason,
                    detail: entry.detail,
                }));
            }
            if (diagnosticFrames) {
                // A multi/partial-span layer bakes only its span frames, not the held gap frames.
                return diagnosticFrames.map((index) => ({
                    layer,
                    frame: index + 1,
                    kind: "tween-baked",
                    reason,
                    detail,
                }));
            }
            const motion = reason === "motion-not-supported";
            const count = motion ? TWEEN_FRAME_COUNT : TWEEN_FRAME_COUNT - 1;
            const kind = motion ? "tween" : "tween-baked";
            return Array.from({ length: count }, (_, index) => ({ layer, frame: index + 1, kind, reason, detail }));
        });
    /**
     * Matches one recorded reason against a region's reason plus its detail.
     * @param expectedReason Base reason from the region.
     * @param detail Exact detail, or a RegExp for numeric fit values that differ per run.
     * @returns Predicate over a recorded reason.
     */
    const matches = (expectedReason, detail) => (reason) => {
        if (detail === undefined) {
            return reason === expectedReason;
        }
        const prefix = `${expectedReason};`;
        if (detail instanceof RegExp) {
            // Only reasons whose detail embeds fitted values (channels, frames) use a pattern.
            return reason.startsWith(prefix) && detail.test(reason.slice(prefix.length));
        }
        return reason === prefix + detail;
    };
    // A full reason is asserted: the ";detail" suffix names the group fallback cause and must not be dropped.
    const unmatched = diagnostics.map(({ frame, layer, kind, reason }) => ({
        frame,
        layer,
        kind,
        reason: String(reason ?? ""),
    }));
    const failures = [];
    for (const want of expected) {
        const index = unmatched.findIndex(
            ({ frame, layer, kind, reason }) =>
                frame === want.frame &&
                layer === want.layer &&
                kind === want.kind &&
                matches(want.reason, want.detail)(reason),
        );
        if (index < 0) {
            const text =
                want.detail instanceof RegExp
                    ? `${want.reason};${want.detail}`
                    : [want.reason, want.detail].filter(Boolean).join(";");
            failures.push(`missing ${want.layer}:${want.frame}:${want.kind}:${text}`);
            continue;
        }
        unmatched.splice(index, 1);
    }
    for (const { frame, layer, kind, reason } of unmatched) {
        failures.push(`unexpected ${layer}:${frame}:${kind}:${reason}`);
    }
    assert.deepEqual(failures, [], "exported diagnostics must match the fixture reasons");
}

/** Asserts each eligible rotating fixture exported exactly one vector group with its unwrapped rotation keys.
 * @param animation Exported Lottie document.
 * @param groupRotations Expected rotation keys per group: `{ start, end }` or `{ rotations }`.
 * @returns Nothing.
 */
export function assertGroupRotations(animation, groupRotations) {
    const groups = animation.layers.flatMap(({ shapes }) => shapes).filter(({ ty }) => ty === "gr");
    assert.equal(groups.length, groupRotations.length, "each eligible rotating fixture exports a vector group");
    const actual = groups.map((group) => {
        const groupTransform = group.it.find(({ ty }) => ty === "tr");
        assert.ok(groupTransform, "rotating tween group has a tr");
        const keyCount = groupTransform.r.k.length;
        for (const property of ["p", "r", "s"]) {
            assert.equal(groupTransform[property].k.length, keyCount, `${property} uses the span endpoint keys`);
        }
        return groupTransform.r.k.map(({ s }) => s[0]);
    });
    // 0.5 deg absorbs Animate's decomposed endpoints (authored 190 read back as 189.772, eased 60.18);
    // direction and turn mismatches differ by at least 360 deg.
    for (const expected of groupRotations) {
        const rotations = expected.rotations ?? [expected.start, expected.end];
        const matches = actual.filter(
            (values) =>
                values.length === rotations.length &&
                values.every((value, index) => Math.abs(value - rotations[index]) <= 0.5),
        );
        assert.equal(
            matches.length,
            1,
            expected.rotations
                ? `exactly one group carries rotation [${rotations.join(", ")}]`
                : `exactly one group carries unwrapped rotation ${rotations[0]} -> ${rotations[1]}`,
        );
    }
}

/** Asserts the compact Classic ease path exported two keys with the authored intermediate ease.
 * @param animation Exported Lottie document.
 * @param compactRegion Band whose shape path is the compact ease path.
 * @returns Nothing.
 */
export function assertCompactPath(animation, compactRegion) {
    const compactPath = animation.layers
        .map(({ shapes }) => shapes.find(({ ty }) => ty === "sh")?.ks.k)
        .find((keys) => keys?.[0]?.s?.[0]?.v?.every(([, y]) => y > compactRegion.top && y < compactRegion.bottom));
    assert.deepEqual(
        compactPath?.map(({ t }) => t),
        [0, TWEEN_FRAME_COUNT - 1],
        "compact path has two keys",
    );
    assert.equal(compactPath[0].o.y, 1 / 6, "intermediate Classic ease is exported");
}

/** Renders the exported tween animation and compares each frame with Animate's own PNG within ticket tolerance.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param animateFrames Animate reference PNG paths, one per tween frame.
 * @param tweenDir Tween evidence directory.
 * @param logPath Shared smoke log path.
 * @param regions Layer bands to compare.
 * @param clippedRotation Whether rotated shapes overflow their bands, which makes a clipped band unusable for rotation.
 * @param render Shared offline player and frame rendering helpers.
 * @returns Per-frame, per-region measurements.
 */
async function compareTweenRender(
    animation,
    playerBytes,
    browserPath,
    animateFrames,
    tweenDir,
    logPath,
    regions,
    clippedRotation,
    render,
) {
    await mkdir(join(tweenDir, "lottie-png"), { recursive: true });
    return render.withLottiePlayer(animation, playerBytes, browserPath, async (page) => {
        const records = [];
        for (let frame = 0; frame < TWEEN_FRAME_COUNT; frame++) {
            const rendered = await render.renderLottieFrame(page, frame);
            await writeFile(
                join(tweenDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(animateFrames[frame]));
            for (const region of regions) {
                const { top, bottom } = region;
                const record = buildTweenRecord(
                    frame,
                    region,
                    measureInk(expected, top, Math.min(bottom, expected.height)),
                    measureInk(rendered, top, Math.min(bottom, rendered.height)),
                );
                records.push(record);
                if (region.reason !== "motion-not-supported") {
                    await appendFile(logPath, `${JSON.stringify({ event: "tween-comparison", ...record })}\n`);
                }
            }
        }
        assertTweenComparison(records, regions, clippedRotation);
        return records;
    });
}

/** Runs the tween fixtures and compares Animate and Lottie frames.
 * @param options Tween fixture runner settings.
 * @param options.pathURI Exact disposable FLA URI.
 * @param options.tweenDir Directory for tween evidence.
 * @param options.logPath Shared smoke log path.
 * @param options.stage Stage dimensions and frame rate.
 * @param options.fixture Layer layout, specs and expectations for this document.
 * @param options.browserMetadata Pinned player bytes and browser path.
 * @param options.runValue Fixture JSFL runner.
 * @param options.runExportLottie Lottie tool handler.
 * @param options.requireToolSuccess MCP success assertion.
 * @param options.toolMessage MCP text reader.
 * @param options.captureAnimateFrames Animate PNG capture helper.
 * @param options.withLottiePlayer Shared offline Lottie player loader.
 * @param options.renderLottieFrame Shared Lottie frame renderer.
 */
export async function runTweenComparison({
    pathURI,
    tweenDir,
    logPath,
    stage,
    fixture,
    browserMetadata,
    runValue,
    runExportLottie,
    requireToolSuccess,
    toolMessage,
    captureAnimateFrames,
    withLottiePlayer,
    renderLottieFrame,
}) {
    const tempBefore = new Set(await readdir(await realpath(tmpdir())));
    const tweenReadback = await createTweenFixture(runValue, pathURI, stage, fixture);
    await writeFile(join(tweenDir, "tween-readback.tsv"), `${tweenReadback}\n`);
    assertTweenReadback(tweenReadback, fixture);
    const modifiedState = (await readTweenDocumentState(runValue, pathURI)).split("\t");
    assert.equal(modifiedState[1], "true", "the new tween fixture has unsaved edits");
    const exportArgs = { outputDir: join(tweenDir, "lottie"), endFrame: TWEEN_FRAME_COUNT };
    const refused = await runExportLottie(exportArgs);
    assert.equal(refused?.isError, true, "export_lottie refuses a tween span with unsaved edits");
    assert.match(toolMessage(refused), /unsaved edits.*save and run again/i);
    await saveTweenDocument(runValue, pathURI);
    const stateBefore = await readTweenDocumentState(runValue, pathURI);
    const tweenExport = requireToolSuccess(
        await runExportLottie(exportArgs),
        "export_lottie tween fixtures via execute_write",
    );
    assertTweenDiagnostics(tweenExport, fixture.regions);
    assert.equal(
        await readTweenDocumentState(runValue, pathURI),
        stateBefore,
        "export left the original document path, saved state, open document count and frame unchanged",
    );
    const leftovers = (await readdir(await realpath(tmpdir()))).filter(
        (name) => name.startsWith("lottie-export-") && !tempBefore.has(name),
    );
    assert.deepEqual(leftovers, [], "the disposable copy is deleted from the OS temp folder");
    const tweenAnimation = JSON.parse(await readFile(tweenExport.path, "utf8"));
    assertGroupRotations(tweenAnimation, fixture.groupRotations);
    const compactRegion = fixture.regions.find(({ compactPath }) => compactPath);
    if (compactRegion) {
        assertCompactPath(tweenAnimation, compactRegion);
    }
    await writeFile(join(tweenDir, "animation.json"), `${JSON.stringify(tweenAnimation, null, 2)}\n`);
    const tweenAnimateFrames = await captureAnimateFrames(pathURI, TWEEN_FRAME_COUNT, join(tweenDir, "animate-png"));
    const tweenComparison = await compareTweenRender(
        tweenAnimation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        tweenAnimateFrames,
        tweenDir,
        logPath,
        fixture.regions,
        fixture.clippedRotation,
        { withLottiePlayer, renderLottieFrame },
    );
    await writeFile(join(tweenDir, "tween-comparison.json"), `${JSON.stringify(tweenComparison, null, 2)}\n`);
}
