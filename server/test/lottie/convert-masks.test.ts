import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { shapeItems } from "./convert-helpers.js";

const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|2|0|1";
const threeFrameMeta = "META|/tmp/movie.fla|movie.fla|24|550|400|3|0|2";
/**
 * Builds one masked shape row.
 * @param frame Zero-based frame.
 * @returns Extraction row.
 */
const rectangle = (frame: number) => `S|${frame}|0|Masked|16711680|1|0,0;40,0;40,40;0,40`;
/**
 * Builds one static mask row.
 * @param frame Zero-based frame.
 * @param points Mask contour points.
 * @returns Extraction row.
 */
const mask = (frame: number, points = "0,0;20,0;20,20;0,20") => `K|${frame}|0|1|${points}`;
/** A five-vertex straight mask contour, like a Shape-tween intermediate frame. */
const pentagon = "0,0;30,0;40,20;15,35;-10,20";
/** A six-vertex straight mask contour, like the converted Shape-tween terminal frame. */
const hexagon = "0,0;30,0;40,20;20,40;-10,40;-10,20";

test("convert attaches a static K contour as the masked shape layer's masksProperties", () => {
    const result = convert([meta, rectangle(0), mask(0), rectangle(1), mask(1)].join("\n"));
    assert.equal(result.animation.layers.length, 1);
    const layer = result.animation.layers[0];
    assert.equal(layer.hasMask, true);
    assert.deepEqual(layer.masksProperties, [
        {
            inv: false,
            mode: "a",
            pt: {
                a: 0,
                k: {
                    c: true,
                    v: [
                        [0, 0],
                        [20, 0],
                        [20, 20],
                        [0, 20],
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
                },
            },
            o: { a: 0, k: 100 },
            x: { a: 0, k: 0 },
            nm: "Mask",
        },
    ]);
    const contour = shapeItems(layer)[0];
    assert.equal(contour.ty, "sh");
});

test("convert attaches the mask to every path layer of one masked shape slot", () => {
    const result = convert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|1|0|0",
            "S|0|0|Masked|16711680|1|0,0;40,0;40,40;0,40|#000000|1|none|miter|3|0",
            "S|0|0|Masked||-1|0,0;10,0;10,10;0,10||||||1",
            mask(0),
        ].join("\n"),
    );
    assert.equal(result.animation.layers.length, 2);
    for (const layer of result.animation.layers) {
        assert.equal(layer.hasMask, true);
        const pt = layer.masksProperties?.[0]?.pt;
        assert.ok(pt && pt.a === 0);
        assert.equal(pt.k.c, true);
    }
});

test("convert writes a Shape-tweened mask as one hold path key per exported frame", () => {
    const result = convert(
        [threeFrameMeta, rectangle(0), mask(0), rectangle(1), mask(1, pentagon), rectangle(2), mask(2, hexagon)].join(
            "\n",
        ),
    );
    const maskProperty = result.animation.layers[0].masksProperties?.[0];
    assert.ok(maskProperty);
    assert.equal(maskProperty.pt.a, 1);
    const keys = maskProperty.pt.k as { t: number; s: { v: [number, number][] }[]; h?: number }[];
    // One key per frame plus the exclusive terminal key, all holding. lottie-web fixes an animated
    // path's length from the first key, so every key is padded to the span's six-vertex maximum.
    assert.deepEqual(
        keys.map((key) => key.t),
        [0, 1, 2, 3],
    );
    assert.deepEqual(
        keys.map((key) => key.s[0].v.length),
        [6, 6, 6, 6],
    );
    assert.deepEqual(
        keys.map((key) => key.h),
        [1, 1, 1, undefined],
    );
    // Padding repeats the last vertex, so the four-vertex start rectangle keeps its drawn contour.
    assert.deepEqual(keys[0].s[0].v, [
        [0, 0],
        [20, 0],
        [20, 20],
        [0, 20],
        [0, 20],
        [0, 20],
    ]);
    assert.deepEqual(keys[1].s[0].v, [
        [0, 0],
        [30, 0],
        [40, 20],
        [15, 35],
        [-10, 20],
        [-10, 20],
    ]);
    assert.deepEqual(maskProperty.o, { a: 0, k: 100 });
    assert.equal(maskProperty.mode, "a");
});

test("convert refuses a static mask whose K rows skip an exported frame", () => {
    // Frames 0 and 1 repeat one contour; without a coverage check the static branch would apply
    // frame 0's contour to frame 2, which has no K row of its own.
    assert.throws(
        () => convert([threeFrameMeta, rectangle(0), mask(0), rectangle(1), mask(1), rectangle(2)].join("\n")),
        /incomplete Lottie mask in slot 0/,
    );
});

test("convert refuses a mask whose changing contour skips an exported frame", () => {
    assert.throws(
        () => convert([threeFrameMeta, rectangle(0), mask(0), rectangle(1), rectangle(2), mask(2, hexagon)].join("\n")),
        /incomplete Lottie mask in slot 0/,
    );
});

test("convert refuses a mask that repeats one frame", () => {
    assert.throws(
        () => convert([meta, rectangle(0), mask(0), mask(0, pentagon), rectangle(1), mask(1)].join("\n")),
        /duplicate Lottie mask rows in slot 0/,
    );
});

test("convert refuses a mask without a masked contour", () => {
    assert.throws(() => convert([meta, mask(0)].join("\n")), /mask for slot 0 without a masked contour/);
});

test("protocol refuses malformed K rows", () => {
    assert.throws(
        () => convert([meta, rectangle(0), "K|0|0|open|0,0;20,0;20,20;0,20"].join("\n")),
        /invalid Lottie mask/,
    );
    assert.throws(() => convert([meta, rectangle(0), mask(0, "0,0;20,0")].join("\n")), /Invalid contour vertices/);
    assert.throws(
        () => convert([meta, rectangle(0), "K|0|-1|1|0,0;20,0;20,20;0,20"].join("\n")),
        /invalid Lottie mask/,
    );
    assert.throws(
        () => convert([meta, rectangle(0), "K|5|0|1|0,0;20,0;20,20;0,20"].join("\n")),
        /row outside the requested frame range/,
    );
});

test("protocol refuses a K row inside a symbol section", () => {
    assert.throws(
        () =>
            convert(
                [
                    "META|/tmp/movie.fla|movie.fla|24|550|400|1|0|0",
                    "A|sym|Sym|1|0|0",
                    "K|0|0|1|0,0;20,0;20,20;0,20",
                ].join("\n"),
            ),
        /unknown Lottie symbol record K/,
    );
});
