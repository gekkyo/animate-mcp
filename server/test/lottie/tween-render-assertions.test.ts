import assert from "node:assert/strict";
import { test } from "node:test";
import { WIDTH } from "../../verification/smoke/lib/lottie/render/fixtures.mjs";
import {
    assertAlphaCurve,
    assertAlphaHoldKeys,
    assertCompactPath,
    assertGroupRotations,
    assertMotionTransformCurve,
    assertTweenComparison,
    assertTweenDiagnostics,
    assertTweenReadback,
    authorsTween,
    buildTweenRecord,
    type InkMeasurement,
} from "../../verification/smoke/lib/lottie/tween/assertions.mjs";
import {
    buildTweenFixtureCode,
    TWEEN_FIXTURES,
    TWEEN_FRAME_COUNT,
    type TweenFixture,
    type TweenRegion,
    tweenKeysForExport,
} from "../../verification/smoke/lib/lottie/tween/fixtures.mjs";

/** Builds a synthetic ink measurement inside a 100-150 band.
 * @param overrides Fields to replace.
 * @returns Ink measurement.
 */
const ink = (overrides: Partial<InkMeasurement> = {}): InkMeasurement => ({
    area: 800,
    cx: 100,
    cy: 125,
    maxInk: 1,
    orientation: 0,
    topRow: 110,
    bottomRow: 140,
    ...overrides,
});

/** Builds a rotating band region.
 * @param overrides Fields to replace.
 * @returns Band region.
 */
const region = (overrides: Partial<TweenRegion> = {}): TweenRegion => ({
    layer: "smoke_tween",
    top: 100,
    bottom: 150,
    type: "motion",
    reason: "group",
    checkRotation: true,
    minRotationChecks: 1,
    ...overrides,
});

/** Builds a Lottie animation with one rotating vector group per rotation pair.
 * @param rotations Group rotation endpoints.
 * @returns Minimal Lottie document.
 */
function animation(rotations: Array<{ start: number; end: number }>) {
    return {
        layers: [
            {
                shapes: rotations.map(({ start, end }) => ({
                    ty: "gr",
                    it: [
                        { ty: "tr", p: { k: [{}, {}] }, r: { k: [{ s: [start] }, { s: [end] }] }, s: { k: [{}, {}] } },
                    ],
                })),
            },
        ],
    };
}

/** Builds a Lottie animation whose one group carries the given rotation keys.
 * @param rotations Rotation key values in degrees.
 * @returns Minimal Lottie document.
 */
function rotationAxis(rotations: number[]) {
    const keys = rotations.map((value, index) => ({ t: index, s: [value] }));
    return {
        layers: [
            {
                shapes: [
                    {
                        ty: "gr",
                        it: [
                            {
                                ty: "tr",
                                p: { k: keys.map(({ t }) => ({ t, s: [0, 0] })) },
                                r: { k: keys },
                                s: { k: keys.map(({ t }) => ({ t, s: [100, 100] })) },
                            },
                        ],
                    },
                ],
            },
        ],
    };
}

test("group rotation matcher tolerates the decomposed endpoint and consumes duplicates", () => {
    const expected = { start: 170, end: 190 };
    assertGroupRotations(animation([{ start: 170, end: 189.772 }]), [expected]);
    // Two layers may rotate identically; each expectation consumes one transform.
    assertGroupRotations(
        animation([
            { start: 170, end: 189.772 },
            { start: 170, end: 189.9 },
        ]),
        [expected, expected],
    );
    assert.throws(
        () => assertGroupRotations(animation([{ start: 170, end: 189.772 }]), [expected, expected]),
        /exports one transform|exactly one group carries unwrapped rotation 170 -> 190/,
    );
    assert.throws(() => assertGroupRotations(animation([{ start: 170, end: 190 + 360 }]), [expected]), /exactly one/);
    assert.throws(() => assertGroupRotations(animation([{ start: 170, end: 190 }]), []), /exports one transform/);
});

test("group rotation matcher accepts merged multi-span keys", () => {
    assertGroupRotations(rotationAxis([0, 40, 100, 130]), [{ rotations: [0, 40, 100, 130] }]);
    assert.throws(
        () => assertGroupRotations(rotationAxis([0, 40, 100, 130]), [{ rotations: [0, 40, 100] }]),
        /exactly one group carries rotation/,
    );
    // A four-key merged group must not satisfy a two-endpoint expectation.
    assert.throws(
        () => assertGroupRotations(rotationAxis([0, 40, 100, 130]), [{ start: 0, end: 130 }]),
        /exactly one group carries unwrapped rotation 0 -> 130/,
    );
});

/** Builds a Lottie animation whose one precomp layer carries the given rotation keys.
 * @param rotations Rotation key values in degrees.
 * @returns Minimal Lottie document.
 */
function instanceRotationAxis(rotations: number[]) {
    const keys = rotations.map((value, index) => ({ t: index, s: [value] }));
    return {
        layers: [
            {
                ty: 0,
                ks: {
                    r: { a: 1, k: keys },
                    p: { a: 1, k: keys.map(({ t }) => ({ t, s: [0, 0] })) },
                    s: { a: 1, k: keys.map(({ t }) => ({ t, s: [100, 100] })) },
                },
            },
        ],
    };
}

test("group rotation matcher ignores a non-rotating instance transform", () => {
    // A non-rotating span on a nested Graphic keys the precomp layer with a constant rotation;
    // only a transform whose rotation changes is a group rotation.
    assertGroupRotations(instanceRotationAxis([20, 20]), []);
    assertGroupRotations(instanceRotationAxis([20, 90]), [{ start: 20, end: 90 }]);
});

test("multi-span readback and span-only diagnostics use the region overrides", () => {
    const fixture: TweenFixture = {
        stageHeight: 400,
        specs: [{ layer: "smoke_spans", startRotation: 0 }],
        regions: [
            region({
                layer: "smoke_spans",
                reason: "classic",
                detail: "group=hold:gap@5",
                checkRotation: false,
                diagnosticFrames: [0, 1, 7],
                readback: { startType: "motion", duration: 4, middleStart: 5, endType: "none" },
            }),
        ],
        groupRotations: [],
        includeShapeMotion: false,
    };
    assertTweenReadback("tween\tsmoke_spans\tmotion\t4\tnone\t5\t40\t1\tnone\t\t\t0\n", fixture);
    assert.throws(
        () => assertTweenReadback("tween\tsmoke_spans\tmotion\t5\tnone\t5\t40\t1\tnone\t\t\t0\n", fixture),
        /smoke_spans duration/,
    );
    const diagnostics = [1, 2, 8].map((frame) => ({
        frame,
        layer: "smoke_spans",
        kind: "tween-baked",
        // The layer-scoped group detail is part of the expected reason, not a suffix to drop.
        reason: "classic;group=hold:gap@5",
    }));
    assertTweenDiagnostics({ frameCount: 11, diagnostics }, fixture.regions);
    assert.throws(
        () => assertTweenDiagnostics({ frameCount: 11, diagnostics: diagnostics.slice(0, 2) }, fixture.regions),
        /missing smoke_spans:8:tween-baked/,
    );
    // A different held frame is a different diagnostic, even when the base reason matches.
    assert.throws(
        () =>
            assertTweenDiagnostics(
                {
                    frameCount: 11,
                    diagnostics: diagnostics.map((entry) => ({ ...entry, reason: "classic;group=hold:gap@4" })),
                },
                fixture.regions,
            ),
        /missing smoke_spans:1:tween-baked:classic;group=hold:gap@5/,
    );
});

test("comparison accepts matching inks and fails on position outside tolerance", () => {
    const records = [buildTweenRecord(0, region(), ink(), ink({ cx: 100.2 }))];
    assertTweenComparison(records, [region()], false);
    assert.throws(
        () => assertTweenComparison([buildTweenRecord(0, region(), ink(), ink({ cx: 101 }))], [region()], false),
        /centroid differs/,
    );
});

test("clipped band skips the rotation guard while the ink touches the band edge", () => {
    const clipped = region({ minRotationChecks: 0 });
    const rotated = buildTweenRecord(0, clipped, ink({ topRow: 100 }), ink({ orientation: 3 }));
    assertTweenComparison([rotated], [clipped], true);
    assert.throws(() => assertTweenComparison([rotated], [clipped], false), /rotation differs by 3 degrees/);
    // Ink inside the band still asserts rotation even when the fixture is clipped.
    assert.throws(
        () => assertTweenComparison([buildTweenRecord(0, clipped, ink(), ink({ orientation: 3 }))], [clipped], true),
        /rotation differs by 3 degrees/,
    );
});

test("a sliver frame asserts presence and area agreement instead of scale", () => {
    const sliver = region({ sliverFrames: [0], checkRotation: false, minRotationChecks: 0 });
    const animate = ink({ area: 300 });
    const lottie = ink({ area: 290 });
    // The thin frame's area-derived scale is 1.7 % off, past the normal 1 % guard.
    assertTweenComparison([buildTweenRecord(0, sliver, animate, lottie)], [sliver], false);
    // A sliver whose area differs by more than 10 % still fails.
    assert.throws(
        () => assertTweenComparison([buildTweenRecord(0, sliver, animate, ink({ area: 200 }))], [sliver], false),
        /sliver area differs/,
    );
    // Without the option the same frame fails the scale guard, so the relaxation is needed by its region.
    assert.throws(
        () =>
            assertTweenComparison(
                [buildTweenRecord(0, region({ checkRotation: false, minRotationChecks: 0 }), animate, lottie)],
                [region({ checkRotation: false, minRotationChecks: 0 })],
                false,
            ),
        /scale differs/,
    );
});

test("the alpha curve guard rejects a per-frame hold-key bake", () => {
    const curve = {
        layers: [
            {
                ks: {
                    o: {
                        a: 1,
                        k: [
                            { t: 0, s: [100], e: [70], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
                            { t: 10, s: [70] },
                        ],
                    },
                },
            },
        ],
    };
    assertAlphaCurve(curve, region({ alphaCurve: true }));
    const bake = {
        layers: [
            {
                ks: {
                    o: {
                        a: 1,
                        k: Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => ({
                            t: frame,
                            s: [100 - frame],
                            h: 1,
                        })),
                    },
                },
            },
        ],
    };
    assert.throws(() => assertAlphaCurve(bake, region({ alphaCurve: true })), /Bézier handles/);
    assert.throws(() => assertAlphaCurve({ layers: [] }, region({ alphaCurve: true })), /animated layer opacity/);
});

test("the Classic alpha hold-key guard rejects curves and frame gaps", () => {
    const hold = {
        layers: [
            {
                ks: {
                    o: {
                        a: 1,
                        k: Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => ({
                            t: frame,
                            s: [100 - frame * 7.5],
                            h: 1,
                        })),
                    },
                },
            },
        ],
    };
    assertAlphaHoldKeys(hold, [region({ alphaHoldKeys: true, alphaFrameKeys: true })]);
    const curve = {
        layers: [
            {
                ks: {
                    o: {
                        a: 1,
                        k: [
                            { t: 0, s: [100], e: [25], o: { x: 0.2, y: 0.1 }, i: { x: 0.8, y: 0.9 } },
                            { t: 10, s: [25] },
                        ],
                    },
                },
            },
        ],
    };
    assert.throws(() => assertAlphaHoldKeys(curve, [region({ alphaHoldKeys: true })]), /hold keys/);
    const gap = {
        layers: [
            {
                ks: {
                    o: {
                        a: 1,
                        k: [
                            { t: 0, s: [100], h: 1 },
                            { t: 10, s: [25], h: 1 },
                        ],
                    },
                },
            },
        ],
    };
    assert.throws(
        () => assertAlphaHoldKeys(gap, [region({ alphaHoldKeys: true, alphaFrameKeys: true })]),
        /every frame/,
    );
    assert.throws(
        () => assertAlphaHoldKeys(hold, [region({ alphaHoldKeys: true }), region({ alphaHoldKeys: true })]),
        /one animated opacity layer/,
    );
});

test("the Classic alpha hold-key guard matches lead, tail and later static keys", () => {
    /** Builds one exported instance layer's opacity holds.
     * @param pairs Frame and opacity percent of each explicit key.
     * @returns Lottie layer stub.
     */
    const layer = (pairs: Array<[number, number]>) => ({
        ks: { o: { a: 1, k: pairs.map(([frame, value]) => ({ t: frame, s: [value], h: 1 })) } },
    });
    // Frame 9 is the span terminal (25); frame 10 is the static key after the span.
    const tail = layer([
        [0, 100],
        [1, 92],
        [2, 83],
        [3, 75],
        [4, 67],
        [5, 58],
        [6, 50],
        [7, 42],
        [8, 33],
        [9, 25],
        [10, 40],
    ]);
    // Frames 0-1 are the lead hold 40, the span runs 2..9, and 10 is the tail static key. Frame 1
    // has no key of its own: the key at 0 holds it, so the check reads the value at the frame.
    const lead = layer([
        [0, 40],
        [2, 100],
        [3, 89],
        [4, 79],
        [5, 68],
        [6, 57],
        [7, 46],
        [8, 36],
        [9, 25],
        [10, 40],
    ]);
    const regions = [
        region({
            alphaHoldKeys: true,
            alphaKeyAt: [
                { frame: 0, value: 100 },
                { frame: 9, value: 25 },
                { frame: 10, value: 40 },
            ],
        }),
        region({
            alphaHoldKeys: true,
            alphaKeyAt: [
                { frame: 0, value: 40 },
                { frame: 1, value: 40 },
                { frame: 2, value: 100 },
                { frame: 9, value: 25 },
                { frame: 10, value: 40 },
            ],
        }),
    ];
    assertAlphaHoldKeys({ layers: [tail, lead] }, regions);
    assert.throws(() => assertAlphaHoldKeys({ layers: [tail, tail] }, regions), /match exactly one/);
    assert.throws(
        () =>
            assertAlphaHoldKeys({ layers: [tail, lead] }, [
                regions[0],
                region({ alphaHoldKeys: true, alphaKeyAt: [{ frame: 10, value: 60 }] }),
            ]),
        /match exactly one/,
    );
});

test("the Motion transform guard rejects a per-frame hold-key bake", () => {
    const curveKeys = [
        { t: 0, s: [140, 110, 0], o: { x: 0.1, y: 0.25 }, i: { x: 0, y: 0 } },
        { t: 5, s: [240, 117, 0], o: { x: 0.1, y: 0.9 }, i: { x: 0.9, y: 0.55 } },
        { t: 10, s: [340, 160, 0] },
    ];
    const curve = {
        layers: [
            {
                refId: "comp_tween_motion_curve",
                ks: {
                    a: { k: [20, 10, 0] },
                    p: { k: curveKeys },
                    r: {
                        k: [
                            { t: 0, s: [0], o: { x: 0.1, y: 0.25 }, i: { x: 0, y: 0 } },
                            { t: 5, s: [14], o: { x: 0.1, y: 0.9 }, i: { x: 0.9, y: 0.55 } },
                            { t: 10, s: [20] },
                        ],
                    },
                    s: {
                        k: [
                            {
                                t: 0,
                                s: [100, 100, 100],
                                o: { x: 0.1, y: 0.25 },
                                i: { x: 0, y: 0 },
                            },
                            {
                                t: 5,
                                s: [112, 112, 100],
                                o: { x: 0.1, y: 0.9 },
                                i: { x: 0.9, y: 0.55 },
                            },
                            { t: 10, s: [120, 120, 100] },
                        ],
                    },
                },
            },
        ],
    };
    assertMotionTransformCurve(curve, region({ transformCurve: true }));
    const bake = {
        layers: [
            {
                refId: "comp_tween_motion_curve",
                ks: {
                    a: { k: [20, 10, 0] },
                    p: {
                        k: Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => ({
                            t: frame,
                            s: [100 + frame, 110, 0],
                            h: 1,
                        })),
                    },
                    r: { k: [{ t: 0, s: [0], h: 1 }] },
                    s: { k: [{ t: 0, s: [100, 100, 100], h: 1 }] },
                },
            },
        ],
    };
    assert.throws(() => assertMotionTransformCurve(bake, region({ transformCurve: true })), /Bézier handles/);
    assert.throws(() => assertMotionTransformCurve({ layers: [] }, region({ transformCurve: true })), /precomp layer/);
});

test("an alpha tolerance override accepts a known Animate alpha offset", () => {
    const animate = ink({ area: 400, maxInk: 0.5 });
    const lottie = ink({ area: 412, maxInk: 0.515 });
    const strict = region({ checkRotation: false, minRotationChecks: 0 });
    assert.throws(
        () => assertTweenComparison([buildTweenRecord(0, strict, animate, lottie)], [strict], false),
        /opacity differs by 0.015/,
    );
    const tolerant = region({ checkRotation: false, minRotationChecks: 0, alphaTolerance: 0.02 });
    assertTweenComparison([buildTweenRecord(0, tolerant, animate, lottie)], [tolerant], false);
});

test("rotation checked on fewer frames than minRotationChecks fails", () => {
    const clipped = region();
    const records = [buildTweenRecord(0, clipped, ink({ topRow: 100 }), ink())];
    assert.throws(
        () => assertTweenComparison(records, [clipped], true),
        /checked on 0 of 11 frames, expected at least 1/,
    );
});

test("tween readback accepts the authored rotation mode and rejects another one", () => {
    const fixture = {
        stageHeight: 400,
        specs: [{ layer: "smoke_tween", rotateMode: "clockwise", times: 1 }],
        regions: [region({ type: "motion", reason: "group" })],
        groupRotations: [],
        includeShapeMotion: false,
    };
    assertTweenReadback("tween\tsmoke_tween\tmotion\t10\tmotion\t0\t0\t1\tnone\tclockwise\t1\t\n", fixture);
    assert.throws(
        () =>
            assertTweenReadback(
                "tween\tsmoke_tween\tmotion\t10\tmotion\t0\t0\t1\tnone\tcounter-clockwise\t1\t\n",
                fixture,
            ),
        /reads back its authored rotation mode/,
    );
});

test("diagnostics accept the recorded export and reject a changed reason", () => {
    const regions = [
        region({ reason: "group", checkRotation: false }),
        region({ layer: "smoke_motion", reason: "motion-not-supported", checkRotation: false }),
    ];
    const motionFrames = Array.from({ length: 11 }, (_, index) => ({
        frame: index + 1,
        layer: "smoke_motion",
        kind: "tween",
        reason: "motion-not-supported",
    }));
    assertTweenDiagnostics({ frameCount: 11, diagnostics: motionFrames }, regions);
    assert.throws(
        () =>
            assertTweenDiagnostics(
                { frameCount: 11, diagnostics: [{ ...motionFrames[0], reason: "group" }, ...motionFrames.slice(1)] },
                regions,
            ),
        /must match the fixture reasons/,
    );
    assert.throws(() => assertTweenDiagnostics({ frameCount: 12, diagnostics: motionFrames }, regions));
});

test("diagnostics assert the full detail and the numeric group-fit pattern", () => {
    // A negative group fallback: the detail names the fallback cause exactly.
    const itemRegions = [
        region({ reason: "classic", detail: "group=item", checkRotation: false, diagnosticFrames: [0] }),
    ];
    const itemFrames = [{ frame: 1, layer: "smoke_tween", kind: "tween-baked", reason: "classic;group=item" }];
    assertTweenDiagnostics({ frameCount: 11, diagnostics: itemFrames }, itemRegions);
    assert.throws(
        () =>
            assertTweenDiagnostics(
                { frameCount: 11, diagnostics: [{ ...itemFrames[0], reason: "classic;group=span-count:1/2" }] },
                itemRegions,
            ),
        /missing smoke_tween:1:tween-baked:classic;group=item/,
    );
    // Rotation-mode is a plain reason: a new detail must not be silently ignored.
    const rotationRegions = [region({ reason: "rotation-mode", checkRotation: false, diagnosticFrames: [1] })];
    assertTweenDiagnostics(
        {
            frameCount: 11,
            diagnostics: [{ frame: 2, layer: "smoke_tween", kind: "tween-baked", reason: "rotation-mode" }],
        },
        rotationRegions,
    );
    assert.throws(
        () =>
            assertTweenDiagnostics(
                {
                    frameCount: 11,
                    diagnostics: [
                        { frame: 2, layer: "smoke_tween", kind: "tween-baked", reason: "rotation-mode;group=item" },
                    ],
                },
                rotationRegions,
            ),
        /unexpected smoke_tween:2:tween-baked:rotation-mode;group=item/,
    );
    // A group-out-of-tolerance detail carries fitted values, so the fixture pins the failing channel.
    const fitRegions = [
        region({
            reason: "group-out-of-tolerance",
            detail: /^channels=rotation:[^>]+>1@frame\d+:/,
            checkRotation: false,
            diagnosticFrames: [2],
        }),
    ];
    const fitFrame = {
        frame: 3,
        layer: "smoke_tween",
        kind: "tween-baked",
        reason: "group-out-of-tolerance;channels=rotation:143.9>1@frame2:candidate=1,2:ease=0",
    };
    assertTweenDiagnostics({ frameCount: 11, diagnostics: [fitFrame] }, fitRegions);
    assert.throws(
        () =>
            assertTweenDiagnostics(
                {
                    frameCount: 11,
                    diagnostics: [
                        {
                            ...fitFrame,
                            reason: "group-out-of-tolerance;channels=position:0.2>0.5@frame2:candidate=1,2",
                        },
                    ],
                },
                fitRegions,
            ),
        /missing smoke_tween:3:tween-baked:group-out-of-tolerance/,
    );
    // The compact Classic path exports no diagnostic, so its region expects none.
    const compactRegions = [region({ reason: "bezier", checkRotation: false })];
    assertTweenDiagnostics({ frameCount: 11, diagnostics: [] }, compactRegions);
    assert.throws(
        () =>
            assertTweenDiagnostics(
                {
                    frameCount: 11,
                    diagnostics: [{ frame: 1, layer: "smoke_tween", kind: "tween-baked", reason: "classic" }],
                },
                compactRegions,
            ),
        /unexpected smoke_tween:1:tween-baked:classic/,
    );
});

test("compact path assertion requires two keys with the authored intermediate ease", () => {
    const compact = TWEEN_FIXTURES["classic-mix"].regions.find(({ compactPath }) => compactPath);
    assert.ok(compact, "classic-mix keeps its compact Classic ease band");
    /** Builds an animation whose compact path keys carry the given intermediate ease.
     * @param easeY Intermediate ease exponent.
     * @returns Minimal Lottie document.
     */
    const path = (easeY: number) => ({
        layers: [
            {
                shapes: [
                    {
                        ty: "sh",
                        ks: {
                            k: [
                                { t: 0, o: { y: easeY }, s: [{ v: [[0, 300]] }] },
                                { t: 10, s: [{ v: [[10, 310]] }] },
                            ],
                        },
                    },
                ],
            },
        ],
    });
    assertCompactPath(path(1 / 6), compact);
    assert.throws(() => assertCompactPath(path(0.5), compact), /intermediate Classic ease/);
    // A precomp layer carries no root shape, so a compact band that became an instance row fails here.
    assert.throws(
        () => assertCompactPath({ layers: [{ shapes: [] }] }, compact),
        /exports a root shape path instead of an instance row/,
    );
});

test("readbackTimes replaces the authored turn count in the readback assertion", () => {
    const fixture = {
        stageHeight: 400,
        specs: [{ layer: "smoke_tween", rotateMode: "clockwise", times: 1.5, readbackTimes: 2 }],
        regions: [region({ type: "motion", reason: "group" })],
        groupRotations: [],
        includeShapeMotion: false,
    };
    assertTweenReadback("tween\tsmoke_tween\tmotion\t10\tmotion\t0\t0\t1\tnone\tclockwise\t2\t\n", fixture);
    assert.throws(
        () => assertTweenReadback("tween\tsmoke_tween\tmotion\t10\tmotion\t0\t0\t1\tnone\tclockwise\t1.5\t\n", fixture),
        /reads back/,
    );
});

test("multi-span keyframes always reach the last exported frame", () => {
    // A span spec that stops early gets a closing keyframe so the layer exposes frames[10].
    assert.deepEqual(
        tweenKeysForExport({
            layer: "short",
            spans: [{ start: 3, end: 8, ease: 0 }],
            keys: [{ frame: 3 }, { frame: 8, rotation: 100 }],
        }).map(({ frame }) => frame),
        [3, 8, 10],
    );
    // A spec that already ends at the last frame keeps its authored keys.
    assert.deepEqual(
        tweenKeysForExport({
            layer: "full",
            spans: [{ start: 0, end: 10, ease: 0 }],
            keys: [{ frame: 10, rotation: 20 }],
        }).map(({ frame }) => frame),
        [10],
    );
    // The legacy single-span path inserts frame 10 itself, so it keeps no key list.
    assert.deepEqual(tweenKeysForExport({ layer: "legacy" }), []);
    for (const [name, fixture] of Object.entries(TWEEN_FIXTURES)) {
        for (const spec of fixture.specs) {
            if (!spec.spans) {
                continue;
            }
            assert.equal(
                tweenKeysForExport(spec).at(-1)?.frame,
                TWEEN_FRAME_COUNT - 1,
                `${name}/${spec.layer} authors the last exported frame`,
            );
        }
    }
});

test("generated fixture JSFL parses for every tween fixture", () => {
    for (const [name, fixture] of Object.entries(TWEEN_FIXTURES)) {
        const code = buildTweenFixtureCode(
            "file:///fixture.fla",
            { width: 550, height: fixture.stageHeight, frameRate: 24 },
            fixture,
        );
        assert.doesNotThrow(() => new Function(code), `${name} fixture JSFL parses`);
    }
});

/**
 * Synthesizes the export diagnostics a fixture's explicit expectations describe.
 * @param fixture Fixture with explicit per-frame diagnostics.
 * @returns Protocol-shaped diagnostics (one-based frames, omitted color-effect reason).
 */
function synthesizedDiagnostics(fixture: TweenFixture) {
    return fixture.regions.flatMap((region) => {
        // A motion-not-supported region derives its omission from the reason (assertTweenDiagnostics
        // does the same) unless it states an explicit per-frame list.
        const entries =
            region.expectedDiagnostics ??
            (region.reason === "motion-not-supported"
                ? Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => ({
                      frame,
                      kind: "tween",
                      reason: "motion-not-supported",
                      detail: undefined,
                  }))
                : []);
        return entries.map(({ frame, kind = "tween-baked", reason, detail }) => ({
            frame: frame + 1,
            layer: region.layer,
            kind,
            ...(reason ? { reason: detail === undefined ? reason : `${reason};${detail}` } : {}),
        }));
    });
}

test("group fallback fixtures assert exact reasons, content and readback", () => {
    const fixture = TWEEN_FIXTURES["group-fallbacks"];
    assert.deepEqual(
        fixture.regions.map(({ layer }) => layer),
        [
            "smoke_tween_drift",
            "smoke_tween_geometry",
            "smoke_tween_item",
            "smoke_tween_span_count",
            "smoke_tween_nested_static",
        ],
    );
    assert.equal(fixture.specs[0].layer, "smoke_tween_drift", "the grouped layer is the base layer");
    // The cover must follow the grouped layer: later specs are added above it, and the exporter
    // processes top layers first, so only an above cover moves the grouped layer's shape slot.
    const cover = fixture.specs.find(({ layer }) => layer === "smoke_drift_cover");
    assert.ok(cover?.static && cover.noReadback, "the late cover adds no readback row");
    assert.equal(cover.startFrame, 2);
    assert.ok(fixture.specs.indexOf(cover) > 0, "the cover is authored above the grouped layer");
    assert.equal(
        fixture.regions.length,
        fixture.specs.filter((spec) => !spec.noReadback).length,
        "every exported tween layer states one readback row",
    );
    assert.ok(
        fixture.regions.every(
            (region) =>
                region.readback ||
                region.layer === "smoke_tween_drift" ||
                region.layer === "smoke_tween_geometry" ||
                region.layer === "smoke_tween_nested_static",
        ),
        "partial and mixed layers state their readback overrides",
    );
    // The pair symbol must expose two symbol layers, not one shape with two interior contours.
    assert.ok(
        fixture.regions
            .find(({ layer }) => layer === "smoke_tween_geometry")
            ?.expectedDiagnostics?.every(({ kind }) => kind === undefined || kind === "tween-baked") ?? true,
        "the geometry layer has no multiple-contours diagnostic",
    );
    assert.deepEqual(fixture.groupRotations, [
        { start: 0, end: 60 },
        { start: 0, end: 15 },
        { start: 0, end: 45 },
    ]);
    const diagnostics = synthesizedDiagnostics(fixture);
    assertTweenDiagnostics({ frameCount: TWEEN_FRAME_COUNT, diagnostics }, fixture.regions);
    // The cover's blank lead frames reserve its sibling slot, so the drift span groups instead of
    // baking with a slot-drift fallback.
    const drift = fixture.regions.find(({ layer }) => layer === "smoke_tween_drift");
    assert.equal(drift?.reason, "group");
    assert.equal(drift?.expectedDiagnostics, undefined);
    // The mixed span-count layer states both causes: candidate shortfall and the rotation-mode span.
    const spanCount = fixture.regions.find(({ layer }) => layer === "smoke_tween_span_count");
    assert.ok(spanCount?.expectedDiagnostics);
    assert.deepEqual(
        [...new Set(spanCount.expectedDiagnostics.map(({ reason }) => reason))],
        ["classic", "rotation-mode"],
    );
    // Dropping the exact fallback detail is a failure, not a normalized match.
    const wrongDetail = diagnostics.map((entry) =>
        entry.layer === "smoke_tween_item" ? { ...entry, reason: "classic;group=slot-geometry" } : entry,
    );
    assert.throws(
        () => assertTweenDiagnostics({ frameCount: TWEEN_FRAME_COUNT, diagnostics: wrongDetail }, fixture.regions),
        /missing smoke_tween_item:1:tween-baked:classic;group=item/,
    );
    const missingItem = diagnostics.filter((entry) => !(entry.layer === "smoke_tween_item" && entry.frame === 5));
    assert.throws(
        () => assertTweenDiagnostics({ frameCount: TWEEN_FRAME_COUNT, diagnostics: missingItem }, fixture.regions),
        /missing smoke_tween_item:5:tween-baked:classic;group=item/,
    );
});

test("motion color fixture pins each effect's export outcome and emits no row", () => {
    const fixture = TWEEN_FIXTURES["motion-colors"];
    assert.equal(fixture.motionColorEffects, true);
    assert.equal(fixture.expectLayers, 1, "only the hold brightness terminal frame exports content");
    assert.equal(
        authorsTween(fixture),
        false,
        "the fixture authors no baked span; its Motion-only export still takes the copy",
    );
    assert.equal(fixture.regions.length, 6, "one band per effect and authoring shape");
    assert.deepEqual(
        fixture.regions.map(({ layer, reason }) => [layer, reason]),
        [
            ["smoke_motion_tint_hold", "motion-not-supported"],
            ["smoke_motion_brightness_hold", "color-effect"],
            ["smoke_motion_advanced_hold", "motion-not-supported"],
            ["smoke_motion_tint_change", "motion-not-supported"],
            ["smoke_motion_brightness_change", "color-effect"],
            ["smoke_motion_advanced_change", "motion-not-supported"],
        ],
    );
    const diagnostics = synthesizedDiagnostics(fixture);
    assertTweenDiagnostics({ frameCount: TWEEN_FRAME_COUNT, diagnostics }, fixture.regions);
    // A brightness span reports its sampled pose and the color-effect omission; the hold band omits
    // every frame but its terminal frame, which exports content.
    const brightnessHold = fixture.regions.find((entry) => entry.layer === "smoke_motion_brightness_hold");
    const holdKinds = (brightnessHold?.expectedDiagnostics ?? []).map(({ kind }) => kind ?? "tween-baked");
    assert.equal(holdKinds.filter((kind) => kind === "color-effect").length, TWEEN_FRAME_COUNT - 1);
    assert.deepEqual(
        brightnessHold?.omittedFrames,
        Array.from({ length: TWEEN_FRAME_COUNT - 1 }, (_, frame) => frame),
    );
    for (const layer of ["smoke_motion_brightness_hold", "smoke_motion_brightness_change"]) {
        const region = fixture.regions.find((entry) => entry.layer === layer);
        const kinds = new Set((region?.expectedDiagnostics ?? []).map(({ kind }) => kind ?? "tween-baked"));
        assert.deepEqual([...kinds].sort(), ["color-effect", "tween-baked"], layer);
    }
    for (const layer of [
        "smoke_motion_tint_hold",
        "smoke_motion_tint_change",
        "smoke_motion_advanced_hold",
        "smoke_motion_advanced_change",
    ]) {
        const region = fixture.regions.find((entry) => entry.layer === layer);
        assert.equal(region?.expectedDiagnostics, undefined, `${layer} derives its Motion omission`);
    }
    // Dropping the color-effect entry from a change band is a failure, not a normalized match.
    const missingColor = diagnostics.filter(
        (entry) => !(entry.layer === "smoke_motion_brightness_change" && entry.kind === "color-effect"),
    );
    assert.throws(
        () => assertTweenDiagnostics({ frameCount: TWEEN_FRAME_COUNT, diagnostics: missingColor }, fixture.regions),
        /missing smoke_motion_brightness_change:1:color-effect:/,
    );
    const code = buildTweenFixtureCode(
        "file:///fixture.fla",
        { width: 550, height: fixture.stageHeight, frameRate: 24 },
        fixture,
    );
    for (const layer of fixture.regions.map(({ layer }) => layer)) {
        assert.ok(code.includes(layer), `${layer} is authored by the color builder`);
    }
});

test("group hold fixtures keep content while color effects omit only their exposure", () => {
    // CODING_STANDARDS §25: the authored within-tolerance band adds coverage rather than relaxing
    // an assertion; a filtered replay is not evidence and strict replay fails on its skips.
    const fixture = TWEEN_FIXTURES["group-holds"];
    assert.equal(fixture.regions.length, fixture.specs.length, "every hold layer states a readback row");
    assert.ok(
        fixture.regions.every((region) => region.readback),
        "partial spans state their readback overrides",
    );
    assert.deepEqual(
        fixture.regions.map(({ layer, omittedFrames }) => [layer, omittedFrames]),
        [
            ["smoke_hold_lead", [0, 1, 2]],
            ["smoke_hold_gap", [5, 6]],
            ["smoke_hold_tail", [10]],
            ["smoke_hold_off_lead", undefined],
            ["smoke_hold_off_gap", undefined],
            ["smoke_hold_off_tail", undefined],
            ["smoke_hold_one_gap", undefined],
            ["smoke_hold_equal", undefined],
            ["smoke_hold_within", undefined],
            ["smoke_hold_g_multiframe", undefined],
            ["smoke_hold_mc_multiframe", undefined],
        ],
    );
    const diagnostics = synthesizedDiagnostics(fixture);
    assertTweenDiagnostics({ frameCount: TWEEN_FRAME_COUNT, diagnostics }, fixture.regions);
    // The hold detail is exact, and a different held frame fails.
    const wrongHold = diagnostics.map((entry) =>
        entry.layer === "smoke_hold_tail" && entry.reason?.includes("hold")
            ? { ...entry, reason: "classic;group=hold:tail@10" }
            : entry,
    );
    assert.throws(
        () => assertTweenDiagnostics({ frameCount: TWEEN_FRAME_COUNT, diagnostics: wrongHold }, fixture.regions),
        /missing smoke_hold_tail:4:tween-baked:classic;group=hold:tail@11/,
    );
    // A color-effect entry has no reason; the assertion expects exactly that shape.
    const colorEntry = diagnostics.find((entry) => entry.kind === "color-effect");
    assert.deepEqual(colorEntry, { frame: 1, layer: "smoke_hold_lead", kind: "color-effect" });
    // Content stays in every frame except the omitted exposure, where Lottie drops the instance.
    const records = [];
    for (let frame = 0; frame < TWEEN_FRAME_COUNT; frame++) {
        for (const region of fixture.regions) {
            const omitted = region.omittedFrames?.includes(frame) ?? false;
            const lottie = omitted ? ink({ area: 0, cx: 0, cy: 0, maxInk: 0 }) : ink();
            records.push(buildTweenRecord(frame, region, ink(), lottie));
        }
    }
    assertTweenComparison(records, fixture.regions, false);
    const keptIndex = records.findIndex(({ layer, frame }) => layer === "smoke_hold_lead" && frame === 3);
    const dropped = [...records];
    dropped[keptIndex] = buildTweenRecord(3, fixture.regions[0], ink(), ink({ area: 0, maxInk: 0 }));
    assert.throws(() => assertTweenComparison(dropped, fixture.regions, false), /shows smoke_hold_lead/);
    const coloredIndex = records.findIndex(({ layer, frame }) => layer === "smoke_hold_gap" && frame === 5);
    const restored = [...records];
    restored[coloredIndex] = buildTweenRecord(5, fixture.regions[1], ink(), ink());
    assert.throws(
        () => assertTweenComparison(restored, fixture.regions, false),
        /color-effect frame omits smoke_hold_gap from Lottie/,
    );
});

test("nested static symbol exports as an instance row and renders on every rotated frame", () => {
    const fixture = TWEEN_FIXTURES["group-fallbacks"];
    const spec = fixture.specs.find(({ layer }) => layer === "smoke_tween_nested_static");
    assert.ok(spec?.container, "the nested layer names its Outer container");
    assert.equal(spec.container, "tween_outer");
    assert.equal(spec.item, undefined, "the Inner item defaults to the one-frame rectangle");
    assert.deepEqual(spec.spans, [{ start: 0, end: 10, ease: 0, rotateMode: "auto", times: 0 }]);
    assert.equal(spec.startRotation, 0);
    const region = fixture.regions.find(({ layer }) => layer === "smoke_tween_nested_static");
    assert.ok(region);
    // Full-span defaults assert motion/duration 10, middle frame 0 and no end tween.
    assert.equal(region.readback, undefined);
    assert.equal(region.reason, "group", "a nested Graphic exports no bake diagnostic");
    assert.equal(region.expectedDiagnostics, undefined);
    assert.deepEqual(
        fixture.groupRotations,
        [
            { start: 0, end: 60 },
            { start: 0, end: 15 },
            { start: 0, end: 45 },
        ],
        "the instance transforms are layer channels, not vector groups",
    );
    // The hierarchy must keep the nested shape on every rotated frame.
    const records = Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) =>
        buildTweenRecord(frame, region, ink(), ink()),
    );
    assertTweenComparison(records, [region], false);
    const missingFrame = [...records];
    missingFrame[5] = buildTweenRecord(5, region, ink(), ink({ area: 0, maxInk: 0 }));
    assert.throws(
        () => assertTweenComparison(missingFrame, [region], false),
        /Lottie frame 5 shows smoke_tween_nested_static/,
    );
    // The generator creates Outer, places Inner inside it, then tweens Outer on the stage.
    const code = buildTweenFixtureCode(
        "file:///fixture.fla",
        { width: 550, height: fixture.stageHeight, frameRate: 24 },
        fixture,
    );
    assert.match(code, /"tween_outer"/);
    assert.match(code, /doc\.library\.editItem\(spec\.container\)/);
    assert.match(code, /addItemToDocument\(\{x: 0, y: 0\}, specItem\)/);
});

test("nested-wire fixture authors a static nested Graphic and an inner-tween Graphic", () => {
    const fixture = TWEEN_FIXTURES["nested-wire"];
    assert.deepEqual(
        fixture.specs.map(({ layer }) => layer),
        ["smoke_nested_static", "smoke_inner_loop"],
    );
    // Both layers export without a bake diagnostic: one static instance row and one looped Graphic.
    assert.ok(fixture.regions.every(({ reason }) => reason === "group"));
    assert.ok(fixture.regions.every(({ expectedDiagnostics }) => expectedDiagnostics === undefined));
    assert.ok(
        fixture.regions.every(({ readback }) => readback?.startType === "none"),
        "both stage layers are static, so each readback row expects no tween",
    );
    assert.deepEqual(fixture.groupRotations, []);
    const code = buildTweenFixtureCode(
        "file:///fixture.fla",
        { width: 550, height: fixture.stageHeight, frameRate: 24 },
        fixture,
    );
    assert.match(code, /"tween_inner_loop"/);
    assert.match(code, /"x":0,"y":0,"endX":240,"endY":0/);
    assert.match(code, /createMotionTween\(0, innerSpec\.frames - 1\)/);
    assert.match(code, /playbackElement\.firstFrame = spec\.firstFrame/);
    assert.match(code, /playbackElement\.loop = spec\.loop/);
    assert.match(code, /"tween_static_outer"/);
});

/** Resolves one spec's spans and the readback values its own span implies.
 * @param spec Fixture layer spec.
 * @returns Spans (empty for a static layer), the middle keyframe's start, the frame-0 duration
 *     and the frame-0 span kind.
 */
function specSpanModel(spec: TweenFixture["specs"][number]) {
    const spans: Array<{ start: number; end: number }> =
        spec.spans ?? (spec.static || spec.inner ? [] : [{ start: 0, end: TWEEN_FRAME_COUNT - 1 }]);
    const keyframes = [
        ...new Set([
            0,
            ...(spec.keys ?? []).map(({ frame }) => frame),
            ...spans.flatMap(({ start, end }) => [start, end]),
        ]),
    ].sort((left, right) => left - right);
    /**
     * Finds the tween span that covers one frame.
     * @param frame Zero-based frame.
     * @returns The covering span, or undefined outside every span.
     */
    const spanAt = (frame: number) => spans.find(({ start, end }) => frame >= start && frame < end);
    const preceding = keyframes.filter((frame) => frame <= 5);
    return {
        spans,
        // The span covering frame 5, else the keyframe frame 5 holds from.
        middleStart: spanAt(5)?.start ?? preceding.at(-1) ?? 0,
        // Animate's duration at frame 0: the span length, else the hold until the next keyframe.
        duration: spanAt(0)?.end ?? keyframes.find((frame) => frame > 0) ?? 0,
        startType: spanAt(0) ? "motion" : "none",
    };
}

/** Fixture spec fields only the overlay-only layers carry. */
type OverlaySpec = { overlayOnly?: boolean; overlayOf?: string; overlayInFront?: boolean };

test("every fixture keeps its authored poses on-stage and its readback expectations in its own span", () => {
    for (const [name, fixture] of Object.entries(TWEEN_FIXTURES)) {
        // One region per recorded readback row: specs minus `noReadback` and overlay-only layers,
        // plus the Shape and two Motion rows; the Motion edge, color and bounds builders write one
        // row per region.
        const readbackRows =
            fixture.motionEdges || fixture.motionColorEffects || fixture.motionBounds
                ? fixture.regions.length
                : fixture.specs.filter((spec) => !spec.noReadback && !(spec as OverlaySpec).overlayOnly).length +
                  (fixture.includeShapeMotion ? 3 : 0);
        assert.equal(fixture.regions.length, readbackRows, `${name} states one region per readback row`);
        for (const spec of fixture.specs) {
            if ((spec as OverlaySpec).overlayOnly) {
                continue;
            }
            // Authored stage poses. An item's own content can reach past its origin (the inner
            // Graphics move up to `inner.endX`), and Animate can re-place a tweened multi-frame
            // Graphic at runtime (the 2026-11-21 09:09 run started 130 px left of the placement),
            // which no offline spec check can predict: the live comparison covers that.
            const xs = [spec.x, spec.endX, ...(spec.keys ?? []).map(({ x }) => x)].filter(
                (value): value is number => typeof value === "number",
            );
            const ys = [spec.y, spec.endY, ...(spec.keys ?? []).map(({ y }) => y)].filter(
                (value): value is number => typeof value === "number",
            );
            const right = Math.max(...xs) + (spec.inner ? spec.inner.endX : 0);
            assert.ok(
                Math.min(...xs) >= 0 && right <= WIDTH,
                `${name}/${spec.layer} keeps its poses inside the ${WIDTH} px stage (x ${Math.min(...xs)}..${right})`,
            );
            assert.ok(
                Math.min(...ys) >= 0 && Math.max(...ys) <= fixture.stageHeight,
                `${name}/${spec.layer} keeps its poses inside the ${fixture.stageHeight} px stage height (y ${Math.min(...ys)}..${Math.max(...ys)})`,
            );
            if (spec.noReadback) {
                continue;
            }
            const region = fixture.regions.find((entry) => entry.layer === spec.layer);
            assert.ok(region, `${name}/${spec.layer} has a region`);
            const { spans, middleStart, duration, startType } = specSpanModel(spec);
            if (!spans.length) {
                // No stage tween: the row must state the held pose, never the generic tween rule.
                assert.equal(region.readback?.startType, "none", `${name}/${spec.layer} states a static row`);
            } else if (spans.length === 1 && spans[0].start === 0 && spans[0].end === TWEEN_FRAME_COUNT - 1) {
                // The generic readback rule only fits a single full-range span.
                assert.equal(region.readback, undefined, `${name}/${spec.layer} keeps the generic full-span rule`);
            } else {
                assert.ok(region.readback, `${name}/${spec.layer} states its partial-span row`);
                if (region.readback.middleStart !== undefined) {
                    assert.equal(region.readback.middleStart, middleStart, `${name}/${spec.layer} middleStart`);
                }
                if (region.readback.startType !== undefined) {
                    assert.equal(region.readback.startType, startType, `${name}/${spec.layer} startType`);
                }
                if (region.readback.duration !== undefined) {
                    assert.equal(region.readback.duration, duration, `${name}/${spec.layer} duration`);
                }
            }
        }
    }
});

test("non-rotating fixture covers a held lead and a multi-frame instance-row tween", () => {
    const fixture = TWEEN_FIXTURES.nonrotating;
    // Both the held lead and the multi-frame Graphic export instance rows: no bake diagnostics.
    assertTweenDiagnostics({ frameCount: TWEEN_FRAME_COUNT, diagnostics: [] }, fixture.regions);
    // A bake diagnostic on the multi-frame layer means the instance row was not taken.
    assert.throws(
        () =>
            assertTweenDiagnostics(
                {
                    frameCount: TWEEN_FRAME_COUNT,
                    diagnostics: [
                        {
                            frame: 1,
                            layer: "smoke_nonrotating_multiframe",
                            kind: "tween-baked",
                            reason: "classic",
                        },
                    ],
                },
                fixture.regions,
            ),
        /unexpected smoke_nonrotating_multiframe:1:tween-baked:classic/,
    );
    // A bake diagnostic on the held lead means the instance row was not taken.
    assert.throws(
        () =>
            assertTweenDiagnostics(
                {
                    frameCount: TWEEN_FRAME_COUNT,
                    diagnostics: [
                        { frame: 1, layer: "smoke_nonrotating_lead", kind: "tween-baked", reason: "classic" },
                    ],
                },
                fixture.regions,
            ),
        /unexpected smoke_nonrotating_lead:1:tween-baked:classic/,
    );
    // The multi-frame target must reference its own precomp once per authoring keyframe.
    assert.deepEqual(fixture.instanceRuns, [{ asset: "comp_tween_loop3", runs: 2 }]);
    // Rows recorded by the 2026-11-21 09:20 run: held start, span from frame 3. The multi-frame
    // layer keeps the generic full-span rule (10 frames from the first frame).
    assertTweenReadback(
        [
            "tween\tsmoke_nonrotating_lead\tnone\t3\tmotion\t3\t0\t1\tnone\tauto\t0\t0",
            "tween\tsmoke_nonrotating_multiframe\tmotion\t10\tmotion\t0\t0\t1\tnone\tauto\t0\t0",
        ].join("\n"),
        fixture,
    );
    const code = buildTweenFixtureCode(
        "file:///fixture.fla",
        { width: 550, height: fixture.stageHeight, frameRate: 24 },
        fixture,
    );
    // Keyframe positions drive the partial span, and the inner item is placed without its own tween.
    assert.match(code, /keyElement\.x = keySpec\.x/);
    assert.match(code, /"tween_lead_outer"/);
    assert.match(code, /"tween_loop3"/);
    assert.match(code, /createMotionTween\(spanSpec\.start, spanSpec\.end\)/);
    assert.match(code, /"spans":\[\{"start":3,"end":8,/);
});

test("multiframe-modes fixture covers every reproducible mode and a rotating instance row", () => {
    const fixture = TWEEN_FIXTURES["multiframe-modes"];
    // Each mode band authors its playback on the tween target, which the fixture JSFL reads back.
    assert.deepEqual(
        fixture.specs.map(({ layer, loop, firstFrame }) => [layer, loop ?? "", firstFrame ?? ""]),
        [
            ["smoke_multiframe_once", "play once", ""],
            ["smoke_order_front", "", ""],
            ["smoke_multiframe_single", "single frame", ""],
            ["smoke_multiframe_first", "", 2],
            ["smoke_order_back", "", ""],
            ["smoke_multiframe_twospan", "", ""],
            ["smoke_multiframe_rotating", "", ""],
        ],
    );
    // The overlays probe element order: one sits above the `once` band, one below the two-span band.
    assert.deepEqual(
        fixture.specs
            .filter((spec) => (spec as OverlaySpec).overlayOnly)
            .map((spec) => {
                const { overlayOf, overlayInFront } = spec as OverlaySpec;
                return [spec.layer, overlayOf, overlayInFront];
            }),
        [
            ["smoke_order_front", "smoke_multiframe_once", true],
            ["smoke_order_back", "smoke_multiframe_twospan", false],
        ],
    );
    const twospanSpec = fixture.specs.find(({ layer }) => layer === "smoke_multiframe_twospan");
    assert.ok(twospanSpec);
    assert.equal(twospanSpec.spans?.length, 2, "the two-span layer starts a keyframe mid-range");
    // Every band keeps instance rows; a rotating auto/zero-turn target takes the G rotation too.
    assert.deepEqual(
        fixture.regions.map(({ layer, reason }) => [layer, reason]),
        [
            ["smoke_multiframe_once", "group"],
            ["smoke_multiframe_single", "group"],
            ["smoke_multiframe_first", "group"],
            ["smoke_multiframe_twospan", "group"],
            ["smoke_multiframe_rotating", "group"],
        ],
    );
    assert.deepEqual(fixture.instanceRuns, [
        { asset: "comp_tween_once3", runs: 2 },
        { asset: "comp_tween_single3", runs: 2 },
        { asset: "comp_tween_first3", runs: 2 },
        { asset: "comp_tween_twospan3", runs: 3 },
        { asset: "comp_tween_rotating3", runs: 2 },
    ]);
    // Each per-keyframe run of the rotating Graphic carries the same G rotation.
    assert.deepEqual(fixture.groupRotations, [
        { start: 0, end: 20 },
        { start: 0, end: 20 },
    ]);
    const code = buildTweenFixtureCode(
        "file:///fixture.fla",
        { width: 550, height: fixture.stageHeight, frameRate: 24 },
        fixture,
    );
    // Playback authoring and its readback guard are in the generated fixture.
    assert.match(code, /placedPlayback\.loop = spec\.loop/);
    assert.match(code, /Graphic playback did not stick/);
    // The overlay layers draw one raw shape and assert their stack position before the run.
    assert.match(code, /spec\.overlayOnly/);
    assert.match(code, /stack order differs/);
});

test("multi-instance fixture shares one precomp across five instances", () => {
    const fixture = TWEEN_FIXTURES["multi-instance"];
    assert.equal(fixture.specs.length, 5);
    assert.equal(fixture.specs.filter((spec) => spec.spans).length, 2);
    assert.deepEqual(fixture.sharedPrecomp, { asset: "comp_tween_box", instances: 5 });
    assert.deepEqual(fixture.groupRotations, [
        { start: 0, end: 15 },
        { start: 0, end: 30 },
    ]);
    assert.ok(fixture.regions.every(({ reason }) => reason === "group"));
    const code = buildTweenFixtureCode(
        "file:///fixture.fla",
        { width: 550, height: fixture.stageHeight, frameRate: 24 },
        fixture,
    );
    assert.match(code, /"smoke_multi_4"/);
    assert.equal(
        code.match(/addNewItem\("graphic", "tween_box"\)/g)?.length,
        1,
        "the fixture creates the shared symbol once",
    );
});

test("partial exposure fixture covers the edges the live run compares", () => {
    const fixture = TWEEN_FIXTURES["partial-exposure"];
    assert.deepEqual(
        fixture.regions.map(({ layer }) => layer),
        [
            "smoke_partial_empty_first",
            "smoke_partial_start_op",
            "smoke_partial_end",
            "smoke_partial_one",
            "smoke_partial_both_a",
            "smoke_partial_both_b",
        ],
    );
    /**
     * Reads one layer's absent-frame list.
     * @param layer Fixture layer name.
     * @returns The frames the region marks absent.
     */
    const absent = (layer: string) => fixture.regions.find((region) => region.layer === layer)?.absentFrames;
    // A partially exposed instance exports one instance row, so no layer bakes, and the frame its
    // readback row samples stays inside every exposure.
    for (const region of fixture.regions) {
        assert.equal(region.reason, "group", `${region.layer} takes an instance row`);
        assert.equal(region.readback?.startType, "none", `${region.layer} is static`);
        assert.ok(!region.absentFrames?.includes(5), `${region.layer} is visible on the readback frame`);
    }
    // The exported range's first frame renders nothing because the symbol's local frame 0 is empty.
    assert.deepEqual(absent("smoke_partial_empty_first"), [0]);
    // The exposure ends at frame 5 and its raised op must still hide frames 6-10.
    assert.deepEqual(absent("smoke_partial_start_op"), [6, 7, 8, 9, 10]);
    // Exposures touching the range start and end.
    assert.deepEqual(absent("smoke_partial_end"), [0, 1, 2, 3, 4]);
    assert.deepEqual(absent("smoke_partial_one"), [0, 1, 2, 3, 4, 6, 7, 8, 9, 10]);
    // One symbol on two layers at once: one definition, both layers visible on every frame.
    assert.equal(fixture.specs.filter(({ item }) => item === "tween_box_pair").length, 2);
    assert.deepEqual(fixture.sharedPrecomp, { asset: "comp_tween_box_pair", instances: 2 });
    assert.deepEqual(absent("smoke_partial_both_a"), undefined);
    assert.deepEqual(absent("smoke_partial_both_b"), undefined);
    const code = buildTweenFixtureCode(
        "file:///fixture.fla",
        { width: 550, height: fixture.stageHeight, frameRate: 24 },
        fixture,
    );
    // The authoring the fixture depends on: an exposure cut short, a blank symbol lead frame and a
    // playback override on a static stage layer.
    assert.match(code, /insertBlankKeyframe\(spec\.endFrame \+ 1\)/);
    assert.match(code, /itemTimeline\.insertKeyframe\(itemContentFrame\)/);
    assert.match(code, /timeline\.layers\[index\]\.frames\[startFrame\]\.elements\[0\]/);
    assert.match(code, /"tween_empty_first"/);
    assert.match(code, /"tween_box_long7"/);
    // An absent frame must be empty in both renders, and a visible frame must still show content.
    const region = fixture.regions[3];
    const absentRecord = buildTweenRecord(0, region, ink({ area: 0, maxInk: 0 }), ink({ area: 0, maxInk: 0 }));
    assertTweenComparison([absentRecord, buildTweenRecord(5, region, ink(), ink())], [region], false);
    assert.throws(
        () => assertTweenComparison([buildTweenRecord(0, region, ink(), ink())], [region], false),
        /Animate frame 0 is outside smoke_partial_one's exposure/,
    );
    assert.throws(
        () => assertTweenComparison([buildTweenRecord(0, region, ink({ area: 0 }), ink())], [region], false),
        /Lottie frame 0 is outside smoke_partial_one's exposure/,
    );
});

test("only a fixture that authors a tween span asserts the unsaved-edit refusal", () => {
    // runTweenComparison skips the refusal and saves first for a static-only fixture, because the
    // export only refuses an unsaved document when it needs the disposable tween copy.
    assert.equal(authorsTween(TWEEN_FIXTURES["classic-mix"]), true);
    assert.equal(authorsTween(TWEEN_FIXTURES["partial-exposure"]), false);
    // An absent frame tolerates Animate's registration dot but no Lottie ink.
    const absentRegion = region({ absentFrames: [0], checkRotation: false, minRotationChecks: 0 });
    assertTweenComparison(
        [buildTweenRecord(0, absentRegion, ink({ area: 99 }), ink({ area: 0.5 }))],
        [absentRegion],
        false,
    );
    assert.throws(
        () =>
            assertTweenComparison(
                [buildTweenRecord(0, absentRegion, ink({ area: 100 }), ink())],
                [absentRegion],
                false,
            ),
        /Animate frame 0 is outside smoke_tween's exposure/,
    );
    assert.throws(
        () =>
            assertTweenComparison(
                [buildTweenRecord(0, absentRegion, ink({ area: 0 }), ink({ area: 1 }))],
                [absentRegion],
                false,
            ),
        /Lottie frame 0 is outside smoke_tween's exposure/,
    );
});

test("fixture generator authors only the new group fallbacks that need symbols", () => {
    /**
     * Builds one fixture's JSFL.
     * @param name Fixture key.
     * @returns Generated JSFL source.
     */
    const code = (name: keyof typeof TWEEN_FIXTURES) =>
        buildTweenFixtureCode(
            "file:///fixture.fla",
            { width: 550, height: TWEEN_FIXTURES[name].stageHeight, frameRate: 24 },
            TWEEN_FIXTURES[name],
        );
    const fallbacks = code("group-fallbacks");
    assert.match(fallbacks, /"tween_box_pair"/);
    assert.match(fallbacks, /"tween_box_alt"/);
    assert.match(fallbacks, /doc\.swapElement\(/);
    // The cover is authored late: extend the layer, split a blank keyframe, then place.
    assert.match(fallbacks, /timeline\.insertFrames\(10, false, 0\)/);
    assert.match(fallbacks, /timeline\.insertBlankKeyframe\(startFrame\)/);
    assert.match(fallbacks, /timeline\.insertFrames\(10 - startFrame, false, startFrame\)/);
    // A pair symbol gets a second symbol layer so each rectangle stays a single contour.
    assert.match(fallbacks, /itemTimeline\.addNewLayer\(itemLayerName, "normal", true\)/);
    // The nested layer builds a one-frame Outer graphic around the Inner rectangle.
    assert.match(fallbacks, /"tween_outer"/);
    assert.match(fallbacks, /doc\.library\.editItem\(spec\.container\)/);
    // The shared builder emits the Shape/Motion branch for every fixture; only its `includeShapeMotion`
    // fixtures execute it, so the Motion alpha color effect may appear in this inert branch.
    const holds = code("group-holds");
    assert.match(holds, /colorMode = "advanced"/);
    assert.match(holds, /colorRedPercent = 80/);
    assert.doesNotMatch(holds, /tween_box_pair|swapElement|spec\.container/);
    // classic-mix names only its compact-lane symbol beyond the default tween_box, and it creates the
    // Motion alpha channel through a color effect plus a Motion XML keyframe; its nested alpha band
    // builds a container and applies both instance alphas through the inspector path.
    const plain = code("classic-mix");
    assert.match(plain, /"tween_box_plain"/);
    assert.match(plain, /colorMode = "alpha"/);
    assert.match(plain, /Alpha_Amount/);
    assert.match(plain, /"tween_alpha_inner"/);
    assert.match(plain, /doc\.library\.editItem\(spec\.container\)/);
    assert.match(
        plain,
        /setElementAlpha\(timeline\.layers\[index\]\.frames\[startFrame\]\.elements\[0\], startAlphaValue/,
    );
    assert.doesNotMatch(plain, /tween_box_pair|tween_box_alt|swapElement/);
});
