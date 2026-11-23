import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import {
    bakedDiagnostics,
    groupRotations,
    instanceRanges,
    pivotFrames,
    playheads,
    rotation,
    runGroupExport,
} from "./group-helpers.js";
import { callExportLottie, stageLayerNames } from "./payload.js";

test("Lottie VM exports a nested symbol on a late rotating span as one instance row", async () => {
    const frames = pivotFrames(11);
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpan: { start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) },
        stageMatrices: {
            0: frames[3],
            1: frames[3],
            2: frames[3],
            9: frames[8],
            10: frames[8],
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The lead hold pose and the span share one instance row and one layer transform.
    assert.match(String(run.result), /^I\|0\|Outer\|Outer\|loop\|0\|/m);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|3|8|0|0"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.includes("hold:lead")), rows.join(";"));
});

test("Lottie VM exports a nested symbol on a non-rotating span as one instance row", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, ease: 0, matrices: [0, 50, 100].map((x) => rotation(20, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The nested symbol shares its precomp instead of flattening per frame; the span only moves it.
    assert.match(String(run.result), /^I\|0\|Outer\|Outer\|loop\|0\|/m);
    assert.match(String(run.result), /^I\|0\|Inner\|Inner\|loop\|0\|/m);
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|2|0|0"],
        rows.join(";"),
    );
    // A non-rotating span keeps the target's constant 20-degree rotation on both keys.
    assert.deepEqual(groupRotations(rows), { start: 20, end: 20 });
    assert.ok(!rows.some((row) => row.startsWith("E|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("tween-baked")), rows.join(";"));
    assert.deepEqual(
        rows.filter((row) => row.startsWith("A|")).map((row) => row.split("|").slice(1, 4).join("|")),
        ["Outer|Outer|1", "Inner|Inner|1"],
        rows.join(";"),
    );
    // Metadata this exporter cannot honour still keeps the span baked.
    const unsupported = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            ease: 0,
            motionTweenRotate: "none",
            matrices: [30, 40, 50].map((degrees) => rotation(degrees, 0, 0)),
        },
    });
    assert.equal(unsupported.error, undefined);
    assert.match(String(unsupported.result), /D\|1\|Outer\|tween-baked\|rotation-mode/);
    assert.doesNotMatch(String(unsupported.result), /^I\|/m);
    assert.match(String(unsupported.result), /^S\|1\|0\|Outer\|/m);
});

test("Lottie VM exports a multi-frame Graphic tween as one instance run per tween keyframe", async () => {
    // Probe: a Classic tween does not change a Graphic's playback, and each tween keyframe restarts
    // the run at that keyframe's own firstFrame, so one clipped row per keyframe carries its own tm.
    const run = await runGroupExport({
        symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 4,
        tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 8).join("|")),
        ["I|0|Inner|Inner|loop|0|0|1", "I|0|Inner|Inner|loop|0|1|3", "I|0|Inner|Inner|loop|0|3|4"],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|1|3|0|0"],
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Inner"), [], rows.join(";"));
    // Three rows share one precomp and one sibling slot; convert clips them into per-run layers.
    const animation = convert(String(run.result)).animation;
    assert.deepEqual(
        animation.layers.map((layer) => [layer.nm, layer.ip, layer.op]),
        [
            ["Inner", 0, 1],
            ["Inner", 1, 3],
            ["Inner", 3, 4],
        ],
        rows.join(";"),
    );
    // The span start and the end keyframe each restart at their own firstFrame (0 here): the run
    // advances only inside the span, and the end keyframe does not continue at 2.
    assert.deepEqual(playheads(run.result, 4), [0, 0, 1, 0], rows.join(";"));
    // The tool path decodes the same rows into one asset with one clipped layer per run.
    const root = await mkdtemp(join(tmpdir(), "multiframe-graphic-"));
    const called = await callExportLottie("", { outputDir: root }, String(run.result));
    try {
        assert.equal(called.result.isError, undefined);
        const path = (called.result.structuredContent as { path?: string } | undefined)?.path;
        assert.ok(path);
        const written = JSON.parse(await readFile(path, "utf8")) as {
            assets: unknown[];
            layers: { nm: string; ip: number; op: number; refId?: string; tm?: unknown }[];
        };
        assert.equal(written.assets.length, 1);
        assert.deepEqual(
            written.layers.map((layer) => [layer.nm, layer.ip, layer.op, layer.refId, layer.tm !== undefined]),
            [
                ["Inner", 0, 1, "comp_Inner", true],
                ["Inner", 1, 3, "comp_Inner", true],
                ["Inner", 3, 4, "comp_Inner", true],
            ],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("Lottie VM restarts a nested multi-frame Graphic inside a symbol timeline", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Outer",
                contents: [["nested:Loop"], ["nested:Loop"], ["nested:Loop"]],
                innerSpan: true,
                innerEase: 0,
            },
            { name: "Loop", onStage: false, contents: [["shape"], ["shape"], ["shape"]] },
        ],
        parentFrameCount: 2,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(bakedDiagnostics(run.result, "Inner"), [], rows.join(";"));
    // The inner tween restarts Loop at its terminal keyframe, so its section holds two runs.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 8).join("|")),
        ["I|0|Outer|Outer|loop|0|0|2", "I|0|Loop|Loop|loop|0|0|2", "I|0|Loop|Loop|loop|0|2|3"],
        rows.join(";"),
    );
    const outer = convert(String(run.result)).animation.assets.find((asset) => asset.id === "comp_Outer");
    assert.deepEqual(
        outer?.layers?.map((layer) => [layer.ip, layer.op]),
        [
            [0, 2],
            [2, 3],
        ],
        rows.join(";"),
    );
});

test("Lottie VM bakes a nested multi-frame Graphic tween whose lead hold is a MovieClip instance", async () => {
    // One library item, placed as a MovieClip for the lead hold and as a Graphic on the tween span:
    // readHoldRun sees one item name, but a committed group must not flatten the MovieClip into one
    // frozen pose under the G row. unverified: this instance-behavior mix was modeled here, not
    // live-probed; the exporter's answer is the diagnostic bake below either way.
    const run = await runGroupExport({
        symbols: [
            {
                name: "Outer",
                contents: [["nested:Loop"], ["nested:Loop"], ["nested:Loop"], ["nested:Loop"]],
                innerSpan: true,
                innerSpanStart: 1,
                innerEase: 0,
                childSymbolTypes: { 0: "movie clip" },
            },
            { name: "Loop", onStage: false, contents: [["shape"], ["shape"], ["shape"]] },
        ],
        parentFrameCount: 2,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Inner").map(({ frame, reason }) => [frame, reason]),
        [
            [1, "classic;group=slot-geometry"],
            [2, "classic;group=slot-geometry"],
        ],
        rows.join(";"),
    );
    // The baked inner span keeps the symbol's own frames as shapes, so no precomp is referenced.
    const assets = convert(String(run.result)).animation.assets;
    assert.deepEqual(
        assets.map((asset) => asset.id),
        ["comp_Outer"],
        rows.join(";"),
    );
    const root = await mkdtemp(join(tmpdir(), "multiframe-lead-movieclip-"));
    const called = await callExportLottie("", { outputDir: root }, String(run.result));
    try {
        assert.equal(called.result.isError, undefined);
        const diagnostics = (called.result.structuredContent as { diagnostics: { frame: number; kind: string }[] })
            .diagnostics;
        assert.deepEqual(
            diagnostics.filter(({ kind }) => kind === "tween-baked").map(({ frame }) => frame),
            [2, 3],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("Lottie VM exports each proven Graphic playback mode as instance rows", async () => {
    for (const mode of [
        { label: "loop", playback: { loop: "loop" }, expected: [0, 1, 2, 3, 0, 0] },
        { label: "play once", playback: { loop: "play once" }, expected: [0, 1, 2, 3, 3, 0] },
        { label: "single frame", playback: { loop: "single frame" }, expected: [0, 0, 0, 0, 0, 0] },
        { label: "firstFrame 2 loop", playback: { loop: "loop", firstFrame: 2 }, expected: [2, 3, 0, 1, 2, 2] },
    ]) {
        // One span over the range, so the first five frames show the measured mode sequence; the
        // terminal keyframe at frame 5 then restarts the run at its own firstFrame.
        const run = await runGroupExport({
            symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"], ["shape"]], ...mode.playback }],
            parentFrameCount: 6,
            tweenSpan: { start: 0, end: 5, ease: 0, matrices: [0, 20, 40, 60, 80, 100].map((x) => rotation(0, x, 0)) },
        });
        assert.equal(run.error, undefined, mode.label);
        const rows = String(run.result).split("\n");
        assert.deepEqual(bakedDiagnostics(run.result, "Inner"), [], `${mode.label}: ${rows.join(";")}`);
        assert.deepEqual(playheads(run.result, 6), mode.expected, `${mode.label}: ${rows.join(";")}`);
    }
});

test("Lottie VM exports a rotating multi-frame Graphic tween as runs plus the G rotation", async () => {
    // A rotating span takes the same G rotation for a multi-frame target; the Graphic's playhead
    // still restarts at each tween keyframe, so the run split is the usual one.
    const run = await runGroupExport({
        symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, ease: 0, matrices: [0, 30, 60].map((degrees) => rotation(degrees, 0, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 8).join("|")),
        ["I|0|Inner|Inner|loop|0|0|2", "I|0|Inner|Inner|loop|0|2|3"],
        rows.join(";"),
    );
    assert.deepEqual(groupRotations(rows), { start: 0, end: 60 }, rows.join(";"));
    assert.deepEqual(bakedDiagnostics(run.result, "Inner"), [], rows.join(";"));
    // The end keyframe restarts the loop at inner 0.
    assert.deepEqual(playheads(run.result, 3), [0, 1, 0], rows.join(";"));
});

test("Lottie VM restarts a multi-frame Graphic at each span of a two-span tween", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: [0, 40, 80].map((x) => rotation(0, x, 0)) },
            { start: 2, end: 4, ease: 0, matrices: [80, 120, 160].map((x) => rotation(0, x, 0)) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // Two spans on one slot keep one G row each; the shared keyframe starts the second run.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|2|0|0", "G|2|4|0|0"],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(6, 8).join("|")),
        ["0|2", "2|4", "4|5"],
        rows.join(";"),
    );
    // The shared keyframe at frame 2 stores the inner frame Animate was showing there (2 of the
    // 4-frame symbol; insertKeyframe/conversion probe), so the second span restarts at 2, not 0.
    assert.deepEqual(playheads(run.result, 5), [0, 1, 2, 3, 0], rows.join(";"));
});

test("Lottie VM keeps one run per keyframe at the range edges and around the range", async () => {
    const symbols = [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"]] }];
    const span = { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) };

    // Span at the range start: frame 1 is the first exported frame, so runs are scope-local.
    const atStart = await runGroupExport({
        symbols,
        parentFrameCount: 6,
        tweenSpan: span,
        stageMatrices: { 4: rotation(0, 100, 0) },
        startFrame: 2,
        endFrame: 5,
    });
    assert.equal(atStart.error, undefined);
    assert.deepEqual(instanceRanges(atStart.result), ["0|2", "2|4"], String(atStart.result));
    assert.deepEqual(playheads(atStart.result, 4), [0, 1, 0, 1], String(atStart.result));

    // Span at the range end: the terminal keyframe is the last exported frame.
    const atEnd = await runGroupExport({ symbols, parentFrameCount: 4, tweenSpan: span, endFrame: 4 });
    assert.equal(atEnd.error, undefined);
    assert.deepEqual(instanceRanges(atEnd.result), ["0|1", "1|3", "3|4"], String(atEnd.result));
    assert.deepEqual(
        convert(String(atEnd.result)).animation.layers.map((layer) => [layer.nm, layer.ip, layer.op]),
        [
            ["Inner", 0, 1],
            ["Inner", 1, 3],
            ["Inner", 3, 4],
        ],
        String(atEnd.result),
    );

    // Span in the middle: the tail after it stays one more run.
    const middle = await runGroupExport({
        symbols,
        parentFrameCount: 6,
        tweenSpan: span,
        stageMatrices: { 4: rotation(0, 100, 0), 5: rotation(0, 100, 0) },
    });
    assert.equal(middle.error, undefined);
    assert.deepEqual(instanceRanges(middle.result), ["0|1", "1|3", "3|6"], String(middle.result));
    assert.deepEqual(playheads(middle.result, 6), [0, 0, 1, 0, 1, 2], String(middle.result));

    // A span that ends after the range clips its runs to the exported frames.
    const after = await runGroupExport({
        symbols,
        parentFrameCount: 8,
        tweenSpan: { start: 1, end: 6, ease: 0, matrices: [0, 20, 40, 60, 80, 100].map((x) => rotation(0, x, 0)) },
        endFrame: 4,
    });
    assert.equal(after.error, undefined);
    assert.deepEqual(instanceRanges(after.result), ["0|1", "1|4"], String(after.result));
    assert.match(String(after.result), /^G\|1\|6\|0\|/m);
    assert.deepEqual(playheads(after.result, 4), [0, 0, 1, 2], String(after.result));
});

test("Lottie VM groups a Classic span that starts before the exported range", async () => {
    // The span runs 0-4 and the range starts at 1, 2 or 3. It takes the row/G path with the full-span
    // endpoints and ease; the range-start pose is the full-export pose (the G row keeps the authoring
    // start, the converter keys it before frame 0 and the layer's ip clips playback).
    const symbols = [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"]] }];
    const cases = [
        { label: "first+1", startFrame: 2, firstFrame: 1, ranges: ["0|3", "3|4"] },
        { label: "mid", startFrame: 3, firstFrame: 2, ranges: ["0|2", "2|3"] },
        { label: "last-1", startFrame: 4, firstFrame: 0, ranges: ["0|1", "1|2"] },
    ];
    for (const { label, startFrame, firstFrame, ranges } of cases) {
        const run = await runGroupExport({
            symbols,
            parentFrameCount: 6,
            tweenSpan: { start: 0, end: 4, ease: 0, matrices: [0, 25, 50, 75, 100].map((x) => rotation(0, x, 0)) },
            startFrame,
            endFrame: 5,
        });
        assert.equal(run.error, undefined, label);
        const rows = String(run.result).split("\n");
        assert.deepEqual(instanceRanges(run.result), ranges, `${label}: ${rows.join(";")}`);
        assert.match(String(run.result), /^G\|0\|4\|0\|0\|/m, `${label} keeps the full-span G row`);
        assert.deepEqual(
            rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|")[5]),
            [String(firstFrame), "0"],
            `${label} counts the Graphic from its authoring keyframe: ${rows.join(";")}`,
        );
        assert.deepEqual(bakedDiagnostics(run.result, "Inner"), [], `${label} has no classic bake`);
        // Feed the rows through convert: a slot or kind collision fails here, not only in pixels.
        assert.deepEqual(stageLayerNames(run.result), ["Inner", "Inner"], `${label} keeps its stage slots`);
    }
});

test("Lottie VM groups a pre-range span whose target would otherwise compact", async () => {
    // A one-frame, one-path symbol normally takes compact E keys, but those need both endpoints in
    // the range; before the range it takes the instance row plus G instead of a classic bake.
    const run = await runGroupExport({
        symbols: [{ name: "Box" }],
        parentFrameCount: 6,
        tweenSpan: { start: 0, end: 4, ease: 0, matrices: [0, 25, 50, 75, 100].map((x) => rotation(0, x, 0)) },
        startFrame: 2,
        endFrame: 5,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("E|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("I|0|Box|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("G|0|4|")),
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Box"), [], rows.join(";"));
    assert.deepEqual(stageLayerNames(run.result), ["Box"], rows.join(";"));
});

test("Lottie VM groups a pre-range Classic span on a MovieClip and across a two-span layer", async () => {
    // A MovieClip target keeps one appearance run through the pre-range span at every offset; its
    // playhead continues from the appearance start.
    const clips = [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }];
    const clipCases = [
        { label: "first+1", startFrame: 2, range: "0|4", playheads: [1, 2, 0, 1] },
        { label: "mid", startFrame: 3, range: "0|3", playheads: [2, 0, 1] },
        { label: "last-1", startFrame: 4, range: "0|2", playheads: [0, 1] },
    ];
    for (const { label, startFrame, range, playheads: expected } of clipCases) {
        const clip = await runGroupExport({
            symbols: clips,
            parentFrameCount: 6,
            tweenSpan: { start: 0, end: 4, ease: 0, matrices: [0, 25, 50, 75, 100].map((x) => rotation(0, x, 0)) },
            startFrame,
            endFrame: 5,
        });
        assert.equal(clip.error, undefined, label);
        assert.deepEqual(instanceRanges(clip.result), [range], `${label}: ${String(clip.result)}`);
        assert.deepEqual(playheads(clip.result, expected.length), expected, `${label}: ${String(clip.result)}`);
        assert.match(String(clip.result), /^G\|0\|4\|0\|0\|/m, label);
        assert.deepEqual(bakedDiagnostics(clip.result, "Clip"), [], `${label}: ${String(clip.result)}`);
        assert.deepEqual(stageLayerNames(clip.result), ["Clip"], `${label} keeps its stage slot`);
    }

    // Two spans share the keyframe at 2; only the first starts before the range. Both group and the
    // second Graphic run starts at 0 because its own keyframe is the range start's neighbour.
    const two = await runGroupExport({
        symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 6,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: [0, 25, 50].map((x) => rotation(0, x, 0)) },
            { start: 2, end: 4, ease: 0, matrices: [50, 75, 100].map((x) => rotation(0, x, 0)) },
        ],
        startFrame: 2,
        endFrame: 5,
    });
    assert.equal(two.error, undefined);
    assert.deepEqual(instanceRanges(two.result), ["0|1", "1|3", "3|4"], String(two.result));
    assert.deepEqual(
        String(two.result)
            .split("\n")
            .filter((row) => row.startsWith("G|"))
            .map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|0|2", "G|2|4"],
        String(two.result),
    );
    assert.deepEqual(
        String(two.result)
            .split("\n")
            .filter((row) => row.startsWith("I|"))
            .map((row) => row.split("|")[5]),
        // The shared keyframe at 2 stores the displayed inner frame 2, so the second run starts there.
        ["1", "2", "0"],
        String(two.result),
    );
    assert.deepEqual(bakedDiagnostics(two.result, "Inner"), [], String(two.result));
    assert.deepEqual(stageLayerNames(two.result), ["Inner", "Inner", "Inner"], String(two.result));
});

test("Lottie VM counts a pre-range Graphic playhead from the span's start keyframe", async () => {
    // Animate stores the displayed inner frame on each converted keyframe (bakedFirstFrames), so the
    // frame at the range start already carries the advance; reading its firstFrame and adding elapsed
    // would count it twice. The row takes firstFrame from the span's start element and the matrix from
    // the range-start frame.
    const run = await runGroupExport({
        symbols: [{ name: "Loop", contents: [["shape"], ["shape"], ["shape"]], firstFrame: 0, loop: "loop" }],
        parentFrameCount: 6,
        tweenSpan: { start: 0, end: 4, ease: 0, matrices: [0, 25, 50, 75, 100].map((x) => rotation(0, x, 0)) },
        bakedFirstFrames: [0, 1, 2, 0, 1],
        startFrame: 3,
        endFrame: 4,
    });
    assert.equal(run.error, undefined);
    const row = String(run.result)
        .split("\n")
        .find((line) => line.startsWith("I|"));
    const fields = row?.split("|") ?? [];
    // Origin firstFrame 0 plus elapsed 2 is inner 2; the converted frame's own firstFrame (2) plus
    // elapsed would read 1.
    assert.equal(fields[5], "2", `the playhead counts the range offset once: ${row}`);
    assert.equal(Math.round(Number(fields[12])), 50, `the matrix still comes from the range-start frame: ${row}`);
    assert.deepEqual(stageLayerNames(run.result), ["Loop"], String(run.result));
});

test("Lottie VM bakes a middle keyframe whose element cannot take an instance row", async () => {
    // A sheared matrix on the shared middle keyframe is not an eligible instance row, so the layer
    // must bake with a visible reason instead of animating one frozen precomp frame.
    const shear = { a: 1, b: 0, c: 0.5, d: 1, tx: 40, ty: 0 };
    const run = await runGroupExport({
        symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: [0, 20, 40].map((x) => rotation(0, x, 0)) },
            { start: 2, end: 4, ease: 0, matrices: [40, 60, 80].map((x) => rotation(0, x, 0)) },
        ],
        convertedFrameMatrices: { 2: shear },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("I|") || row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Inner").map(({ frame, reason }) => [frame, reason]),
        [
            [0, "classic"],
            [1, "classic"],
            [2, "classic"],
            [3, "classic"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(stageLayerNames(run.result), ["Rectangle"], rows.join(";"));
    // The tool path sees the same visible bake: no precomp asset and one baked rectangle layer.
    const root = await mkdtemp(join(tmpdir(), "multiframe-shear-"));
    const called = await callExportLottie("", { outputDir: root }, String(run.result));
    try {
        assert.equal(called.result.isError, undefined);
        const structured = called.result.structuredContent as {
            diagnostics: { frame: number; kind: string }[];
            path: string;
        };
        assert.deepEqual(
            structured.diagnostics.map(({ frame, kind }) => [frame, kind]),
            [
                [1, "tween-baked"],
                [2, "tween-baked"],
                [3, "tween-baked"],
                [4, "tween-baked"],
            ],
        );
        const written = JSON.parse(await readFile(structured.path, "utf8")) as {
            assets: unknown[];
            layers: { nm: string }[];
        };
        assert.deepEqual(written.assets, []);
        assert.deepEqual(
            written.layers.map((layer) => layer.nm),
            ["Rectangle"],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("Lottie VM keeps a hold's elapsed playhead when the range starts inside it", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 5,
        tweenSpan: { start: 2, end: 4, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
        startFrame: 2,
        endFrame: 5,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(instanceRanges(run.result), ["0|1", "1|3", "3|4"], rows.join(";"));
    // The range starts one frame into the hold keyframe at frame 0, so that run already advanced to
    // inner frame 1; the span then restarts at its own firstFrame.
    assert.deepEqual(playheads(run.result, 4), [1, 0, 1, 0], rows.join(";"));
});

test("Lottie VM bakes a multi-frame Graphic layer whose slot switches kind", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Inner", contents: [["shape"], ["shape"], ["shape"]], shapeFrames: [0] }],
        parentFrameCount: 4,
        tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // One frame holding a raw shape cannot share the instance slot, so the layer keeps baked paths.
    assert.ok(!rows.some((row) => row.startsWith("I|") || row.startsWith("G|")), rows.join(";"));
    assert.match(String(run.result), /D\|1\|Inner\|tween-baked\|classic/);
    assert.deepEqual(stageLayerNames(run.result), ["Rectangle"], rows.join(";"));
});

test("Lottie VM keeps a later layer's slot stable beside a multi-frame Graphic's runs", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Inner", contents: [["shape"], ["shape"], ["shape"]] },
            { name: "Other", contents: [["shape"]] },
        ],
        parentFrameCount: 4,
        tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // Every run of the grouped layer keeps its own slot, so the later layer stays on slot 1.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["I|0|Inner", "I|0|Inner", "I|0|Inner", "I|1|Other"],
        rows.join(";"),
    );
    assert.deepEqual(stageLayerNames(run.result), ["Inner", "Inner", "Inner", "Other"], rows.join(";"));
});
