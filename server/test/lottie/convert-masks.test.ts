import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { shapeItems } from "./convert-helpers.js";

const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|2|0|1";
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
        assert.equal(layer.masksProperties?.[0]?.pt.k.c, true);
    }
});

test("convert refuses a mask whose contour changes between frames", () => {
    assert.throws(
        () => convert([meta, rectangle(0), mask(0), rectangle(1), mask(1, "0,0;25,0;25,25;0,25")].join("\n")),
        /changing Lottie mask in slot 0/,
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
    assert.throws(
        () => convert([meta, rectangle(0), mask(0, "0,0;20,0;20,20")].join("\n")),
        /Invalid contour vertices/,
    );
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
