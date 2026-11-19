import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
    convert,
    type LottieAnimatedTransform,
    type LottieContour,
    type LottieGroup,
    type LottiePaint,
    TWEEN_POSITION_TOLERANCE,
    TWEEN_ROTATION_TOLERANCE,
    TWEEN_SCALE_TOLERANCE,
} from "../../src/tools/lottie/convert.js";

const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|3|0|2";
/**
 * Verifies every animated Lottie property has ordered interpolation keys.
 * @param value Lottie value tree.
 */
function assertAnimatedKeys(value: unknown): void {
    if (Array.isArray(value)) {
        value.forEach(assertAnimatedKeys);
    } else if (value && typeof value === "object") {
        const property = value as { a?: unknown; k?: unknown };
        if (property.a === 1) {
            if (!Array.isArray(property.k)) {
                throw new Error("animated property keys must be an array");
            }
            const keys = property.k as { t: number }[];
            assert.ok(keys.length >= 2, "animated property must have at least two keys");
            assert.ok(
                keys.every((key, index) => index === 0 || keys[index - 1].t < key.t),
                "animated property key times must ascend",
            );
        }
        Object.values(value).forEach(assertAnimatedKeys);
    }
}

/**
 * Converts extraction and validates all emitted animated properties.
 * @param extraction Wire-format extraction.
 * @returns Converted Lottie animation.
 */
function checkedConvert(extraction: string) {
    const result = convert(extraction);
    assertAnimatedKeys(result.animation);
    return result;
}

/**
 * Creates a delimited shape record.
 * @param frame Zero-based frame.
 * @param fill Fill color.
 * @param points Encoded contour coordinates.
 * @returns Extraction record.
 */
const rectangle = (frame: number, fill = "16711680", points = "0,0;10,0;10,10;0,10") =>
    `S|${frame}|0|Layer|${fill}|1|${points}`;
/**
 * Converts selected records using a standard metadata header.
 * @param rows Extraction records.
 * @returns Converted animation data and diagnostics.
 */
const animation = (rows: string[]) => {
    return checkedConvert([meta, ...rows].join("\n"));
};

/**
 * Reads the first layer's contour keys, requiring the contour to exist.
 * @param result Lottie conversion result.
 * @returns Contour keys.
 */
function contourKeys(result: ReturnType<typeof convert>) {
    const contour = result.animation.layers[0].shapes.find((item): item is LottieContour => item.ty === "sh");
    assert.ok(contour?.ks);
    assert.ok(Array.isArray(contour.ks.k));
    return contour.ks.k;
}

test("convert rejects malformed extraction metadata and records", () => {
    assert.throws(() => convert("bad"), /saved document/);
    assert.throws(() => animation(["S|9|0|Layer|1|1|0,0;1,0;1,1;0,1"]), /outside the requested frame range/);
});

test("animated-property check rejects a single-key animated property", () => {
    assert.throws(() => assertAnimatedKeys({ a: 1, k: [{ t: 0, s: [1] }] }), /at least two keys/);
});

test("convert parses fill color forms and rejects unsupported colors", () => {
    const fill = animation([rectangle(0, "#12345680")]).animation.layers[0].shapes.find(
        (item): item is LottiePaint => item.ty === "fl",
    );
    assert.ok(fill && fill.c.a === 1 && Array.isArray(fill.c.k));
    assert.deepEqual(fill.c.k[0].s, [0x12 / 255, 0x34 / 255, 0x56 / 255, 1]);
    assert.throws(() => animation([rectangle(0, "#0000ffgg")]), /Unsupported fill color/);
});

test("convert translates quadratic controls into relative tangents", () => {
    const path = contourKeys(animation([rectangle(0, "16711680", "10,20,10,10;30,20,20,10;20,40,30,30")]))[0].s[0];
    assert.deepEqual(path.o[0], [20 / 3, -20 / 3]);
    assert.deepEqual(path.i[0], [0, -20 / 3]);
});

test("convert compacts Classic linear and quadratic eases into two path keys", () => {
    for (const ease of [-100, 0, 100]) {
        const mid = 20 + ease / 10;
        const result = animation([
            rectangle(0),
            rectangle(1, "16711680", `${mid},0;${mid + 10},0;${mid + 10},10;${mid},10`),
            rectangle(2, "16711680", "40,0;50,0;50,10;40,10"),
            `E|0|2|0|${ease}`,
            "D|0|Layer|tween-baked|classic",
            "D|1|Layer|tween-baked|classic",
        ]);
        const keys = contourKeys(result);
        assert.deepEqual(
            keys?.map(({ t }) => t),
            [0, 2],
        );
        assert.deepEqual(keys?.[0]?.o, { x: 1 / 3, y: (1 + ease / 100) / 3 });
        assert.deepEqual(keys?.[0]?.i, { x: 2 / 3, y: (2 + ease / 100) / 3 });
        assert.deepEqual(result.diagnostics, []);
    }
});

test("convert preserves shared and terminal keys and leaves rejected easing spans baked", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|9|0|8",
            ...[0, 10, 20, 30, 40, 50, 80, 70, 70].map((x, frame) =>
                rectangle(frame, "16711680", `${x},0;${x + 10},0;${x + 10},10;${x},10`),
            ),
            "E|1|3|0|0",
            "E|3|5|0|0",
            "E|5|7|0|0",
            "D|5|Layer|tween-baked|classic",
            "D|6|Layer|tween-baked|classic",
        ].join("\n"),
    );
    const keys = contourKeys(result);
    assert.deepEqual(
        keys?.map(({ t, h }) => [t, h]),
        [
            [0, 1],
            [1, undefined],
            [3, undefined],
            [5, 1],
            [6, 1],
            [7, 1],
            [8, 1],
            [9, undefined],
        ],
    );
    assert.deepEqual(
        result.diagnostics.map(({ frame, kind, reason }) => [frame, kind, reason]),
        [
            [6, "tween-baked", "classic"],
            [7, "tween-baked", "classic"],
        ],
    );
});

test("convert writes baked Shape vertices as per-frame holds without changing the diagnostic format", () => {
    const result = animation([
        rectangle(0),
        rectangle(1, "16711680", "2,0;18,0;18,12;2,12"),
        rectangle(2, "16711680", "4,0;26,0;26,14;4,14"),
        "D|0|Layer|tween-baked|shape",
        "D|1|Layer|tween-baked|shape",
        "D|1|Other|tween|not-keyframed",
    ]);
    const keys = contourKeys(result);
    assert.deepEqual(
        keys?.slice(0, 3).map(({ h, s }) => [h, s?.[0]?.v[1]]),
        [
            [1, [10, 0]],
            [1, [18, 0]],
            [1, [26, 0]],
        ],
    );
    assert.deepEqual(
        result.diagnostics.map(({ kind, reason }) => [kind, reason]),
        [
            ["tween-baked", "shape"],
            ["tween-baked", "shape"],
            ["tween", "not-keyframed"],
        ],
    );
});

test("convert writes a rotating baked tween as one hold key of rotated vertices per frame", () => {
    // Frames 0-2 are baked Classic span frames (Animate's per-frame matrices); frame 3 is the end keyframe.
    const corners = [
        [0, 0],
        [40, 0],
        [40, 20],
        [0, 20],
    ];
    /**
     * Rotates the rectangle corners about the origin, then translates them.
     * @param degrees Rotation angle.
     * @param tx Horizontal translation.
     * @returns Rotated corner coordinates.
     */
    const rotated = (degrees: number, tx: number) => {
        const radians = (degrees * Math.PI) / 180;
        return corners.map(([x, y]) => [
            x * Math.cos(radians) - y * Math.sin(radians) + tx,
            x * Math.sin(radians) + y * Math.cos(radians) + 5,
        ]);
    };
    const frames = [0, 1, 2, 3].map((frame) => rotated(frame * 30, 10 + frame * 20));
    const extraction = [
        "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3",
        ...frames.map(
            (points, frame) => `S|${frame}|0|Layer|16711680|1|${points.map((point) => point.join(",")).join(";")}`,
        ),
        ...[0, 1, 2].map((frame) => `D|${frame}|Layer|tween-baked|classic`),
    ].join("\n");
    const result = checkedConvert(extraction);
    const keys = contourKeys(result);
    assert.deepEqual(
        keys.slice(0, 4).map(({ t, h }) => ({ t, h })),
        [0, 1, 2, 3].map((t) => ({ t, h: 1 })),
    );
    for (const [frame, expected] of frames.entries()) {
        const actual = keys[frame].s[0].v as number[][];
        assert.equal(actual.length, 4);
        for (const [index, point] of expected.entries()) {
            assert.ok(Math.abs(actual[index][0] - point[0]) < 1e-9 && Math.abs(actual[index][1] - point[1]) < 1e-9);
        }
    }
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Layer", kind: "tween-baked", reason: "classic" },
        { frame: 2, layer: "Layer", kind: "tween-baked", reason: "classic" },
        { frame: 3, layer: "Layer", kind: "tween-baked", reason: "classic" },
    ]);
});

test("convert emits a G span as a local path inside an animated transform group", () => {
    const result = animation([
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "S|2|0|Layer|16711680|1|20,30;30,30;30,40;20,40",
        "G|0|2|0|25|10|20|30|40|0|1|1|40|50|90|2|0.5",
    ]);
    const group = result.animation.layers[0].shapes.find((item): item is LottieGroup => item.ty === "gr");
    assert.ok(group?.it);
    const path = group.it.find((item): item is LottieContour => item.ty === "sh");
    const fill = group.it.find((item) => item.ty === "fl");
    const transform = group.it.find((item): item is LottieAnimatedTransform => item.ty === "tr" && item.p.a === 1);
    assert.equal(path?.ks.a, 0);
    assert.deepEqual(path?.ks.k, {
        c: true,
        v: [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
        ],
        i: [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
        ],
        o: [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
        ],
    });
    assert.deepEqual(fill, {
        ty: "fl",
        c: { a: 0, k: [1, 0, 0, 1] },
        o: { a: 0, k: 100 },
        r: 1,
        nm: "Fill",
        mn: "ADBE Vector Graphic - Fill",
        hd: false,
    });
    assert.deepEqual(transform?.a.k, [10, 20]);
    assert.deepEqual(
        transform?.p.k.map(({ t, s, e, o, i }) => ({
            t,
            s,
            ...(e ? { e, o, i } : {}),
        })),
        [
            {
                t: 0,
                s: [30, 40],
                e: [40, 50],
                o: { x: 1 / 3, y: (1 + 0.25) / 3 },
                i: { x: 2 / 3, y: (2 + 0.25) / 3 },
            },
            { t: 2, s: [40, 50] },
        ],
    );
    assert.deepEqual(transform?.r.k[0], {
        t: 0,
        s: [0],
        e: [90],
        o: { x: 1 / 3, y: 5 / 12 },
        i: { x: 2 / 3, y: 3 / 4 },
    });
    assert.deepEqual(transform?.s.k[0].s, [100, 100]);
    assert.deepEqual(transform?.s.k[0].e, [200, 50]);
    for (const property of [transform?.p, transform?.s, transform?.r]) {
        assert.ok(property && property.k.length === 2);
        assert.deepEqual(Object.keys(property.k[0]).sort(), ["e", "i", "o", "s", "t"]);
        assert.deepEqual(Object.keys(property.k[1]).sort(), ["s", "t"]);
        assert.deepEqual(property.k[1].s, property.k[0].e);
    }
});

test("convert bakes partial G spans without dropping outside-frame shapes", () => {
    /**
     * Converts test wire rows with a chosen timeline length.
     * @param frameCount Number of zero-based timeline frames.
     * @param rows Extraction records.
     * @returns Converted animation.
     */
    const run = (frameCount: number, rows: string[]) =>
        checkedConvert(
            [`META|/tmp/movie.fla|movie.fla|24|550|400|${frameCount}|0|${frameCount - 1}`, ...rows].join("\n"),
        );
    const cases = [
        {
            name: "late-start and early-end",
            frameCount: 5,
            rows: [
                "S|0|0|Layer|16711680|1|100,100;110,100;110,110;100,110",
                "S|1|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "S|4|0|Layer|16711680|1|300,300;310,300;310,310;300,310",
                "G|1|3|0|0|0|0|10|20|0|1|1|20|20|0|2|2",
            ],
            expectedFrames: [
                [
                    [100, 100],
                    [110, 100],
                    [110, 110],
                    [100, 110],
                ],
                [
                    [10, 20],
                    [20, 20],
                    [20, 30],
                    [10, 30],
                ],
                [
                    [15, 20],
                    [30, 20],
                    [30, 35],
                    [15, 35],
                ],
                [
                    [20, 20],
                    [40, 20],
                    [40, 40],
                    [20, 40],
                ],
                [
                    [300, 300],
                    [310, 300],
                    [310, 310],
                    [300, 310],
                ],
            ],
            diagnosticFrames: [2, 3],
        },
        {
            name: "two spans in one slot",
            frameCount: 6,
            rows: [
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "S|3|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1",
                "G|3|5|0|0|0|0|20|0|0|1|1|30|0|0|1|1",
            ],
            expectedFrames: [
                [
                    [0, 0],
                    [10, 0],
                    [10, 10],
                    [0, 10],
                ],
                [
                    [5, 0],
                    [15, 0],
                    [15, 10],
                    [5, 10],
                ],
                [
                    [10, 0],
                    [20, 0],
                    [20, 10],
                    [10, 10],
                ],
                [
                    [20, 0],
                    [30, 0],
                    [30, 10],
                    [20, 10],
                ],
                [
                    [25, 0],
                    [35, 0],
                    [35, 10],
                    [25, 10],
                ],
                [
                    [30, 0],
                    [40, 0],
                    [40, 10],
                    [30, 10],
                ],
            ],
            diagnosticFrames: [1, 2, 4, 5],
        },
    ];
    for (const { name, frameCount, rows, expectedFrames, diagnosticFrames } of cases) {
        const result = run(frameCount, rows);
        assert.ok(!result.animation.layers[0].shapes.some((item) => item.ty === "gr"), name);
        const keys = contourKeys(result);
        for (const [frame, expected] of expectedFrames.entries()) {
            assert.deepEqual(keys[frame].s[0].v, expected, `${name}: frame ${frame}`);
        }
        assert.deepEqual(
            result.diagnostics
                .filter((diagnostic) => diagnostic.kind === "tween-baked")
                .map(({ frame, reason }) => [frame, reason]),
            diagnosticFrames.map((frame) => [frame, "classic"]),
            name,
        );
    }
});

test("convert pads changing path vertex counts and preserves hold keys", () => {
    const rows = [
        "S|0|0|Layer|16711680|1|0,0,0,0;1,0,1,0;1,1,1,1;0,1,0,1",
        "S|1|0|Layer|16711680|1|0,0,0,0;1,0,1,0;2,0,2,0;2,1,2,1;1,2,1,2;0,1,0,1",
    ];
    const keys = contourKeys(animation(rows));
    assert.equal(keys[0].s[0].v.length, 6);
    assert.deepEqual(
        keys.slice(0, 2).map(({ t, h }) => ({ t, h })),
        [
            { t: 0, h: 1 },
            { t: 1, h: 1 },
        ],
    );
});

test("JSFL and convert.ts share the same ease tolerance literals", () => {
    const jsfl = readFileSync("server/jsfl/lottie/export-lottie.jsfl", "utf8");
    const ts = readFileSync("server/src/tools/lottie/convert.ts", "utf8");
    // The two sides cannot import each other; a mismatch would silently diverge the Bezier decision.
    assert.match(jsfl, /Math\.sqrt\(dx \* dx \+ dy \* dy\) > 0\.5/);
    assert.match(jsfl, /> 0\.01 \* m\.a/);
    assert.match(ts, /TWEEN_POSITION_TOLERANCE = 0\.5/);
    assert.equal(TWEEN_POSITION_TOLERANCE, 0.5);
    assert.equal(TWEEN_SCALE_TOLERANCE, 0.01);
    assert.equal(TWEEN_ROTATION_TOLERANCE, 1);
    assert.match(jsfl, /GROUP_POSITION_TOLERANCE = 0\.5/);
    assert.match(jsfl, /GROUP_SCALE_TOLERANCE = 0\.01/);
    assert.match(jsfl, /GROUP_ROTATION_TOLERANCE = 1/);
});
