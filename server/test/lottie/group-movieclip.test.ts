import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { bundle } from "../../src/runtime/jsfl-bundle.js";
import { convert } from "../../src/tools/lottie/convert.js";
import {
    bakedDiagnostics,
    groupRotations,
    instanceRanges,
    pivotFrames,
    playheads,
    rotation,
    runGroupExport,
    writtenAnimation,
} from "./group-helpers.js";
import { stageLayerNames } from "./payload.js";

test("Lottie VM exports a MovieClip Classic tween as one continuous instance row", async () => {
    // Ticket 01 probe: a Classic tween only moves the clip and a tween keyframe does not restart it,
    // so one run covers the whole appearance and its playhead runs across the span.
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 6,
        tweenSpan: { start: 1, end: 5, ease: 0, matrices: [0, 50, 100, 150, 200].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Clip|Clip|movieclip|0|0|6|1"],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|1|5|0|0"],
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Clip"), [], rows.join(";"));
    assert.deepEqual(instanceRanges(run.result), ["0|6"], rows.join(";"));
    // One precomp layer covers the range: no per-keyframe run splits the playhead.
    assert.deepEqual(
        convert(String(run.result)).animation.layers.map((layer) => [layer.nm, layer.ip, layer.op]),
        [["Clip", 0, 6]],
        rows.join(";"),
    );
    assert.deepEqual(playheads(run.result, 6), [0, 1, 2, 0, 1, 2], rows.join(";"));
    assert.deepEqual(await writtenAnimation(run.result), {
        assets: ["comp_Clip"],
        layers: [["Clip", 0, 6, "comp_Clip"]],
    });
});

test("Lottie VM keeps one MovieClip run across the keyframe of a two-span tween", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: [0, 40, 80].map((x) => rotation(0, x, 0)) },
            { start: 2, end: 4, ease: 0, matrices: [80, 120, 160].map((x) => rotation(0, x, 0)) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Clip|Clip|movieclip|0|0|5|1"],
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|2|0|0", "G|2|4|0|0"],
        rows.join(";"),
    );
    // Frame 2 continues at inner 2; a run restarted at the tween keyframe would read 0 there.
    assert.deepEqual(playheads(run.result, 5), [0, 1, 2, 0, 1], rows.join(";"));
    assert.deepEqual(await writtenAnimation(run.result), {
        assets: ["comp_Clip"],
        layers: [["Clip", 0, 5, "comp_Clip"]],
    });
});

test("Lottie VM exports a rotating MovieClip Classic tween with the G rotation", async () => {
    // Rotation is the same G transform a symbol target uses: the pivot is fitted from the matrices,
    // and the clip's own playhead keeps running across the span.
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, ease: 0, matrices: pivotFrames(4) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Clip|Clip|movieclip|0|0|4|1"],
        rows.join(";"),
    );
    assert.deepEqual(groupRotations(rows), { start: 0, end: 90 }, rows.join(";"));
    assert.deepEqual(bakedDiagnostics(run.result, "Clip"), [], rows.join(";"));
    const animation = convert(String(run.result)).animation;
    assert.deepEqual(
        animation.layers.map((layer) => [layer.nm, layer.ip, layer.op]),
        [["Clip", 0, 4]],
        rows.join(";"),
    );
    // The precomp layer's rotation is animated by the G span.
    assert.equal(animation.layers[0].ks.r.a, 1);
    assert.deepEqual(playheads(run.result, 4), [0, 1, 2, 0], rows.join(";"));
});

test("Lottie VM keeps a rotating MovieClip's tm continuous across two spans", async () => {
    const frames = pivotFrames(5);
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 2, end: 4, ease: 0, matrices: frames.slice(2) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // One run for the appearance; each span keeps its own G row and unwrapped endpoint rotation.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Clip|Clip|movieclip|0|0|5|1"],
        rows.join(";"),
    );
    assert.deepEqual(
        rows
            .filter((row) => row.startsWith("G|"))
            .map((row) => {
                const fields = row.split("|").map(Number);
                return [fields[1], fields[2], Math.round(fields[9]), Math.round(fields[14])];
            }),
        [
            [0, 2, 0, 60],
            [2, 4, 60, 120],
        ],
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Clip"), [], rows.join(";"));
    // Frame 2 continues at inner 2 instead of restarting at the second span.
    assert.deepEqual(playheads(run.result, 5), [0, 1, 2, 0, 1], rows.join(";"));
    assert.deepEqual(
        convert(String(run.result)).animation.layers.map((layer) => [layer.nm, layer.ip, layer.op]),
        [["Clip", 0, 5]],
        rows.join(";"),
    );
});

test("Lottie VM keeps a MovieClip tween's single run at the range edges", async () => {
    const symbols = [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }];
    const span = { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) };

    // Span at the range start: document frame 0 still holds the clip (the harness repeats the placed
    // instance on non-span frames), so the appearance began there and the range's first frame shows
    // inner 1, not 0.
    const atStart = await runGroupExport({
        symbols,
        parentFrameCount: 5,
        tweenSpan: span,
        stageMatrices: { 4: rotation(0, 100, 0) },
        startFrame: 2,
    });
    assert.equal(atStart.error, undefined);
    assert.deepEqual(instanceRanges(atStart.result), ["0|4"], String(atStart.result));
    assert.deepEqual(playheads(atStart.result, 4), [1, 2, 0, 1], String(atStart.result));

    // Span at the range end: the terminal keyframe is the last exported frame.
    const atEnd = await runGroupExport({
        symbols,
        parentFrameCount: 4,
        tweenSpan: span,
        endFrame: 4,
    });
    assert.equal(atEnd.error, undefined);
    assert.deepEqual(instanceRanges(atEnd.result), ["0|4"], String(atEnd.result));
    assert.deepEqual(playheads(atEnd.result, 4), [0, 1, 2, 0], String(atEnd.result));

    // Span in the middle: the holds after it keep one row for the whole continuous appearance.
    const middle = await runGroupExport({
        symbols,
        parentFrameCount: 6,
        tweenSpan: span,
        stageMatrices: { 4: rotation(0, 100, 0), 5: rotation(0, 100, 0) },
    });
    assert.equal(middle.error, undefined);
    assert.deepEqual(instanceRanges(middle.result), ["0|6"], String(middle.result));
    assert.deepEqual(playheads(middle.result, 6), [0, 1, 2, 0, 1, 2], String(middle.result));

    // A span that ends after the range clips its single run to the exported frames.
    const after = await runGroupExport({
        symbols,
        parentFrameCount: 8,
        tweenSpan: { start: 1, end: 6, ease: 0, matrices: [0, 20, 40, 60, 80, 100].map((x) => rotation(0, x, 0)) },
        endFrame: 4,
    });
    assert.equal(after.error, undefined);
    assert.deepEqual(instanceRanges(after.result), ["0|4"], String(after.result));
    assert.match(String(after.result), /^G\|1\|6\|0\|/m);
    assert.deepEqual(playheads(after.result, 4), [0, 1, 2, 0], String(after.result));

    // Range starting inside the leading hold: the appearance began at document frame 0, so the run
    // already shows inner 1 there. Zeroing that offset would read [0, 1, 2, 0, 1].
    const hold = await runGroupExport({
        symbols,
        parentFrameCount: 6,
        tweenSpan: { start: 2, end: 4, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
        stageMatrices: { 5: rotation(0, 100, 0) },
        startFrame: 2,
        endFrame: 6,
    });
    assert.equal(hold.error, undefined);
    assert.deepEqual(instanceRanges(hold.result), ["0|5"], String(hold.result));
    assert.deepEqual(playheads(hold.result, 5), [1, 2, 0, 1, 2], String(hold.result));
});

test("Lottie VM counts a MovieClip tween's playhead from its appearance, not the keyframe", async () => {
    // Frames 0-1 place a 4-frame clip, frame 2 is a keyframe that moves it, frame 4 starts a span and
    // the export starts at frame 3. ADR 0008 counts from the appearance start (frame 0), so the first
    // exported frame shows inner 3; a keyframe-relative offset (3 - 2 = 1) would show inner 1.
    const moved = rotation(0, 40, 0);
    const run = await runGroupExport({
        symbols: [
            {
                name: "Clip",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
                keyframes: [2],
                keyframeMatrices: { 2: moved },
            },
        ],
        parentFrameCount: 7,
        tweenSpan: { start: 4, end: 6, ease: 0, matrices: [moved, rotation(0, 90, 0), rotation(0, 140, 0)] },
        startFrame: 4,
        endFrame: 7,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Clip|Clip|movieclip|3|0|4|1"],
        rows.join(";"),
    );
    assert.deepEqual(instanceRanges(run.result), ["0|4"], rows.join(";"));
    assert.deepEqual(playheads(run.result, 4), [3, 0, 1, 2], rows.join(";"));
});

test("Lottie VM counts an untweened MovieClip's playhead from its appearance, not the range", async () => {
    // Same layer without the span: the untweened row path must use the same appearance origin, so a
    // range starting at frame 3 still shows inner 3 instead of restarting at the range start.
    const moved = rotation(0, 40, 0);
    const run = await runGroupExport({
        symbols: [
            {
                name: "Clip",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
                keyframes: [2],
                keyframeMatrices: { 2: moved },
            },
        ],
        parentFrameCount: 7,
        startFrame: 4,
        endFrame: 7,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Clip|Clip|movieclip|3|0|4|1"],
        rows.join(";"),
    );
    assert.deepEqual(playheads(run.result, 4), [3, 0, 1, 2], rows.join(";"));
});

test("Lottie VM bakes a MovieClip run whose tail plays as a Graphic", async () => {
    // The same item is placed as a Graphic on the hold after the span. One run would carry the
    // MovieClip playback token across a frame that restarts at its keyframe, so the group cancels
    // to a diagnosed bake instead of returning to the shape row silently.
    const run = await runGroupExport({
        symbols: [
            {
                name: "Clip",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                symbolTypes: { 3: "graphic" },
            },
        ],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 2, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
        stageMatrices: { 3: rotation(0, 100, 0) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("I|") || row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [0, "classic;group=slot-geometry"],
            [1, "classic;group=slot-geometry"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(stageLayerNames(run.result), ["Rectangle"], rows.join(";"));
});

test("Lottie VM bakes a MovieClip tween whose second span plays as a Graphic", async () => {
    // A behavior switch at the shared keyframe starts a new appearance; the one-run MovieClip token
    // must not cover the Graphic span, so the whole group cancels with a diagnosed bake.
    const run = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 6,
        tweenSpans: [
            { start: 0, end: 3, ease: 0, matrices: [0, 80 / 3, 160 / 3, 80].map((x) => rotation(0, x, 0)) },
            {
                start: 3,
                end: 5,
                ease: 0,
                symbolType: "graphic",
                matrices: [80, 120, 160].map((x) => rotation(0, x, 0)),
            },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("I|") || row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [0, "classic;group=slot-geometry"],
            [1, "classic;group=slot-geometry"],
            [2, "classic;group=slot-geometry"],
            [3, "classic;group=slot-geometry"],
            [4, "classic;group=slot-geometry"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(stageLayerNames(run.result), ["Rectangle"], rows.join(";"));
});

test("Lottie VM counts a MovieClip playhead through a behavior switch", async () => {
    // Frames 0-4 write Graphic behavior on the item; the MovieClip span starts at frame 5 and the
    // export starts there too. The published movie keeps counting from the appearance start, so the
    // first exported frame shows inner 1 (elapsed 5 mod 4), not a restart at 0.
    const run = await runGroupExport({
        symbols: [
            {
                name: "Clip",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
                symbolTypes: { 0: "graphic", 1: "graphic", 2: "graphic", 3: "graphic", 4: "graphic" },
            },
        ],
        parentFrameCount: 16,
        tweenSpan: {
            start: 5,
            end: 15,
            ease: 0,
            matrices: Array.from({ length: 11 }, (_, index) => rotation(0, index * 10, 0)),
        },
        startFrame: 6,
        endFrame: 16,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Clip|Clip|movieclip|1|0|11|1"],
        rows.join(";"),
    );
    // The behavior write starts a new run at the range start, but its playhead counts from the
    // appearance start (probed live: the published movie continues from the synched prefix).
    assert.deepEqual(playheads(run.result, 11), [1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3], rows.join(";"));
});

test("Lottie VM starts a MovieClip run at 0 when its item is swapped at a keyframe", async () => {
    // Walk holds frames 0-3 and Run starts at frame 4; the range starts there. A plain keyframe swap
    // restarts the published clip at inner 0 (edges probe, docs/animate-quirks.md), so the origin walk
    // stops at the item change instead of counting Walk's frames.
    const run = await runGroupExport({
        parentFrameCount: 5,
        startFrame: 5,
        endFrame: 5,
        symbols: [
            {
                name: "Walk",
                itemType: "movie clip",
                stageLayer: 0,
                stageStartFrame: 0,
                stageEndFrame: 3,
                contents: [["shape"], ["shape"], ["shape"]],
            },
            {
                name: "Run",
                itemType: "movie clip",
                stageLayer: 0,
                stageStartFrame: 4,
                stageEndFrame: 4,
                contents: [["shape"], ["shape"], ["shape"]],
            },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Run|Run|movieclip|0|0|1|1"],
        rows.join(";"),
    );
    assert.deepEqual(playheads(run.result, 1), [0], rows.join(";"));
});

test("Lottie VM bakes a MovieClip tween layer whose slot switches to a raw shape", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]], shapeFrames: [0] },
        ],
        parentFrameCount: 4,
        tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The raw shape cannot share the instance slot on any frame of the range, so the layer bakes.
    assert.ok(!rows.some((row) => row.startsWith("I|") || row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [1, "classic"],
            [2, "classic"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(stageLayerNames(run.result), ["Rectangle"], rows.join(";"));
});

test("Lottie VM keeps a later layer's slot stable beside a MovieClip tween's row", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] },
            { name: "Other", contents: [["shape"]] },
        ],
        parentFrameCount: 6,
        tweenSpan: { start: 1, end: 5, ease: 0, matrices: [0, 50, 100, 150, 200].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["I|0|Clip", "I|1|Other"],
        rows.join(";"),
    );
    assert.deepEqual(stageLayerNames(run.result), ["Clip", "Other"], rows.join(";"));
});

test("Lottie VM bakes a MovieClip tween whose held lead plays as a Graphic", async () => {
    // One item, placed as a Graphic before the span and as a MovieClip on it: one run carries one
    // playback token, so the mixed behavior cancels to a visible bake instead of a mixed playhead.
    const run = await runGroupExport({
        symbols: [
            {
                name: "Clip",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                symbolTypes: { 0: "graphic" },
            },
        ],
        parentFrameCount: 4,
        tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("I|") || row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [1, "classic;group=slot-geometry"],
            [2, "classic;group=slot-geometry"],
        ],
        rows.join(";"),
    );
    assert.deepEqual(stageLayerNames(run.result), ["Rectangle"], rows.join(";"));
});

for (const length of [240, 241, 1000]) {
    test(`Lottie VM drives a ${length}-frame MovieClip tween target with one Instance row`, async () => {
        const run = await runGroupExport({
            symbols: [
                { name: "Clip", itemType: "movie clip", contents: Array.from({ length }, () => ["shape" as const]) },
            ],
            parentFrameCount: 4,
            tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
        });
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(
            rows.some((row) => row.startsWith("I|0|Clip|")),
            rows.join(";"),
        );
        assert.ok(
            rows.some((row) => row.startsWith("G|1|3|")),
            rows.join(";"),
        );
        assert.equal(bakedDiagnostics(run.result, "Clip").length, 0, rows.join(";"));
        assert.deepEqual(stageLayerNames(run.result), ["Clip"], rows.join(";"));
    });
}

test("Lottie VM bakes an ineligible MovieClip tween target", async () => {
    // A multi-frame target admits only auto/zero-turn (the recorded live slice), so the same auto
    // mode with a nonzero turn count keeps its diagnosed rotation-mode bake.
    const turns = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            ease: 0,
            matrices: pivotFrames(3),
            motionTweenRotate: "auto",
            motionTweenRotateTimes: 2,
        },
    });
    assert.equal(turns.error, undefined);
    const turnRows = String(turns.result).split("\n");
    assert.ok(!turnRows.some((row) => row.startsWith("I|") || row.startsWith("G|")), turnRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(turns.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [0, "rotation-mode"],
            [1, "rotation-mode"],
        ],
        turnRows.join(";"),
    );

    // A stored negative count decodes to -1, which is still nonzero: only auto/0 is the recorded
    // multi-frame slice, so this keeps the bake too.
    const signedTurns = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            ease: 0,
            matrices: pivotFrames(3),
            motionTweenRotate: "auto",
            motionTweenRotateTimes: 65535,
        },
    });
    assert.equal(signedTurns.error, undefined);
    const signedRows = String(signedTurns.result).split("\n");
    assert.ok(!signedRows.some((row) => row.startsWith("I|") || row.startsWith("G|")), signedRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(signedTurns.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [0, "rotation-mode"],
            [1, "rotation-mode"],
        ],
        signedRows.join(";"),
    );

    // Only auto/zero-turn is the recorded multi-frame slice, so clockwise turns keep the bake even
    // though the same mode exports for a one-frame target.
    const clockwise = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            ease: 0,
            matrices: pivotFrames(3),
            motionTweenRotate: "clockwise",
            motionTweenRotateTimes: 1,
        },
    });
    assert.equal(clockwise.error, undefined);
    const clockwiseRows = String(clockwise.result).split("\n");
    assert.ok(!clockwiseRows.some((row) => row.startsWith("I|") || row.startsWith("G|")), clockwiseRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(clockwise.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [0, "rotation-mode"],
            [1, "rotation-mode"],
        ],
        clockwiseRows.join(";"),
    );

    // A span that starts before the exported range takes the row/G path; the tail pose is modeled so
    // the group's hold check passes.
    const before = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 6,
        tweenSpan: { start: 0, end: 4, ease: 0, matrices: [0, 25, 50, 75, 100].map((x) => rotation(0, x, 0)) },
        stageMatrices: { 5: rotation(0, 100, 0) },
        startFrame: 4,
        endFrame: 5,
    });
    assert.equal(before.error, undefined);
    const beforeRows = String(before.result).split("\n");
    assert.deepEqual(
        beforeRows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Clip|Clip|movieclip|0|0|2|1"],
        beforeRows.join(";"),
    );
    assert.match(String(before.result), /^G\|0\|4\|0\|0\|/m);
    assert.deepEqual(bakedDiagnostics(before.result, "Clip"), [], beforeRows.join(";"));
    assert.deepEqual(stageLayerNames(before.result), ["Clip"], beforeRows.join(";"));

    // A skewed span target has no wire matrix, so it keeps its bake as well.
    const skew = await runGroupExport({
        symbols: [{ name: "Clip", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            ease: 0,
            matrices: [{ a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 }, rotation(0, 50, 0), rotation(0, 100, 0)],
        },
    });
    assert.equal(skew.error, undefined);
    const skewRows = String(skew.result).split("\n");
    assert.ok(!skewRows.some((row) => row.startsWith("I|") || row.startsWith("G|")), skewRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(skew.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [0, "classic"],
            [1, "classic"],
        ],
        skewRows.join(";"),
    );
});

test("Lottie VM bakes a MovieClip tween target inside a symbol timeline", async () => {
    // A nested clip follows its parent's time remap, so only the stage admits a MovieClip row.
    const run = await runGroupExport({
        symbols: [
            {
                name: "Outer",
                itemType: "movie clip",
                contents: [["nested:Clip"], ["nested:Clip"], ["nested:Clip"]],
                innerSpan: true,
                innerEase: 0,
            },
            { name: "Clip", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] },
        ],
        parentFrameCount: 2,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The stage row is the Outer clip; the inner tween on the nested Clip bakes with its reasons.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["I|0|Outer"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Inner").map(({ frame, reason }) => [frame, reason]),
        [
            [0, "classic"],
            [1, "classic"],
        ],
        rows.join(";"),
    );
    assert.match(String(run.result), /^D\|0\|Inner\|nested-movieclip\|/m);
});

test("a script-free MovieClip playhead does not walk one tick per elapsed frame", () => {
    let scriptReads = 0;
    const scripts = new Proxy(
        {},
        {
            get(target, key) {
                if (typeof key === "string" && /^\d+$/.test(key)) {
                    scriptReads++;
                }
                return Reflect.get(target, key);
            },
        },
    );
    const context = createContext({});
    runInContext(bundle("lottie/movie-script"), context);
    Object.assign(context, {
        __timeline: { frameCount: 5, layers: [] },
        __plans: { $Clip: { scripts } },
    });
    const playback = runInContext("movieScriptFrames(__timeline, 3, 4, '$Clip', __plans, false)", context) as {
        frames: number[];
    };
    assert.deepEqual(Array.from(playback.frames), [3, 4, 0, 1]);
    // The tick walk read scripts[frame] once per elapsed frame (7 reads here); the shortcut reads none.
    assert.equal(scriptReads, 0, "a script-free playback must not walk the tick loop");
});
