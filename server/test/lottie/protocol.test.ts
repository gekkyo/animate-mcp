import assert from "node:assert/strict";
import { test } from "node:test";
import { parseExtraction } from "../../src/tools/lottie/protocol.js";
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
            "G|3|5|0|0|5|6|10|20|0|1|1|30|40|90|2|0.5",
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
    assert.throws(() => run([symbol, "G|0|4|0|0|0|0|0|0|0|1|1|9|0|0|1|1"]), /invalid Lottie group span/);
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
    const parsed = parseExtraction(`${meta}\nG|0|5|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5`, false);
    assert.equal(parsed.groupSpans[0].start, -2);
    assert.equal(parsed.groupSpans[0].end, 3);
    for (const row of [
        // The terminal equals the range start, so the span lies entirely before the range.
        "G|0|2|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5",
        // Compact spans need both endpoints inside the range.
        "E|0|3|2|0",
        // A negative absolute frame is never a valid span start.
        "G|-1|5|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5",
    ]) {
        assert.throws(() => parseExtraction(`${meta}\n${row}`, false), /outside the requested frame range/, row);
    }
});

test("protocol parses and validates group transform rows", () => {
    const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3";
    const parsed = parseExtraction(`${meta}\nG|0|3|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5`, false);
    assert.deepEqual(parsed.groupSpans, [
        {
            start: 0,
            end: 3,
            slot: "2:0",
            ease: 25,
            anchor: { x: 10, y: 20 },
            startTransform: { x: 30, y: 40, rotation: 0, scaleX: 1, scaleY: 1 },
            endTransform: { x: 50, y: 60, rotation: 90, scaleX: 2, scaleY: 0.5 },
        },
    ]);
    for (const row of [
        "G|0|3|2|25|10|20|30|40|0|1|1|50|60|90|2",
        "G|0|3|2|101|10|20|30|40|0|1|1|50|60|90|2|1",
        "G|0|1|2|0|10|20|30|40|0|1|1|50|60|90|2|1",
    ]) {
        assert.throws(() => parseExtraction(`${meta}\n${row}`, false), /invalid Lottie group span/);
    }
    // A degenerate G row (terminal === start) is an explicit hold key at that frame.
    const hold = parseExtraction(`${meta}\nG|2|2|2|0|10|20|30|40|0|1|1|30|40|0|1|1`, false);
    assert.deepEqual(hold.groupSpans[0], {
        start: 2,
        end: 2,
        slot: "2:0",
        ease: 0,
        anchor: { x: 10, y: 20 },
        startTransform: { x: 30, y: 40, rotation: 0, scaleX: 1, scaleY: 1 },
        endTransform: { x: 30, y: 40, rotation: 0, scaleX: 1, scaleY: 1 },
    });
    assert.throws(
        () => parseExtraction(`${meta}\nG|2|1|2|0|10|20|30|40|0|1|1|30|40|0|1|1`, false),
        /invalid Lottie group span/,
    );
    // A span may end after the exported range but must stay inside the timeline.
    const clippedMeta = "META|/tmp/movie.fla|movie.fla|24|550|400|8|0|3";
    const clipped = parseExtraction(`${clippedMeta}\nG|0|5|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5`, false);
    assert.equal(clipped.groupSpans[0].end, 5);
    // E is asymmetric on purpose: a compact path is two keys, so its terminal must be exported.
    assert.throws(() => parseExtraction(`${clippedMeta}\nE|0|5|2|25`, false), /invalid Lottie ease span/);
    assert.throws(
        () => parseExtraction(`${clippedMeta}\nG|0|8|2|25|10|20|30|40|0|1|1|50|60|90|2|0.5`, false),
        /invalid Lottie group span/,
    );
});
