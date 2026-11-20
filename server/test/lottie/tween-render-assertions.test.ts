import assert from "node:assert/strict";
import { test } from "node:test";
import {
    assertCompactPath,
    assertGroupRotations,
    assertTweenComparison,
    assertTweenDiagnostics,
    assertTweenReadback,
    buildTweenRecord,
    type InkMeasurement,
    TWEEN_FIXTURES,
    type TweenRegion,
} from "../../verification/smoke/lib/lottie-tween-render.mjs";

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

test("group rotation matcher tolerates the decomposed endpoint and rejects duplicates", () => {
    const expected = { start: 170, end: 190 };
    assertGroupRotations(animation([{ start: 170, end: 189.772 }]), [expected]);
    assert.throws(
        () =>
            assertGroupRotations(
                animation([
                    { start: 170, end: 189.772 },
                    { start: 170, end: 189.9 },
                ]),
                [expected, expected],
            ),
        /exactly one group carries unwrapped rotation 170 -> 190/,
    );
    assert.throws(() => assertGroupRotations(animation([{ start: 170, end: 190 + 360 }]), [expected]), /exactly one/);
    assert.throws(() => assertGroupRotations(animation([{ start: 170, end: 190 }]), []), /exports a vector group/);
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
        /strictly deep-equal/,
    );
    assert.throws(() => assertTweenDiagnostics({ frameCount: 12, diagnostics: motionFrames }, regions));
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
    assert.throws(() => assertCompactPath({ layers: [{ shapes: [] }] }, compact), /compact path has two keys/);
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
