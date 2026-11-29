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
 * Builds one mask entry row.
 * @param frame Zero-based frame.
 * @param points Mask contour points.
 * @param index Entry position on that frame (adds first, then subtracts).
 * @param mode Mask mode, additive or subtractive.
 * @returns Extraction row.
 */
const maskEntry = (frame: number, points: string, index = 0, mode: "a" | "s" = "a") =>
    `K|${frame}|0|${index}|${mode}|1|${points}`;
/** A five-vertex straight mask contour, like a Shape-tween intermediate frame. */
const pentagon = "0,0;30,0;40,20;15,35;-10,20";
/** A six-vertex straight mask contour, like the converted Shape-tween terminal frame. */
const hexagon = "0,0;30,0;40,20;20,40;-10,40;-10,20";

test("convert attaches a static K contour as the masked shape layer's masksProperties", () => {
    const result = convert(
        [
            meta,
            rectangle(0),
            maskEntry(0, "0,0;20,0;20,20;0,20"),
            rectangle(1),
            maskEntry(1, "0,0;20,0;20,20;0,20"),
        ].join("\n"),
    );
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
            maskEntry(0, "0,0;20,0;20,20;0,20"),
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
        [
            threeFrameMeta,
            rectangle(0),
            maskEntry(0, "0,0;20,0;20,20;0,20"),
            rectangle(1),
            maskEntry(1, pentagon),
            rectangle(2),
            maskEntry(2, hexagon),
        ].join("\n"),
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
        () =>
            convert(
                [
                    threeFrameMeta,
                    rectangle(0),
                    maskEntry(0, "0,0;20,0;20,20;0,20"),
                    rectangle(1),
                    maskEntry(1, "0,0;20,0;20,20;0,20"),
                    rectangle(2),
                ].join("\n"),
            ),
        /incomplete Lottie mask in slot 0/,
    );
});

test("convert refuses a mask whose changing contour skips an exported frame", () => {
    assert.throws(
        () =>
            convert(
                [
                    threeFrameMeta,
                    rectangle(0),
                    maskEntry(0, "0,0;20,0;20,20;0,20"),
                    rectangle(1),
                    rectangle(2),
                    maskEntry(2, hexagon),
                ].join("\n"),
            ),
        /incomplete Lottie mask in slot 0/,
    );
});

test("convert refuses a mask that repeats one frame", () => {
    assert.throws(
        () =>
            convert(
                [
                    meta,
                    rectangle(0),
                    maskEntry(0, "0,0;20,0;20,20;0,20"),
                    maskEntry(0, pentagon),
                    rectangle(1),
                    maskEntry(1, "0,0;20,0;20,20;0,20"),
                ].join("\n"),
            ),
        /duplicate Lottie mask entries in slot 0/,
    );
});

test("convert refuses a mask without a masked contour", () => {
    assert.throws(
        () => convert([meta, maskEntry(0, "0,0;20,0;20,20;0,20")].join("\n")),
        /mask for slot 0 without a masked contour/,
    );
});

test("protocol refuses malformed K rows", () => {
    assert.throws(
        () => convert([meta, rectangle(0), "K|0|0|0|a|open|0,0;20,0;20,20;0,20"].join("\n")),
        /invalid Lottie mask/,
    );
    assert.throws(() => convert([meta, rectangle(0), maskEntry(0, "0,0;20,0")].join("\n")), /Invalid contour vertices/);
    assert.throws(
        () => convert([meta, rectangle(0), "K|0|-1|0|a|1|0,0;20,0;20,20;0,20"].join("\n")),
        /invalid Lottie mask/,
    );
    assert.throws(
        () => convert([meta, rectangle(0), "K|5|0|0|a|1|0,0;20,0;20,20;0,20"].join("\n")),
        /row outside the requested frame range/,
    );
    // A non-integer, negative or empty entry index, and an unknown mode, are refused.
    assert.throws(
        () => convert([meta, rectangle(0), "K|0|0|x|a|1|0,0;20,0;20,20;0,20"].join("\n")),
        /invalid Lottie mask/,
    );
    assert.throws(
        () => convert([meta, rectangle(0), "K|0|0|-1|a|1|0,0;20,0;20,20;0,20"].join("\n")),
        /invalid Lottie mask/,
    );
    assert.throws(
        () => convert([meta, rectangle(0), "K|0|0||a|1|0,0;20,0;20,20;0,20"].join("\n")),
        /invalid Lottie mask/,
    );
    assert.throws(
        () => convert([meta, rectangle(0), "K|0|0|0|c|1|0,0;20,0;20,20;0,20"].join("\n")),
        /invalid Lottie mask/,
    );
});

test("protocol accepts K rows in a symbol section and attaches them to the comp layer", () => {
    const result = convert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|1|0|0",
            "A|sym|Sym|1|0|0",
            "S|0|0|Layer|16711680|1|0,0;40,0;40,40;0,40",
            "K|0|0|0|a|1|0,0;20,0;20,20;0,20",
        ].join("\n"),
    );
    assert.equal(result.animation.assets.length, 1);
    const layer = result.animation.assets[0].layers[0];
    assert.equal(layer.hasMask, true);
    assert.equal(layer.masksProperties?.length, 1);
    const path = layer.masksProperties?.[0].pt;
    assert.ok(path?.a === 0);
    assert.deepEqual(path.k.v, [
        [0, 0],
        [20, 0],
        [20, 20],
        [0, 20],
    ]);
});

test("protocol refuses malformed K rows inside a symbol section", () => {
    /**
     * Builds one symbol section holding the supplied K row.
     * @param maskRow K row to place in the section.
     * @returns Extraction payload.
     */
    const section = (maskRow: string) =>
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|1|0|0",
            "A|sym|Sym|1|0|0",
            "S|0|0|Layer|16711680|1|0,0;40,0;40,40;0,40",
            maskRow,
        ].join("\n");
    assert.throws(
        () => convert(section("K|0|0||a|1|0,0;20,0;20,20;0,20")),
        /invalid Lottie mask in Lottie symbol sym at frame 1/,
    );
    assert.throws(() => convert(section("K|0|0|0|c|1|0,0;20,0;20,20;0,20")), /invalid Lottie mask/);
    // A symbol K row uses symbol-local frames, so a row past the definition is refused.
    assert.throws(() => convert(section("K|1|0|0|a|1|0,0;20,0;20,20;0,20")), /outside the timeline/);
});

test("convert refuses duplicate and misordered K rows inside a symbol section", () => {
    /**
     * Builds one symbol section holding the supplied K rows.
     * @param maskRows K rows to place in the section.
     * @returns Extraction payload.
     */
    const section = (maskRows: string[]) =>
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|1|0|0",
            "A|sym|Sym|1|0|0",
            "S|0|0|Layer|16711680|1|0,0;40,0;40,40;0,40",
            ...maskRows,
        ].join("\n");
    const add = "K|0|0|0|a|1|0,0;20,0;20,20;0,20";
    assert.throws(() => convert(section([add, add])), /duplicate Lottie mask entries/);
    // A subtractive entry may not precede the additive one it cuts.
    assert.throws(
        () => convert(section(["K|0|0|0|s|1|0,0;20,0;20,20;0,20"])),
        /subtractive Lottie mask entry without an additive entry/,
    );
    // Entry indexes must name a contiguous add-then-subtract list.
    assert.throws(
        () => convert(section(["K|0|0|0|a|1|0,0;20,0;20,20;0,20", "K|0|0|2|a|1|30,0;50,0;50,20;30,20"])),
        /non-contiguous Lottie mask entry/,
    );
});

test("convert writes additive entries then subtractive holes in wire order", () => {
    const result = convert(
        [
            meta,
            rectangle(0),
            maskEntry(0, "0,0;40,0;40,40;0,40"),
            maskEntry(0, "10,10;20,10;20,20;10,20", 1, "s"),
            rectangle(1),
            maskEntry(1, "0,0;40,0;40,40;0,40"),
            maskEntry(1, "10,10;20,10;20,20;10,20", 1, "s"),
        ].join("\n"),
    );
    const masks = result.animation.layers[0].masksProperties ?? [];
    assert.equal(masks.length, 2);
    assert.deepEqual(
        masks.map((entry) => entry.mode),
        ["a", "s"],
    );
    assert.equal(masks[0].pt.a, 0);
    assert.equal(masks[1].pt.a, 0);
    const add = masks[0].pt.k as { v: [number, number][] };
    const hole = masks[1].pt.k as { v: [number, number][] };
    assert.deepEqual(add.v, [
        [0, 0],
        [40, 0],
        [40, 40],
        [0, 40],
    ]);
    assert.deepEqual(hole.v, [
        [10, 10],
        [20, 10],
        [20, 20],
        [10, 20],
    ]);
});

test("convert pads each animated mask entry independently", () => {
    const result = convert(
        [
            threeFrameMeta,
            rectangle(0),
            maskEntry(0, "0,0;20,0;20,20;0,20"),
            maskEntry(0, "10,10;20,10;20,20;10,20", 1, "s"),
            rectangle(1),
            maskEntry(1, pentagon),
            maskEntry(1, "10,10;20,10;20,20;10,20", 1, "s"),
            rectangle(2),
            maskEntry(2, hexagon),
            maskEntry(2, "10,10;20,10;20,20;10,20", 1, "s"),
        ].join("\n"),
    );
    const masks = result.animation.layers[0].masksProperties ?? [];
    assert.equal(masks.length, 2);
    const addKeys = masks[0].pt.k as { s: { v: [number, number][] }[] }[];
    assert.deepEqual(
        addKeys.map((key) => key.s[0].v.length),
        [6, 6, 6, 6],
    );
    // The static hole keeps one path value rather than being padded to the add entry's count.
    assert.equal(masks[1].pt.a, 0);
});

test("convert refuses one mask entry whose mode changes between frames", () => {
    assert.throws(
        () =>
            convert(
                [
                    meta,
                    rectangle(0),
                    maskEntry(0, "0,0;20,0;20,20;0,20"),
                    rectangle(1),
                    maskEntry(1, "0,0;20,0;20,20;0,20", 0, "s"),
                ].join("\n"),
            ),
        /mixed Lottie mask modes in slot 0/,
    );
});

test("convert refuses a non-contiguous mask entry index", () => {
    assert.throws(
        () =>
            convert(
                [
                    meta,
                    rectangle(0),
                    maskEntry(0, "0,0;20,0;20,20;0,20"),
                    maskEntry(0, "10,10;20,10;20,20;10,20", 2, "s"),
                    rectangle(1),
                    maskEntry(1, "0,0;20,0;20,20;0,20"),
                    maskEntry(1, "10,10;20,10;20,20;10,20", 2, "s"),
                ].join("\n"),
            ),
        /non-contiguous Lottie mask entry in slot 0/,
    );
});

test("convert refuses an additive mask entry after a subtractive one", () => {
    const fill = "0,0;40,0;40,40;0,40";
    const hole = "10,10;20,10;20,20;10,20";
    const secondFill = "50,0;90,0;90,40;50,40";
    assert.throws(
        () =>
            convert(
                [
                    meta,
                    rectangle(0),
                    maskEntry(0, fill),
                    maskEntry(0, hole, 1, "s"),
                    maskEntry(0, secondFill, 2, "a"),
                    rectangle(1),
                    maskEntry(1, fill),
                    maskEntry(1, hole, 1, "s"),
                    maskEntry(1, secondFill, 2, "a"),
                ].join("\n"),
            ),
        /additive Lottie mask entry after a subtractive one in slot 0/,
    );
});

test("convert refuses a subtractive mask entry without an additive entry", () => {
    const fill = "0,0;40,0;40,40;0,40";
    const hole = "10,10;20,10;20,20;10,20";
    assert.throws(
        () =>
            convert(
                [
                    meta,
                    rectangle(0),
                    maskEntry(0, hole, 0, "s"),
                    maskEntry(0, fill, 1),
                    rectangle(1),
                    maskEntry(1, hole, 0, "s"),
                    maskEntry(1, fill, 1),
                ].join("\n"),
            ),
        /subtractive Lottie mask entry without an additive entry in slot 0/,
    );
});

test("convert shifts every animated symbol mask key by the comp viewport offset", () => {
    const result = convert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|2|0|1",
            "A|sym|Sym|2|5|5",
            "S|0|0|Layer|16711680|1|0,0;40,0;40,40;0,40",
            "K|0|0|0|a|1|0,0;20,0;20,20;0,20",
            "S|1|0|Layer|16711680|1|0,0;40,0;40,40;0,40",
            "K|1|0|0|a|1|10,10;30,10;30,30;10,30",
        ].join("\n"),
    );
    const mask = result.animation.assets[0].layers[0].masksProperties?.[0];
    assert.ok(mask);
    assert.equal(mask.pt.a, 1, "differing per-frame contours stay animated");
    const keys = mask.pt.k as { s: { v: [number, number][] }[] }[];
    assert.equal(keys.length, 3, "one key per frame plus the terminal key");
    // Every key moved by the A row's 5,5 viewport offset, including the terminal key.
    assert.deepEqual(keys[0].s[0].v, [
        [5, 5],
        [25, 5],
        [25, 25],
        [5, 25],
    ]);
    assert.deepEqual(keys[1].s[0].v, [
        [15, 15],
        [35, 15],
        [35, 35],
        [15, 35],
    ]);
    assert.deepEqual(keys[2].s[0].v, keys[1].s[0].v);
});
