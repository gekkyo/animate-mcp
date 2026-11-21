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
