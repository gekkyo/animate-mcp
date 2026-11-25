// One group of tween smoke fixtures; fixtures.mjs merges them in authoring order.
import { expectedBaked, expectedColorEffect, TWEEN_FRAME_COUNT } from "./fixtures-shared.mjs";
export const INSTANCE_FIXTURES = {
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
    // Motion color effects, one band per effect. Readback (probe, OS temp motion-color-probe): a color
    // effect on the span-start element holds through every span frame, the terminal keyframe keeps its
    // own effect (or "none"), and the Motion XML owns the channel. The real export splits by effect:
    // tint and advanced spans carry a color channel that motionChannelsSupported rejects, so they stay
    // `tween/motion-not-supported`; a brightness span's channel passes that allowlist, so sampling runs
    // and extraction rejects the sampled pose to `color-effect`. A hold brightness span leaves its
    // terminal keyframe plain, and that one frame is exported (the single exported layer) while its
    // other frames are omitted. The split is pinned as observed; why tint and advanced channels are
    // rejected while brightness is not was not isolated in real Animate.
    "motion-colors": {
        stageHeight: 470,
        specs: [],
        regions: [
            // A hold effect: the terminal keyframe is plain, so the span is omitted whole.
            {
                layer: "smoke_motion_tint_hold",
                top: 0,
                bottom: 70,
                type: "motion object",
                reason: "motion-not-supported",
            },
            // A hold brightness span passes the channel allowlist, so its sampled pose reports the
            // bake and its non-terminal frames are omitted as a color effect; the terminal frame's
            // plain keyframe still exports content.
            {
                layer: "smoke_motion_brightness_hold",
                top: 70,
                bottom: 140,
                type: "motion object",
                reason: "color-effect",
                omittedFrames: Array.from({ length: TWEEN_FRAME_COUNT - 1 }, (_, frame) => frame),
                expectedDiagnostics: [
                    ...expectedBaked(
                        Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => frame),
                        "motion",
                    ),
                    ...expectedColorEffect(Array.from({ length: TWEEN_FRAME_COUNT - 1 }, (_, frame) => frame)),
                ],
            },
            {
                layer: "smoke_motion_advanced_hold",
                top: 140,
                bottom: 210,
                type: "motion object",
                reason: "motion-not-supported",
            },
            // A changed tint effect is still rejected by the channel allowlist before the element's
            // color mode is read, so the whole span keeps the Motion omission.
            {
                layer: "smoke_motion_tint_change",
                top: 210,
                bottom: 280,
                type: "motion object",
                reason: "motion-not-supported",
            },
            {
                layer: "smoke_motion_brightness_change",
                top: 280,
                bottom: 350,
                type: "motion object",
                reason: "color-effect",
                omittedFrames: Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => frame),
                expectedDiagnostics: [
                    ...expectedBaked(
                        Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => frame),
                        "motion",
                    ),
                    ...expectedColorEffect(Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => frame)),
                ],
            },
            // Advanced channels are unsupported in every authoring shape probed.
            {
                layer: "smoke_motion_advanced_change",
                top: 350,
                bottom: 420,
                type: "motion object",
                reason: "motion-not-supported",
            },
        ],
        motionColorEffects: true,
        expectLayers: 1,
        groupRotations: [],
        includeShapeMotion: false,
    },
    // A Motion inside a Graphic symbol moves its nested box across the symbol origin: the sampled
    // frames reach local x = -30 while the span-start element matrix stays at +40. The precomp
    // viewport must cover the sampled hull, or the frames drawn left of local zero are clipped away.
    "motion-bounds": {
        stageHeight: 160,
        specs: [],
        regions: [
            {
                layer: "smoke_motion_bounds",
                top: 0,
                bottom: 160,
                type: "motion object",
                reason: "motion",
                // The sampled span lives in the host definition and reports that inner layer name.
                diagnosticLayer: "BoundsInner",
                readback: {
                    startType: "motion object",
                    duration: 10,
                    middleType: "motion object",
                    middleStart: 0,
                    endType: "motion object",
                },
            },
        ],
        motionBounds: { asset: "comp_motion_bounds_host" },
        groupRotations: [],
    },
};
