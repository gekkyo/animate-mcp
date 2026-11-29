import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { parseExtraction } from "../../src/tools/lottie/protocol.js";
import { motionFadeXml, motionTransformXml, rotation, transformPose } from "./group-helpers.js";
import { runExportLottieJsfl } from "./harness.js";

test("production JSFL rows round-trip through the extraction protocol", async () => {
    const { result, error } = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "round",
                miterLimit: 3,
            },
        })),
    });
    assert.equal(error, undefined);
    const extraction = parseExtraction(String(result), false);
    assert.equal(extraction.path, "/tmp/movie.fla");
    assert.equal(extraction.name, "movie.fla");
    assert.equal(extraction.frameRate, 24);
    assert.equal(extraction.width, 100);
    assert.equal(extraction.height, 100);
    assert.equal(extraction.frames.length, 2);
    assert.deepEqual(extraction.frames[0]["0:0"]?.stroke, {
        color: [255, 0, 0],
        alpha: 255,
        width: 4,
        cap: 1,
        join: 2,
        miterLimit: 3,
    });
});

test("protocol rejects invalid tags, missing document paths, and malformed rows", () => {
    assert.throws(() => parseExtraction("INVALID|/tmp/movie.fla|movie.fla|24|550|400|3|0|2", false));
    assert.throws(() => parseExtraction("META||movie.fla|24|550|400|3|0|2", false), /saved document/);
    assert.throws(
        () => parseExtraction("META|%2Ftmp%2Fmovie.fla|movie.fla|24|550|400|3|0|2\nS|0|0|Layer|1|1", false),
        /Incomplete rectangle/,
    );
    for (const row of ["D|0|Layer|text", "D|0|Layer|tween-baked|"]) {
        assert.throws(
            () => parseExtraction(`META|/tmp/movie.fla|movie.fla|24|550|400|3|0|2\n${row}`, false),
            /invalid diagnostic/,
        );
    }
});

test("protocol parses symbol sections and nested instance rows", () => {
    const parsed = parseExtraction(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3",
            "I|1|outer|Outer|loop|0|0|4|1|0|0|1|50|100|100",
            "A|outer|OuterSymbol|3|0|0",
            "S|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10",
            "I|0|inner|Inner|single|1|0|3|2|0|0|2|40|20|100",
            "A|inner|InnerSymbol|1|0|0",
            "S|0|0|InnerLayer|65280|1|0,0;5,0;5,5;0,5",
        ].join("\n"),
        false,
    );
    // A reference may name a symbol defined in a later section.
    assert.deepEqual(parsed.instances, [
        {
            index: 1,
            symbol: "outer",
            name: "Outer",
            playback: "loop",
            firstFrame: 0,
            visibleStart: 0,
            visibleEnd: 4,
            matrix: { a: 1, b: 0, c: 0, d: 1, tx: 50, ty: 100 },
            alpha: 100,
        },
    ]);
    assert.deepEqual(
        parsed.symbols.map(({ id, name, frames, instances }) => [
            id,
            name,
            frames.length,
            Object.keys(frames[0]),
            instances.length,
        ]),
        [
            ["outer", "OuterSymbol", 3, ["0:0"], 1],
            ["inner", "InnerSymbol", 1, ["0:0"], 0],
        ],
    );
    assert.equal(parsed.symbols[0].frames[0]["0:0"]?.layer, "OuterLayer");
    assert.deepEqual(parsed.symbols[0].instances[0], {
        index: 0,
        symbol: "inner",
        name: "Inner",
        playback: "single",
        firstFrame: 1,
        visibleStart: 0,
        visibleEnd: 3,
        matrix: { a: 2, b: 0, c: 0, d: 2, tx: 40, ty: 20 },
        alpha: 100,
    });
    assert.deepEqual(parsed.frames, [{}, {}, {}, {}]);
});

test("protocol parses flattened layer opacity rows in both scopes", () => {
    const parsed = parseExtraction(
        ["META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3", "O|1|0|40", "A|outer|OuterSymbol|3|0|0", "O|2|1|25"].join(
            "\n",
        ),
        false,
    );
    // Stage rows store the range-local frame; symbol rows use their own local frame.
    assert.deepEqual(parsed.opacities, [{ frame: 1, slot: 0, alpha: 40 }]);
    assert.deepEqual(parsed.symbols[0].opacities, [{ frame: 2, slot: 1, alpha: 25 }]);
});

test("protocol parses and validates layer opacity curves", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3";
    const key = "0,70,0.5,77.5,0,70;2,100,0,100,-0.5,92.5";
    const parsed = parseExtraction([meta, `C|0|2|0|${key}`].join("\n"), false);
    assert.deepEqual(parsed.opacityCurves, [
        {
            start: 0,
            end: 2,
            slot: 0,
            keys: [
                { frame: 0, value: 70, nextDelta: 0.5, nextValue: 77.5, previousDelta: 0, previousValue: 70 },
                { frame: 2, value: 100, nextDelta: 0, nextValue: 100, previousDelta: -0.5, previousValue: 92.5 },
            ],
        },
    ]);
    const symbol = parseExtraction([meta, "A|sym|Sym|3|0|0", `C|0|2|1|${key}`].join("\n"), false);
    assert.equal(symbol.symbols[0].opacityCurves.length, 1);
    for (const row of [
        "C|0|2|0|0,70,0.5,77.5,0,70",
        "C|0|2|0|2,100,0,100,-0.5,92.5;0,70,0.5,77.5,0,70",
        "C|0|2|0|0,70,0.5,77.5,0,70;3,100,0,100,-0.5,92.5",
        "C|0|2|0|0,70,-0.5,77.5,0,70;2,100,0,100,-0.5,92.5",
        "C|0|2|0|0,70,0.5,77.5,0,70;2,100,0,100,-0.5,92.5;",
    ]) {
        assert.throws(() => parseExtraction([meta, row].join("\n"), false), /opacity curve/, row);
    }
    assert.throws(
        () => parseExtraction([meta, `C|0|2|0|${key}`, `C|0|2|0|${key}`].join("\n"), false),
        /duplicate Lottie layer opacity curve/,
    );
});

test("every frame-carrying row type is read in scope-local frames", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|8|2|6";
    const cases: Array<{ name: string; row: string; read: (parsed: ReturnType<typeof parseExtraction>) => unknown }> = [
        {
            name: "S",
            row: "S|2|0|Layer|#123456|1|20,20;80,20;80,80;20,80",
            read: (p) => p.frames[0]["0:0"] !== undefined,
        },
        { name: "O", row: "O|2|0|50", read: (p) => p.opacities[0] },
        {
            name: "C",
            row: "C|2|3|0|2,100,0.5,85,0,100;3,70,0,70,-0.5,85",
            read: (p) => p.opacityCurves[0],
        },
        { name: "E", row: "E|2|4|1|50", read: (p) => p.easeSpans[0] },
        { name: "G", row: "G|2|4|2|50|0|0|10|20|0|100|100|30|40|0|100|100|Layer", read: (p) => p.groupSpans[0] },
        { name: "D", row: "D|2|Layer|tween-baked|motion", read: (p) => p.diagnostics[0] },
    ];
    const expected: Record<string, unknown> = {
        S: true,
        O: { frame: 0, slot: 0, alpha: 50 },
        C: {
            start: 0,
            end: 1,
            slot: 0,
            keys: [
                { frame: 0, value: 100, nextDelta: 0.5, nextValue: 85, previousDelta: 0, previousValue: 100 },
                { frame: 1, value: 70, nextDelta: 0, nextValue: 70, previousDelta: -0.5, previousValue: 85 },
            ],
        },
        E: { start: 0, end: 2, slot: "1:0", ease: 50 },
        G: {
            start: 0,
            end: 2,
            slot: "2:0",
            ease: 50,
            item: "Layer",
            anchor: { x: 0, y: 0 },
            startTransform: { x: 10, y: 20, rotation: 0, scaleX: 100, scaleY: 100 },
            endTransform: { x: 30, y: 40, rotation: 0, scaleX: 100, scaleY: 100 },
        },
        // Diagnostics stay at absolute 1-based frames: convert adds the range offset to its own rows.
        D: { frame: 3, layer: "Layer", kind: "tween-baked", reason: "motion" },
    };
    for (const { name, row, read } of cases) {
        assert.deepEqual(read(parseExtraction([meta, row].join("\n"), false)), expected[name], name);
    }
});

test("several opacity curves in one slot convert with a range offset", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|8|2|6";
    /**
     * Builds one wire shape row at an absolute frame.
     * @param frame Absolute timeline frame.
     * @returns Wire shape row.
     */
    const shapeRow = (frame: number) => `S|${frame}|0|Layer|#123456|1|20,20;80,20;80,80;20,80`;
    const rows = [
        ...[2, 3, 4, 5, 6].map(shapeRow),
        "C|2|3|0|2,100,0.5,85,0,100;3,70,0,70,-0.5,85",
        "C|5|6|0|5,70,0.5,50,0,70;6,50,0,50,-0.5,60",
    ];
    const layer = convert([meta, ...rows].join("\n")).animation.layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [70], o: { x: 0.5, y: 0.5 }, i: { x: 0.5, y: 0.5 } },
            { t: 1, s: [70], h: 1 },
            { t: 2, s: [100], h: 1 },
            { t: 3, s: [70], e: [50], o: { x: 0.5, y: 1 }, i: { x: 0.5, y: 0.5 } },
            { t: 4, s: [50] },
        ],
    });
});

test("protocol reads layer opacity curve keys in scope-local frames", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|6|2|4";
    const parsed = parseExtraction([meta, "C|2|4|0|2,100,0.5,85,0,100;4,70,0,70,-0.5,85"].join("\n"), false);
    assert.deepEqual(parsed.opacityCurves, [
        {
            start: 0,
            end: 2,
            slot: 0,
            keys: [
                { frame: 0, value: 100, nextDelta: 0.5, nextValue: 85, previousDelta: 0, previousValue: 100 },
                { frame: 2, value: 70, nextDelta: 0, nextValue: 70, previousDelta: -0.5, previousValue: 85 },
            ],
        },
    ]);
});

test("protocol parses Motion transform anchors and curves in scope-local frames", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|6|2|4";
    const rows = [
        "T|2|0|40|50",
        "M|2|4|0|p|2,140,110,0,0.5,240,135,0,140,110;4,340,160,0,0,340,160,-0.5,340,160",
        "M|2|4|0|r|2,0,0,0,0.5,30,0,0,0,0;4,60,0,0,0,60,0,-0.5,60,0",
        "M|2|4|0|s|2,100,100,0,0.5,125,125,0,100,100;4,150,150,0,0,150,150,-0.5,150,150",
    ];
    const parsed = parseExtraction([meta, ...rows].join("\n"), false);
    assert.deepEqual(parsed.transformAnchors, [{ start: 0, slot: 0, x: 40, y: 50 }]);
    assert.deepEqual(
        parsed.transformCurves.map(({ property }) => property),
        ["p", "r", "s"],
    );
    assert.deepEqual(parsed.transformCurves[0], {
        start: 0,
        end: 2,
        slot: 0,
        property: "p",
        keys: [
            {
                frame: 0,
                x: 140,
                y: 110,
                hold: false,
                nextDelta: 0.5,
                nextX: 240,
                nextY: 135,
                previousDelta: 0,
                previousX: 140,
                previousY: 110,
            },
            {
                frame: 2,
                x: 340,
                y: 160,
                hold: false,
                nextDelta: 0,
                nextX: 340,
                nextY: 160,
                previousDelta: -0.5,
                previousX: 340,
                previousY: 160,
            },
        ],
    });
});

test("protocol validates Motion transform curves and rejects mismatched X/Y easing", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|6|0|4";
    const valid = "M|0|2|0|p|0,140,110,0,0.5,240,135,0,140,110;2,340,160,0,0,340,160,-0.5,340,160";
    for (const row of [
        // The Y outgoing value handle no longer matches the X curve.
        "M|0|2|0|p|0,140,110,0,0.5,240,145,0,140,110;2,340,160,0,0,340,160,-0.5,340,160",
        // Keys must start and end on the row's frames.
        "M|0|2|0|p|0,140,110,0,0.5,240,135,0,140,110;3,340,160,0,0,340,160,-0.5,340,160",
        // An outgoing time handle longer than its segment cannot be written.
        "M|0|2|0|p|0,140,110,0,3,240,135,0,140,110;2,340,160,0,0,340,160,-0.5,340,160",
        // The hold flag is 0 or 1.
        "M|0|2|0|p|0,140,110,2,0.5,240,135,0,140,110;2,340,160,0,0,340,160,-0.5,340,160",
    ]) {
        assert.throws(() => parseExtraction([meta, row].join("\n"), false), /Motion transform/, row);
    }
    assert.doesNotThrow(() => parseExtraction([meta, valid].join("\n"), false));
    // One dimension may stay flat: the moving dimension's easing carries both.
    assert.doesNotThrow(() =>
        parseExtraction(
            [meta, "M|0|2|0|p|0,140,110,0,0.5,240,110,0,140,110;2,340,110,0,0,340,110,-0.5,340,110"].join("\n"),
            false,
        ),
    );
    assert.throws(
        () => parseExtraction([meta, valid, valid].join("\n"), false),
        /duplicate Lottie Motion transform curve/,
    );
    assert.throws(
        () => parseExtraction([meta, "T|0|0|40|50", "T|0|0|40|50"].join("\n"), false),
        /duplicate Lottie Motion transform point/,
    );
});

test("protocol rejects duplicate layer opacity rows in one scope frame", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3";
    assert.throws(
        () => parseExtraction([meta, "O|1|0|40", "O|1|0|30"].join("\n"), false),
        /duplicate Lottie layer opacity 0:2/,
    );
    assert.throws(
        () => parseExtraction([meta, "A|outer|OuterSymbol|3|0|0", "O|2|1|40", "O|2|1|30"].join("\n"), false),
        /duplicate Lottie layer opacity 1:3/,
    );
});

test("protocol parses a MovieClip instance's simulated playhead per visible frame", () => {
    const parsed = parseExtraction(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3",
            "I|0|outer|Outer|movieclip|0|0|4|1|0|0|1|0|0|100|0,1,2,2",
            "A|outer|OuterSymbol|3|0|0",
            "S|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10",
        ].join("\n"),
        false,
    );
    assert.equal(parsed.instances[0].playback, "movieclip");
    assert.deepEqual(parsed.instances[0].playheads, [0, 1, 2, 2]);
});

test("protocol parses symbol-scope tween spans in symbol-local frames", () => {
    const parsed = parseExtraction(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3",
            "A|outer|OuterSymbol|6|12.5|7",
            "S|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10",
            "E|0|3|0|25",
            "G|3|5|0|0|5|6|10|20|0|1|1|30|40|90|2|0.5|OuterLayer",
            "D|1|OuterLayer|tween-baked|classic",
        ].join("\n"),
        false,
    );
    assert.deepEqual(parsed.symbols[0].easeSpans, [{ start: 0, end: 3, slot: "0:0", ease: 25 }]);
    assert.deepEqual(parsed.symbols[0].groupSpans, [
        {
            start: 3,
            end: 5,
            slot: "0:0",
            ease: 0,
            item: "OuterLayer",
            anchor: { x: 5, y: 6 },
            startTransform: { x: 10, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
            endTransform: { x: 30, y: 40, rotation: 90, scaleX: 2, scaleY: 0.5 },
        },
    ]);
    // Symbol diagnostics keep their own timeline's 1-based frames.
    assert.deepEqual(parsed.symbols[0].diagnostics, [
        { frame: 2, layer: "OuterLayer", kind: "tween-baked", reason: "classic" },
    ]);
    assert.equal(parsed.symbols[0].offsetX, 12.5);
    assert.equal(parsed.symbols[0].offsetY, 7);
    assert.deepEqual(parsed.diagnostics, []);
});

test("protocol rejects malformed symbol definitions, instances and scoped rows", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3";
    const symbol = "A|outer|OuterSymbol|4|0|0\nS|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10";
    /**
     * Parses rows after the standard metadata header.
     * @param rows Extraction records.
     * @returns Parsed extraction.
     */
    const run = (rows: string[]) => parseExtraction([meta, ...rows].join("\n"), false);
    for (const row of [
        "I|0|outer|Outer|loop|0|0|4|1|0|0|1|50",
        "I|0|outer|Outer|loop|0|0|4|1|0|0|1|50|",
        "I|-1|outer|Outer|loop|0|0|4|1|0|0|1|50|100",
        "I|0||Outer|loop|0|0|4|1|0|0|1|50|100",
        "I|0|outer|Outer|slow|0|0|4|1|0|0|1|50|100",
        "I|0|outer|Outer|loop|-1|0|4|1|0|0|1|50|100",
        "I|0|outer|Outer|loop|0.5|0|4|1|0|0|1|50|100",
        "I|0|outer|Outer|loop|0|-1|4|1|0|0|1|50|100",
        "I|0|outer|Outer|loop|0|0|0|1|0|0|1|50|100",
        "I|0|outer|Outer|loop|0|3|2|1|0|0|1|50|100",
        "I|0|outer|Outer|loop|0|0.5|4|1|0|0|1|50|100",
        "I|0|outer|Outer|loop|0|0||1|0|0|1|50|100",
        "I|0|outer|Outer|loop|0|0|5|1|0|0|1|50|100",
        // A MovieClip row carries its simulated playhead per visible frame and no other row does.
        "I|0|outer|Outer|movieclip|0|0|4|1|0|0|1|50|100",
        "I|0|outer|Outer|movieclip|0|0|4|1|0|0|1|50|100|",
        "I|0|outer|Outer|movieclip|0|0|4|1|0|0|1|50|100|0,1,2",
        "I|0|outer|Outer|movieclip|0|0|4|1|0|0|1|50|100|0,1,2,x",
        "I|0|outer|Outer|loop|0|0|4|1|0|0|1|50|100|0,1,2,3",
        "A|outer|",
        "A|outer|OuterSymbol",
        "A||OuterSymbol|4",
        "A|outer|OuterSymbol|0|0|0",
        "A|outer|OuterSymbol|4.5|0|0",
        "A|outer|OuterSymbol|4|0",
        "A|outer|OuterSymbol|4|-1|0",
        "A|outer|OuterSymbol|4|0|NaN",
        "A|outer|OuterSymbol|4|0|0|1",
    ]) {
        assert.throws(() => run([symbol, row]), /invalid Lottie symbol/, row);
    }
    assert.throws(() => run([symbol, "A|outer|Other|4|0|0"]), /invalid Lottie symbol definition/);
    assert.throws(() => run([symbol, "I|0|missing|Missing|loop|0|0|4|1|0|0|1|0|0|100"]), /undefined Lottie symbol/);
    // A playhead must address an inner frame of the definition it names.
    assert.throws(
        () => run([symbol, "I|0|outer|Outer|movieclip|0|0|4|1|0|0|1|0|0|100|0,1,2,4"]),
        /outside the timeline of outer/,
    );
    assert.throws(
        () =>
            run([
                "A|outer|OuterSymbol|4|0|0",
                "S|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10",
                "S|0|0|Other|1|1|0,0;1,0;1,1;0,1",
            ]),
        /duplicate shape slot/,
    );
    // Symbol rows use symbol-local frames and the symbol's own timeline length.
    assert.throws(() => run([symbol, "S|4|0|OuterLayer|255|1|0,0;20,0;20,10;0,10"]), /outside the timeline/);
    assert.throws(() => run([symbol, "E|0|4|0|0"]), /invalid Lottie ease span/);
    assert.throws(() => run([symbol, "E|0||0|0"]), /invalid Lottie ease span in Lottie symbol outer at frame 1/);
    assert.throws(() => run([symbol, "G|0|4|0|0|0|0|0|0|0|1|1|9|0|0|1|1|OuterLayer"]), /invalid Lottie group span/);
    assert.throws(() => run([symbol, "D|0|OuterLayer|tween-baked|"]), /invalid diagnostic/);
});

test("protocol rejects malformed Classic easing rows", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3";
    for (const row of [
        "E|0|2|0",
        "E||2|0|0",
        "E|0||0|0",
        "E|0|2.5|0|0",
        "E|0|1|0|0",
        "E|0|4|0|0",
        "E|0|2||0",
        "E|0|2|0.5|0",
        "E|0|2|-1|0",
        "E|0|2|0|",
        "E|0|2|0|Infinity",
        "E|0|2|0|101",
        "E|0|2|0|-101",
    ]) {
        assert.throws(() => parseExtraction(`${meta}\n${row}`, false), /invalid Lottie ease span/, row);
    }
});

test("protocol accepts a group span starting before the requested range", () => {
    // META: 8 timeline frames, requested 2..5. A row frame before 2 is accepted only for G, and only
    // when its terminal reaches past the range start.
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|8|2|5";
    const parsed = parseExtraction(`${meta}\nG|0|5|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5|Layer`, false);
    assert.equal(parsed.groupSpans[0].start, -2);
    assert.equal(parsed.groupSpans[0].end, 3);
    for (const row of [
        // The terminal equals the range start, so the span lies entirely before the range.
        "G|0|2|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5|Layer",
        // Compact spans need both endpoints inside the range.
        "E|0|3|2|0",
        // A negative absolute frame is never a valid span start.
        "G|-1|5|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5|Layer",
    ]) {
        assert.throws(() => parseExtraction(`${meta}\n${row}`, false), /outside the requested frame range/, row);
    }
});

test("protocol parses and validates group transform rows", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3";
    const parsed = parseExtraction(`${meta}\nG|0|3|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5|Layer`, false);
    assert.deepEqual(parsed.groupSpans, [
        {
            start: 0,
            end: 3,
            slot: "2:0",
            ease: 25,
            item: "Layer",
            anchor: { x: 10, y: 20 },
            startTransform: { x: 30, y: 40, rotation: 0, scaleX: 1, scaleY: 1 },
            endTransform: { x: 50, y: 60, rotation: 90, scaleX: 2, scaleY: 0.5 },
        },
    ]);
    for (const row of [
        "G|0|3|2|25|10|20|30|40|0|1|1|50|60|90|2",
        "G|0|3|2|101|10|20|30|40|0|1|1|50|60|90|2|1|Layer",
        "G|0|1|2|0|10|20|30|40|0|1|1|50|60|90|2|1|Layer",
    ]) {
        assert.throws(() => parseExtraction(`${meta}\n${row}`, false), /invalid Lottie group span/);
    }
    // A degenerate G row (terminal === start) is an explicit hold key at that frame.
    const hold = parseExtraction(`${meta}\nG|2|2|2|0|10|20|30|40|0|1|1|30|40|0|1|1|Layer`, false);
    assert.deepEqual(hold.groupSpans[0], {
        start: 2,
        end: 2,
        slot: "2:0",
        ease: 0,
        item: "Layer",
        anchor: { x: 10, y: 20 },
        startTransform: { x: 30, y: 40, rotation: 0, scaleX: 1, scaleY: 1 },
        endTransform: { x: 30, y: 40, rotation: 0, scaleX: 1, scaleY: 1 },
    });
    assert.throws(
        () => parseExtraction(`${meta}\nG|2|1|2|0|10|20|30|40|0|1|1|30|40|0|1|1|Layer`, false),
        /invalid Lottie group span/,
    );
    // A span may end after the exported range but must stay inside the timeline.
    const clippedMeta = "META|/tmp/movie.fla|movie.fla|24|550|400|8|0|3";
    const clipped = parseExtraction(`${clippedMeta}\nG|0|5|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5|Layer`, false);
    assert.equal(clipped.groupSpans[0].end, 5);
    // E is asymmetric on purpose: a compact path is two keys, so its terminal must be exported.
    assert.throws(() => parseExtraction(`${clippedMeta}\nE|0|5|2|25`, false), /invalid Lottie ease span/);
    assert.throws(
        () => parseExtraction(`${clippedMeta}\nG|0|8|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5|Layer`, false),
        /invalid Lottie group span/,
    );
});

test("every wire row family from real JSFL parses and converts without drift", async () => {
    const families = new Set<string>();
    /**
     * Runs the production JSFL and feeds its rows through the real parser and converter.
     * @param options Harness fixture settings.
     * @param read Asserts the parsed scope this fixture contributes.
     * @returns Nothing.
     */
    const conformance = async (
        options: Parameters<typeof runExportLottieJsfl>[0],
        read: (parsed: ReturnType<typeof parseExtraction>) => void,
    ) => {
        const { result, error } = await runExportLottieJsfl(options);
        assert.equal(error, undefined, String(error));
        const raw = String(result);
        for (const row of raw.split("\n")) {
            families.add(row.slice(0, row.indexOf("|")));
        }
        const parsed = parseExtraction(raw, false);
        // Conversion reads the same payload the protocol accepted, so a row it drops would drift here.
        const lottie = convert(raw);
        assert.equal(lottie.frameCount, parsed.frames.length);
        assert.equal(lottie.frameRate, parsed.frameRate);
        read(parsed);
    };
    // META + S: the unauthored stage is one layer holding one solid rectangle.
    await conformance({}, (parsed) => {
        assert.equal(parsed.path, "/tmp/movie.fla");
        assert.equal(parsed.name, "movie.fla");
        assert.equal(parsed.frames[0]["0:0"]?.layer, "Shapes");
    });
    // A + I: a placed Graphic takes an instance row and its definition a symbol section.
    await conformance({ symbols: [{ name: "Move" }], parentFrameCount: 2 }, (parsed) => {
        assert.deepEqual(
            parsed.symbols.map((symbol) => symbol.id),
            ["Move"],
        );
        assert.equal(parsed.instances[0]?.symbol, "Move");
    });
    // T + M: a Motion span's pivot and p/r/s curves.
    await conformance(
        {
            symbols: [{ name: "Move" }],
            parentFrameCount: 3,
            tweenSpan: {
                start: 0,
                end: 2,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml({
                    x: [0, 200],
                    y: [0, 50],
                    rotation: [0, 60],
                    scale: [100, 150],
                }),
                matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
            },
        },
        (parsed) => {
            assert.deepEqual(parsed.transformAnchors, [{ start: 0, slot: 0, x: 40, y: 50 }]);
            assert.deepEqual(
                parsed.transformCurves.map(({ property }) => property),
                ["p", "r", "s"],
            );
        },
    );
    // C + D: a Motion alpha fade becomes one curve, and each sampled frame keeps its bake diagnostic.
    await conformance(
        {
            symbols: [{ name: "Move" }],
            parentFrameCount: 3,
            tweenSpan: {
                start: 0,
                end: 2,
                motionObject: true,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                motionXML: motionFadeXml(100, 0, 2),
                matrices: Array.from({ length: 3 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
            },
        },
        (parsed) => {
            assert.equal(parsed.opacityCurves.length, 1);
            assert.equal(parsed.diagnostics.length, 3);
            assert.ok(parsed.diagnostics.every(({ kind, reason }) => kind === "tween-baked" && reason === "motion"));
        },
    );
    // O: an ineligible instance flattens, so its alpha rides on the shape layer.
    await conformance(
        {
            symbols: [
                {
                    name: "Fade",
                    matrix: { a: 1, b: 0, c: 0.05, d: 1, tx: 0, ty: 0 },
                    colorMode: "alpha",
                    colorAlphaPercent: 40,
                },
            ],
            parentFrameCount: 2,
        },
        (parsed) => {
            assert.deepEqual(parsed.opacities[0], { frame: 0, slot: 0, alpha: 40 });
        },
    );
    // E: a supported Classic ease keeps the compact two-key span.
    await conformance(
        {
            symbols: [{ name: "Move" }],
            parentFrameCount: 3,
            tweenSpan: { start: 0, end: 2, ease: -100, matrices: [0, 25, 100].map((x) => rotation(0, x, 0)) },
        },
        (parsed) => {
            assert.deepEqual(parsed.easeSpans, [{ start: 0, end: 2, slot: "0:0", ease: -100 }]);
        },
    );
    // G: a rotating Classic span becomes one group-transform span.
    await conformance(
        {
            symbols: [{ name: "Move" }],
            parentFrameCount: 4,
            tweenSpan: {
                start: 0,
                end: 3,
                ease: 0,
                matrices: [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)],
            },
        },
        (parsed) => {
            assert.equal(parsed.groupSpans.length, 1);
            assert.equal(parsed.groupSpans[0].slot, "0:0");
            assert.equal(parsed.groupSpans[0].end, 3);
        },
    );
    assert.deepEqual([...families].sort(), ["A", "C", "D", "E", "G", "I", "M", "META", "O", "S", "T"]);
});

// The protocol.ts header comment is the column authority; this table is its executable copy.
const ROW_COLUMNS: Record<string, number[]> = {
    META: [9],
    A: [6],
    D: [5],
    I: [15, 16],
    O: [4],
    T: [5],
    M: [6],
    C: [5],
    E: [5],
    G: [18],
    S: [13],
};

test("every row the production JSFL writes matches the wire column table", async () => {
    const symbolCurve = { name: "Move" };
    const runs = [
        // S with strokes, A/I/D rows
        await runExportLottieJsfl({
            symbols: [{ name: "Box", contents: [["shape"], ["shape"]], innerGradientFill: true }],
        }),
        // E: a compact eased span
        await runExportLottieJsfl({
            parentFrameCount: 3,
            symbols: [symbolCurve],
            tweenSpan: { start: 0, end: 2, ease: -100, matrices: [0, 25, 100].map((x) => rotation(0, x, 0)) },
        }),
        // G, O, I (16 columns, MovieClip playhead) and D: a MovieClip alpha span with an end swap
        await runExportLottieJsfl({
            parentFrameCount: 7,
            symbols: [
                { name: "EndA", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] },
                { name: "EndB", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] },
            ],
            tweenSpan: {
                start: 0,
                end: 6,
                ease: 20,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                endColorMode: "alpha",
                endColorAlphaPercent: 25,
                convertedAlphaPercents: [100, 88, 75, 63, 50, 38, 25],
                endLibraryItem: "EndB",
                matrices: Array.from({ length: 7 }, () => rotation(0, 10, 0)),
            },
        }),
        // T and M: a Motion transform span
        await runExportLottieJsfl({
            parentFrameCount: 3,
            symbols: [{ name: "Move" }],
            tweenSpan: {
                start: 0,
                end: 2,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
                matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
            },
        }),
        // C: a Motion alpha curve
        await runExportLottieJsfl({
            parentFrameCount: 3,
            symbols: [{ name: "Fade" }],
            tweenSpan: {
                start: 0,
                end: 2,
                motionObject: true,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                motionXML: motionFadeXml(100, 0, 2),
                matrices: [0, 1, 2].map(() => rotation(0, 10, 0)),
            },
        }),
    ];
    const seen = new Set<string>();
    for (const run of runs) {
        assert.equal(run.error, undefined, String(run.error));
        for (const row of String(run.result).split("\n")) {
            const fields = row.split("|");
            const allowed = ROW_COLUMNS[fields[0]];
            assert.ok(allowed, `unknown row type: ${row}`);
            assert.ok(allowed.includes(fields.length), `${fields[0]} has ${fields.length} columns: ${row}`);
            seen.add(fields[0]);
        }
    }
    // A table entry no scenario writes would check nothing.
    assert.deepEqual([...seen].sort(), Object.keys(ROW_COLUMNS).sort());
});

test("protocol rejects an S row with extra columns and a META row that is not 9 columns", () => {
    const meta = "META|%2Ftmp%2Fmovie.fla|movie.fla|24|550|400|3|0|2";
    const shape = "S|0|0|Layer|1|1|0,0;20,0;20,10;0,10";
    // 12 and 13 columns parse; a 14th is not part of the grammar.
    assert.doesNotThrow(() => parseExtraction(`${meta}\n${shape}|||||`, false));
    assert.doesNotThrow(() => parseExtraction(`${meta}\n${shape}||||||0`, false));
    assert.throws(() => parseExtraction(`${meta}\n${shape}||||||0|extra`, false), /Incomplete rectangle/);
    assert.throws(() => parseExtraction(`${meta}|extra\n${shape}`, false), /saved document/);
    assert.throws(() => parseExtraction("META|%2Ftmp%2Fmovie.fla|movie.fla|24|550|400|3|0\n", false), /saved document/);
});

test("the exporter writes META first, then stage rows, then the A sections", async () => {
    const scenarios: Record<string, Parameters<typeof runExportLottieJsfl>[0]> = {
        range: {
            parentFrameCount: 6,
            startFrame: 2,
            endFrame: 5,
            symbols: [{ name: "Box", contents: [["a"], ["b"]] }],
        },
        symbol: {
            symbols: [
                { name: "Outer", contents: [["nested:Inner"]] },
                { name: "Inner", onStage: false, contents: [["shape"]] },
            ],
        },
        longClip: {
            parentFrameCount: 40,
            symbols: [{ name: "Clip", itemType: "movie clip", contents: Array.from({ length: 30 }, () => ["shape"]) }],
        },
    };
    for (const [label, options] of Object.entries(scenarios)) {
        const run = await runExportLottieJsfl(options);
        assert.equal(run.error, undefined, `${label}: ${String(run.error)}`);
        const types = String(run.result)
            .split("\n")
            .map((row) => row.split("|")[0]);
        assert.equal(types[0], "META", label);
        assert.equal(types.filter((type) => type === "META").length, 1, label);
        const firstSection = types.indexOf("A");
        assert.ok(firstSection > 1, `${label}: a stage I row precedes the first A section: ${types.join(",")}`);
        assert.ok(types.slice(1, firstSection).includes("I"), `${label}: ${types.join(",")}`);
        // Every row of a section follows its own A row; no stage row type returns to the stage.
        assert.ok(
            types.slice(firstSection).every((type) => type !== "META"),
            label,
        );
    }
});
