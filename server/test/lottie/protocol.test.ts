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
