import assert from "node:assert/strict";
import { test } from "node:test";
import { runExportLottieJsfl } from "./harness.js";

test("production export_lottie JSFL loops a MovieClip as one instance row", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbolStartFrame: 1,
        symbols: [{ name: "Movie", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
    });
    assert.equal(error, undefined);
    // The clip is one row; its definition carries the inner timeline. Playback loops from the
    // exposure start, so the visible frames 2-5 show inner frames 0, 1, 2, 0.
    assert.match(String(result), /^I\|0\|Movie\|Movie\|movieclip\|0\|1\|5\|1\|0\|0\|1\|0\|0\|100\|0,1,2,0$/m);
    assert.match(String(result), /^A\|Movie\|Movie\|3\|0\|0$/m);
    // No stage contour: the only S rows belong to the MovieClip's own definition section.
    assert.ok(String(result).indexOf("A|Movie|Movie") < String(result).indexOf("S|"));
});

test("production export_lottie JSFL keeps a long MovieClip run's simulated playheads", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 12,
        symbols: [
            {
                name: "Held",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 2: "stop();" },
            },
        ],
    });
    assert.equal(error, undefined);
    // The run's playheads come from one simulation over the whole range: the stop holds after frame 2.
    assert.match(String(result), /\|movieclip\|0\|0\|12\|.*\|0,1,2,2,2,2,2,2,2,2,2,2$/m);
});

test("production export_lottie JSFL shares one MovieClip definition between instances", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Movie",
                itemType: "movie clip",
                stageLayer: 0,
                matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 10 },
                contents: [["shape"], ["shape"], ["shape"]],
            },
            {
                name: "Movie",
                itemType: "movie clip",
                stageLayer: 1,
                matrix: { a: 1, b: 0, c: 0, d: 1, tx: 120, ty: 10 },
                contents: [["shape"], ["shape"], ["shape"]],
            },
        ],
    });
    assert.equal(error, undefined);
    const rows = String(result)
        .split("\n")
        .filter((line) => line.startsWith("I|") || line.startsWith("A|"));
    // Both placements reference one definition and carry the same simulated playhead.
    assert.deepEqual(
        rows.map((row) => row.split("|").slice(0, 2).join("|")),
        ["I|0", "I|1", "A|Movie"],
    );
    assert.equal(
        String(result)
            .split("\n")
            .filter((line) => line.startsWith("A|")).length,
        1,
    );
    assert.match(String(result), /\|movieclip\|0\|0\|4\|1\|0\|0\|1\|10\|10\|100\|0,1,2,0$/m);
    assert.match(String(result), /\|movieclip\|0\|0\|4\|1\|0\|0\|1\|120\|10\|100\|0,1,2,0$/m);
});
