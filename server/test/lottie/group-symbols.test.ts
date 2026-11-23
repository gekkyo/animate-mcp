import assert from "node:assert/strict";
import { test } from "node:test";
import { rotation, runGroupExport } from "./group-helpers.js";
import { firstXs } from "./payload.js";

test("Lottie VM moves a nested symbol on a non-rotating span across a held lead", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 4,
        tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The held first frame keeps the span's start pose, and one instance row drives the span.
    assert.match(String(run.result), /^I\|0\|Outer\|Outer\|loop\|0\|/m);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|1|3|0|0"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("E|") || row.includes("tween-baked")), rows.join(";"));
});

test("Lottie VM gives a shared symbol one precomp on a non-rotating span", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { layer: 0, start: 0, end: 2, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The compact E row would flatten one copy per placement, so both instances name the shared precomp.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["I|0|Move", "I|1|Move"],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("A|")).map((row) => row.split("|").slice(1, 4).join("|")),
        ["Move|Move|1"],
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("G|0|2|0|0|")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("E|")), rows.join(";"));
});

test("Lottie VM counts symbol placements only inside the exported range", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Move", stageStartFrame: 5 }],
        parentFrameCount: 8,
        startFrame: 1,
        endFrame: 3,
        tweenSpan: { layer: 0, start: 0, end: 2, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The second placement starts at frame 5, outside exported frames 0-2, so the one visible
    // placement keeps the compact E row instead of forcing a precomp.
    assert.ok(rows.includes("E|0|2|0|0"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("I|") || row.startsWith("G|")), rows.join(";"));
});

test("Lottie VM emits a symbol with negative local content plus a viewport offset", async () => {
    const { result, error } = await runGroupExport({
        symbols: [
            {
                name: "Centered",
                childMatrix: { a: 1, b: 0, c: 0, d: 1, tx: -20, ty: -30 },
                contents: [["nested:Inner"]],
            },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 2,
    });
    assert.equal(error, undefined);
    // The nested content is shifted by the definition's viewport offset, with one pixel of margin.
    assert.match(String(result), /^I\|0\|Centered\|Centered\|loop\|0\|/m);
    assert.match(String(result), /^A\|Centered\|Centered\|1\|11\|11$/m);
    assert.match(String(result), /^A\|Inner\|Inner\|1\|0\|0$/m);
    assert.match(String(result), /^S\|0\|0\|Inner\|#123456\|1\|10,20;/m);
});

test("Lottie VM bakes a symbol whose timeline exceeds the frame limit", async () => {
    const { result, error } = await runGroupExport({
        symbols: [
            {
                name: "Long",
                contents: Array.from({ length: 241 }, () => ["shape" as const]),
            },
        ],
        parentFrameCount: 1,
    });
    assert.equal(error, undefined);
    // Over 240 frames the item cannot become a definition, so the stage keeps its flattened path.
    assert.doesNotMatch(String(result), /^I\|/m);
    assert.doesNotMatch(String(result), /^A\|/m);
    assert.match(String(result), /^S\|0\|0\|Long\|/m);
});

test("Lottie export bakes Shape tween vertices on a symbol timeline", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Morph", innerSpan: "shape", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(run.convertCalls, [[-1, 0, 2]]);
    assert.deepEqual(firstXs(run.result), [10, 20, 30]);
    assert.match(String(run.result), /D\|1\|Inner\|tween-baked\|shape/);
});
