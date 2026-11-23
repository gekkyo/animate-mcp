import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { runExportLottieJsfl, type StageMatrix } from "./harness.js";
import { callExportLottie, extraction, extractionWithRows, firstXs, stageLayerNames } from "./payload.js";

/**
 * Runs the production JSFL and decodes a successful extraction through `convert`.
 * Every group/instance-run test calls this, so a slot or kind collision fails in `convert`
 * (CODING_STANDARDS §26) without per-test opt-in; a run that reports a JSFL error skips the decode.
 * @param options Harness options for the export.
 * @returns The harness run result.
 */
async function runGroupExport(
    options: Parameters<typeof runExportLottieJsfl>[0],
): Promise<Awaited<ReturnType<typeof runExportLottieJsfl>>> {
    const run = await runExportLottieJsfl(options);
    if (run.error === undefined) {
        // Decoding here is the assertion: `convert` throws on a slot or kind collision.
        stageLayerNames(run.result);
    }
    return run;
}

/**
 * Builds a rotation matrix like the per-frame matrices Animate reads after convertToKeyframes (probe evidence).
 * @param degrees Rotation angle.
 * @param tx Horizontal translation.
 * @param ty Vertical translation.
 * @returns Animate-style matrix.
 */
const rotation = (degrees: number, tx: number, ty: number) => {
    const radians = (degrees * Math.PI) / 180;
    return { a: Math.cos(radians), b: Math.sin(radians), c: -Math.sin(radians), d: Math.cos(radians), tx, ty };
};

/**
 * Reads the vertex list of the first shape row in one frame.
 * @param payload Raw JSFL result.
 * @param frame Zero-based frame.
 * @returns Vertex coordinates, or undefined when the frame has no shape row.
 */
const verticesAt = (payload: unknown, frame: number) =>
    String(payload)
        .split("\n")
        .find((line) => line.startsWith(`S|${frame}|`))
        ?.split("|")[6]
        .split(";")
        .map((point) => point.split(",").map(Number));

/**
 * Runs the exporter with one Classic span on a single "Move" symbol layer.
 * @param tweenSpan Span fixture.
 * @param parentFrameCount Timeline frame count.
 * @returns JSFL run result.
 */
const runTweenSpan = (
    tweenSpan: NonNullable<Parameters<typeof runExportLottieJsfl>[0]["tweenSpan"]>,
    parentFrameCount: number,
) => runGroupExport({ symbols: [{ name: "Move" }], parentFrameCount, tweenSpan });

/**
 * Reads the endpoint rotations of the first G (group transform) row.
 * @param rows Export output rows.
 * @returns Start and end rotation in degrees, or undefined without a group row.
 */
function groupRotations(rows: string[]): { start: number; end: number } | undefined {
    const row = rows.find((line) => line.startsWith("G|"));
    if (!row) {
        return undefined;
    }
    const fields = row.split("|").map(Number);
    return { start: fields[9], end: fields[14] };
}

/**
 * Lists a layer's `tween-baked` diagnostic frames and reasons.
 * @param payload Raw JSFL result.
 * @param layer Layer name.
 * @returns Zero-based frame and reason pairs in row order.
 */
function bakedDiagnostics(payload: unknown, layer: string) {
    return String(payload)
        .split("\n")
        .filter((row) => row.startsWith("D|"))
        .map((row) => row.split("|"))
        .filter(([, , name, kind]) => decodeURIComponent(name) === layer && kind === "tween-baked")
        .map(([, frame, , , reason]) => ({ frame: Number(frame), reason }));
}

/**
 * Samples one converted layer's time remap at a parent frame.
 * @param layer Converted Lottie layer.
 * @param frame Zero-based parent frame.
 * @param frameRate Parent frame rate.
 * @returns Symbol-local frame the layer shows, or undefined without a remap.
 */
const remapFrame = (
    layer: ReturnType<typeof convert>["animation"]["layers"][number],
    frame: number,
    frameRate = 24,
): number | undefined => {
    const remap = layer.tm;
    if (!remap) {
        return undefined;
    }
    if (remap.a === 0) {
        return Math.round(remap.k * frameRate);
    }
    // The converter writes one key per slope change, so a whole-frame sample is either a key or
    // lies on the linear segment between two keys.
    let index = 0;
    while (index + 1 < remap.k.length && remap.k[index + 1].t <= frame) {
        index++;
    }
    const key = remap.k[index];
    const next = remap.k[index + 1];
    const value = next ? key.s[0] + ((frame - key.t) / (next.t - key.t)) * (next.s[0] - key.s[0]) : key.s[0];
    return Math.round(value * frameRate);
};

/**
 * Reads the playhead the converted instance layers show on each parent frame.
 * @param payload Raw JSFL result.
 * @param frameCount Exported frame count.
 * @returns Symbol-local frame per parent frame, or undefined where no layer covers it.
 */
const playheads = (payload: unknown, frameCount: number) => {
    const layers = convert(String(payload)).animation.layers;
    return Array.from({ length: frameCount }, (_, frame) => {
        // A raised `op` (a playhead ahead of parent time) overlaps the next run at its boundary
        // frame; that earlier layer is faded out there, so the later run (higher `ip`) owns it.
        const covering = layers.filter((candidate) => candidate.ip <= frame && frame < candidate.op);
        const layer = covering.reduce<(typeof covering)[number] | undefined>(
            (latest, candidate) => (latest === undefined || candidate.ip >= latest.ip ? candidate : latest),
            undefined,
        );
        // A layer with no remap plays at parent time.
        return layer ? (remapFrame(layer, frame) ?? frame) : undefined;
    });
};

/**
 * Lists each instance row's visible range.
 * @param payload Raw JSFL result.
 * @returns "start|end" of every instance row, in row order.
 */
const instanceRanges = (payload: unknown) =>
    String(payload)
        .split("\n")
        .filter((row) => row.startsWith("I|"))
        .map((row) => row.split("|").slice(6, 8).join("|"));

/**
 * Writes one extraction payload through the tool and reads the Lottie layers back.
 * @param payload Raw JSFL result.
 * @returns Asset ids and each layer's `[name, ip, op, refId]`.
 */
async function writtenAnimation(payload: unknown) {
    const root = await mkdtemp(join(tmpdir(), "lottie-movieclip-tween-"));
    const called = await callExportLottie("", { outputDir: root }, String(payload));
    try {
        assert.equal(called.result.isError, undefined);
        const path = (called.result.structuredContent as { path?: string } | undefined)?.path;
        assert.ok(path);
        const written = JSON.parse(await readFile(path, "utf8")) as {
            assets: { id: string }[];
            layers: { nm: string; ip: number; op: number; refId?: string }[];
        };
        return {
            assets: written.assets.map((asset) => asset.id),
            layers: written.layers.map((layer) => [layer.nm, layer.ip, layer.op, layer.refId]),
        };
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
}

test("Lottie harness rejects a span whose matrices miss a frame", async () => {
    // A short matrices array used to write an undefined matrix into the copy, which surfaced as a
    // confusing bake; the fixture now fails at construction.
    await assert.rejects(
        runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 4,
            tweenSpan: { start: 0, end: 3, matrices: [0, 10, 20].map((x) => rotation(0, x, 0)) },
        }),
        /needs 4 matrices/,
    );
});

test("Lottie export emits a rotating Classic tween as a group with one local shape row", async () => {
    const matrices = [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, ease: 0, matrices },
        copyDir: "/var/tmp",
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.equal(
        rows.filter((row) => row.startsWith("S|")).length,
        1,
        `one local-coordinate path row: ${rows.join(";")}`,
    );
    assert.ok(
        rows.some((row) => row.startsWith("G|0|3|0|0|")),
        "group transform row emitted",
    );
    assert.ok(!rows.some((row) => row.includes("tween-baked")), "accepted rotation is not reported as baked");
    assert.ok(!rows.some((row) => /^D\|\d+\|Move\|tween\|/.test(row)), "no unsupported-tween diagnostic remains");
    // Conversion ran on the copy only: layer 0, frames 0..2, and the original span is untouched.
    assert.deepEqual(run.convertCalls, [[0, 0, 3]]);
    assert.equal(run.timeline.layers[0].frames[1].startFrame, 0);
    assert.deepEqual(
        run.copyEvents.map((event) => event.split(":")[0]),
        ["saveAsCopy", "open", "close", "remove"],
    );
    assert.match(run.copyEvents[0], /^saveAsCopy:file:\/\/\/var\/tmp\/lottie-export-\d+\.fla$/);
    assert.equal(run.copyEvents[2], "close:false");
    assert.equal(run.activeDoc(), run.originalDoc);
});

test("Lottie export keeps a later instance row stable across a grouped span's suppressed frames", async () => {
    const matrices = [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other" }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, ease: 0, matrices },
        copyDir: "/var/tmp",
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["I|0|Move", "I|1|Other"],
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("G|0|3|0|0|")),
        "the group transform drives the instance row",
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("S|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["S|0|0", "S|0|0"],
        "only the symbol definitions carry local shapes",
    );
});

/**
 * Builds per-frame matrices whose pivot moves along a straight line while rotation advances.
 * @param count Number of frames.
 * @param stepDegrees Rotation step per frame (default 30).
 * @returns Animate-style matrices with a fixed local pivot at (10, 20).
 */
const pivotFrames = (count: number, stepDegrees = 30) => {
    const pivot = { x: 10, y: 20 };
    return Array.from({ length: count }, (_, frame) => {
        const radians = (frame * stepDegrees * Math.PI) / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        const worldX = 40 + frame * 10;
        return {
            a: cos,
            b: sin,
            c: -sin,
            d: cos,
            tx: worldX - (cos * pivot.x - sin * pivot.y),
            ty: 60 - (sin * pivot.x + cos * pivot.y),
        };
    });
};

test("Lottie VM emits one G row per adjacent span of one stage symbol", async () => {
    const frames = pivotFrames(5);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 2, end: 4, ease: 0, matrices: frames.slice(2) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|2|0|0", "G|2|4|0|0"],
        rows.join(";"),
    );
    assert.equal(rows.filter((row) => row.startsWith("S|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
    assert.deepEqual(run.convertCalls, [
        [0, 0, 2],
        [0, 2, 4],
    ]);
});

test("Lottie VM keeps a constant off-pose lead hold on the G path", async () => {
    const frames = pivotFrames(11);
    const parked = { ...frames[3], tx: frames[3].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: {
            0: parked,
            1: parked,
            2: parked,
            9: frames[8],
            10: frames[8],
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|3|8", "G|0|0"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
    // The explicit hold key carries the parked pose; the span's key pair stays unchanged.
    const layer = convert(String(run.result)).animation.layers.find(({ nm }) => nm === "Move");
    assert.ok(layer?.ks.p.a === 1);
    const keys = (layer.ks.p as { k: { t: number; s: number[]; h?: number }[] }).k;
    assert.deepEqual(
        keys.map(({ t, h }) => ({ t, ...(h ? { h } : {}) })),
        [{ t: 0, h: 1 }, { t: 3 }, { t: 8 }],
    );
    assert.ok(Math.abs(keys[0].s[0] - 110) <= 0.01, "the lead key carries the parked world x");
    assert.ok(Math.abs(keys[1].s[0] - 70) <= 0.01, "the span key keeps the tween's start world x");
});

test("Lottie VM keeps a constant off-pose gap hold on the G path", async () => {
    const frames = pivotFrames(10);
    const parked = { ...frames[2], tx: frames[2].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 10,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 5, end: 8, ease: 0, matrices: frames.slice(5, 9) },
        ],
        stageMatrices: { 3: parked, 4: parked, 9: frames[8] },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|0|2", "G|5|8", "G|3|3"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM keeps a constant off-pose tail hold on the G path", async () => {
    const frames = pivotFrames(10);
    const parked = { ...frames[6], tx: frames[6].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 10,
        tweenSpans: [{ start: 2, end: 6, ease: 0, matrices: frames.slice(2, 7) }],
        stageMatrices: {
            0: frames[2],
            1: frames[2],
            7: parked,
            8: parked,
            9: parked,
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|2|6", "G|7|7"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM groups a one-frame off-pose gap hold", async () => {
    const frames = pivotFrames(7);
    const parked = frames[3];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 7,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: frames.slice(0, 3) },
            { start: 4, end: 6, ease: 0, matrices: frames.slice(4) },
        ],
        stageMatrices: { 3: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|0|2", "G|4|6", "G|3|3"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});
test("Lottie VM merges adjacent non-rotating instance spans without a pivot fit", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 5,
        tweenSpans: [
            { start: 0, end: 2, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
            { start: 2, end: 4, ease: 0, matrices: [100, 150, 200].map((x) => rotation(0, x, 0)) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // Both spans share the origin pivot and the one instance row; the converter merges their keys.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 7).join("|")),
        ["G|0|2|0|0|0|0", "G|2|4|0|0|0|0"],
        rows.join(";"),
    );
    assert.equal(rows.filter((row) => row.startsWith("I|0|Outer|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM groups a non-rotating instance span that ends after the exported range", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpan: {
            start: 0,
            end: 10,
            ease: 0,
            matrices: Array.from({ length: 11 }, (_, index) => rotation(0, index * 20, 5)),
        },
        endFrame: 7,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // A G terminal may extend past the exported range, like a rotating span's.
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|10|0|0"],
        rows.join(";"),
    );
    assert.match(String(run.result), /^I\|0\|Outer\|Outer\|loop\|0\|/m);
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM groups a non-rotating instance span that starts before the exported range", async () => {
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpan: {
            start: 0,
            end: 10,
            ease: 0,
            matrices: Array.from({ length: 11 }, (_, index) => rotation(0, index * 20, 5)),
        },
        startFrame: 5,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The span's start keyframe is outside the export, but the full-span G row still covers it.
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|")),
        rows.join(";"),
    );
    assert.deepEqual(
        rows.filter((row) => row.startsWith("I|")).map((row) => row.split("|").slice(0, 9).join("|")),
        ["I|0|Outer|Outer|loop|0|0|7|1", "I|0|Inner|Inner|loop|0|0|1|1"],
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Outer"), [], rows.join(";"));
});

test("Lottie VM keeps the compact path when a non-rotating instance span cannot group", async () => {
    // Both spans are candidates now that a MovieClip tween target is admitted, but they name
    // different items, so the layer cannot group and the Outer span keeps the compact E path it had.
    /** Builds the span's axis-aligned translation matrices.
     * @param count Number of span frames.
     * @returns One matrix per frame.
     */
    const translations = (count: number) => Array.from({ length: count }, (_, index) => rotation(0, index * 20, 5));
    const run = await runGroupExport({
        symbols: [
            { name: "Move" },
            { name: "Clip", itemType: "movie clip" },
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpans: [
            { layer: 0, start: 0, end: 4, ease: 0, libraryItem: "Clip", matrices: translations(5) },
            { layer: 0, start: 5, end: 10, ease: 0, libraryItem: "Outer", matrices: translations(6) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    // The group fails on span-count, and the fallback keeps the span's two-key path instead of baking.
    assert.ok(rows.includes("E|5|10|0|0"), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.includes("group=span-count")), rows.join(";"));
    assert.ok(rows.includes("D|5|Move|tween-baked|classic"), rows.join(";"));
});

test("Lottie group pivot fits the logged Animate tween matrices", async () => {
    const samples = [
        [40, 10, 0, 1, 1],
        [79.8, 12.7, 7.3716026267, 1.0607078003, 1.0609538386],
        [118.45, 15.25, 14.4425453501, 1.1189168854, 1.1194349581],
        [155.95, 17.65, 21.2125089452, 1.174683666, 1.1754318717],
        [192.1, 20, 27.6817747473, 1.2279347214, 1.2289446055],
        [227.1, 22.4, 33.8491614859, 1.2787329401, 1.2799644668],
        [260.65, 24.75, 39.7173404965, 1.3270596025, 1.3284897002],
        [292.85, 27.25, 45.2832322267, 1.3728954051, 1.3745354033],
        [323.5, 29.75, 50.5487592421, 1.4162533733, 1.4180721375],
        [352.65, 32.4, 55.513323822, 1.4571472001, 1.4591535164],
        [380, 35.05, 60.1771008917, 1.4955628415, 1.4977374907],
    ];
    const matrices = samples.map(([tx, ty, degrees, scaleX, scaleY]) => {
        const radians = (degrees * Math.PI) / 180;
        return {
            a: scaleX * Math.cos(radians),
            b: scaleX * Math.sin(radians),
            c: -scaleY * Math.sin(radians),
            d: scaleY * Math.cos(radians),
            tx,
            ty,
        };
    });
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 25, matrices },
    });
    assert.equal(run.error, undefined);
    const group = String(run.result)
        .split("\n")
        .find((row) => row.startsWith("G|"));
    assert.ok(group, String(run.result));
    const fields = group.split("|").map(Number);
    assert.ok(Math.abs(fields[5] - 19.2593) < 0.01 && Math.abs(fields[6] - 9.9559) < 0.01, group);
    assert.ok(!String(run.result).includes("group-out-of-tolerance"));
});

test("Lottie VM groups two spans of one rotation with a layer-wide pivot", async () => {
    // Matrices recovered from the 2026-11-20 spans smoke run (adjacent layer, 0-5 and 5-10).
    // Fitting each span alone gives pivots 0.86 px apart, which the old layer-wide anchor check
    // rejected; one joint fit keeps every sampled frame within the 0.5 px tolerance.
    const matrices = [
        { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 35 },
        { a: 0.978134155, b: 0.207901001, c: -0.207901001, d: 0.978134155, tx: 42.5, ty: 31.1 },
        { a: 0.913543701, b: 0.406723022, c: -0.406723022, d: 0.913543701, tx: 45.8, ty: 27.7 },
        { a: 0.809005737, b: 0.587783813, c: -0.587783813, d: 0.809005737, tx: 49.7, ty: 25.15 },
        { a: 0.669113159, b: 0.743133545, c: -0.743133545, d: 0.669113159, tx: 54.05, ty: 23.45 },
        { a: 0.5, b: 0.866027832, c: -0.866027832, d: 0.5, tx: 58.65, ty: 22.65 },
        { a: 0.309005737, b: 0.95098877, c: -0.95098877, d: 0.309005737, tx: 63.4, ty: 22.9 },
        { a: 0.104537964, b: 0.994445801, c: -0.994445801, d: 0.104537964, tx: 67.95, ty: 24.1 },
        { a: -0.104492188, b: 0.994430542, c: -0.994430542, d: -0.104492187, tx: 72.1, ty: 26.15 },
        { a: -0.30897522, b: 0.95098877, c: -0.95098877, d: -0.30897522, tx: 75.75, ty: 29.05 },
        { a: -0.499984741, b: 0.865997314, c: -0.865997314, d: -0.499984741, tx: 78.65, ty: 32.65 },
    ];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 5, ease: 0, matrices: matrices.slice(0, 6) },
            { start: 5, end: 10, ease: 0, matrices: matrices.slice(5) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|5|0|0", "G|5|10|0|0"],
        rows.join(";"),
    );
    assert.equal(rows.filter((row) => row.startsWith("S|")).length, 1, rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
    const anchors = rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(5, 7).map(Number));
    for (const [x, y] of anchors) {
        assert.ok(Math.abs(x - 19.7933) < 0.05 && Math.abs(y - 10.3352) < 0.05, `${x},${y}`);
    }
});

test("Lottie VM bakes adjacent spans whose shared frame disagrees", async () => {
    const frames = pivotFrames(11, 15);
    const spans = [
        { start: 0, end: 5, ease: 0, matrices: frames.slice(0, 6) },
        { start: 5, end: 10, ease: 0, matrices: frames.slice(5) },
    ];
    const shared = frames[5];
    /**
     * Applies a uniform scale or extra rotation about the fixture pivot without moving it.
     * @param matrix Source matrix.
     * @param factor Uniform scale factor.
     * @param degrees Extra rotation in degrees.
     * @returns Transformed matrix.
     */
    const aboutPivot = (matrix: StageMatrix, factor: number, degrees: number): StageMatrix => {
        const pivot = { x: 10, y: 20 };
        const radians = Math.atan2(matrix.b, matrix.a) + (degrees * Math.PI) / 180;
        const a = Math.cos(radians) * factor;
        const b = Math.sin(radians) * factor;
        const c = -Math.sin(radians) * factor;
        const d = Math.cos(radians) * factor;
        const worldX = matrix.tx + matrix.a * pivot.x + matrix.c * pivot.y;
        const worldY = matrix.ty + matrix.b * pivot.x + matrix.d * pivot.y;
        return { a, b, c, d, tx: worldX - (a * pivot.x + c * pivot.y), ty: worldY - (b * pivot.x + d * pivot.y) };
    };
    const cases = [
        { name: "position", matrix: { ...shared, tx: shared.tx + 2 } },
        { name: "scale", matrix: aboutPivot(shared, 1.05, 0) },
        { name: "rotation", matrix: aboutPivot(shared, 1, 2) },
    ];
    for (const { name, matrix } of cases) {
        const run = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 11,
            tweenSpans: spans,
            convertedFrameMatrices: { 5: matrix },
        });
        assert.equal(run.error, undefined, name);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), `${name}: ${rows.join(";")}`);
        assert.deepEqual(
            bakedDiagnostics(run.result, "Move"),
            Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=adjacent" })),
            `${name}: ${rows.join(";")}`,
        );
        const moveFrames = rows
            .filter((row) => row.startsWith("S|") && row.split("|")[3] === "Move")
            .map((row) => Number(row.split("|")[1]));
        assert.deepEqual(moveFrames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], `${name}: ${rows.join(";")}`);
    }
    const within = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        convertedFrameMatrices: { 5: { ...shared, tx: shared.tx + 0.3 } },
    });
    assert.equal(within.error, undefined);
    const withinRows = String(within.result).split("\n");
    assert.deepEqual(
        withinRows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 5).join("|")),
        ["G|0|5|0|0", "G|5|10|0|0"],
        withinRows.join(";"),
    );
    assert.ok(!withinRows.some((row) => row.startsWith("D|")), withinRows.join(";"));
});

test("Lottie VM bakes a span whose terminal keyframe swaps its item", async () => {
    // CODING_STANDARDS §9: a guard that refuses a terminal item swap gets its own test.
    const frames = pivotFrames(7);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 7,
        tweenSpan: { start: 0, end: 6, ease: 0, matrices: frames, endLibraryItem: "Other" },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 6 }, (_, frame) => ({ frame, reason: "classic;group=item" })),
        rows.join(";"),
    );
});

test("Lottie VM bakes a terminal item swap before a gap", async () => {
    const frames = pivotFrames(11);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 3, ease: 0, matrices: frames.slice(0, 4), endLibraryItem: "Other" },
            { start: 5, end: 8, ease: 0, matrices: frames.slice(5, 9) },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        [
            ...Array.from({ length: 3 }, (_, frame) => ({ frame, reason: "classic;group=item" })),
            ...Array.from({ length: 3 }, (_, index) => ({
                frame: index + 5,
                reason: "classic;group=span-count:1/2",
            })),
        ],
        rows.join(";"),
    );
});

test("Lottie VM writes a hold key when a run drifts inside tolerance from its first frame", async () => {
    // CODING_STANDARDS §8: the implicit-hold path leans on the whole run matching the span pose.
    const frames = pivotFrames(11);
    /**
     * Shifts the span-start matrix along x.
     * @param dx Horizontal offset.
     * @returns Shifted matrix.
     */
    const shifted = (dx: number) => ({ ...frames[3], tx: frames[3].tx + dx });
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: { 0: shifted(0.3), 1: shifted(0.3), 2: shifted(0.7), 9: frames[8], 10: frames[8] },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|3|8", "G|0|0"],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM pins a lead hold to the exported range start", async () => {
    // CODING_STANDARDS §23: a range starting inside a hold pins the from-based hold key.
    const frames = pivotFrames(11);
    const parked = { ...frames[5], tx: frames[5].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move", firstFrame: 2 }],
        parentFrameCount: 11,
        tweenSpan: { start: 5, end: 10, ease: 0, matrices: frames.slice(5, 11) },
        startFrame: 4,
        endFrame: 11,
        stageMatrices: { 0: parked, 1: parked, 2: parked, 3: parked, 4: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|3|3|")),
        rows.join(";"),
    );
    const layer = convert(String(run.result)).animation.layers.find(({ nm }) => nm === "Move");
    assert.ok(layer?.ks.p.a === 1);
    const keys = (layer.ks.p as { k: { t: number; s: number[]; h?: number }[] }).k;
    assert.deepEqual(
        keys.map(({ t, h }) => ({ t, ...(h ? { h } : {}) })),
        [{ t: 0, h: 1 }, { t: 2 }, { t: 7 }],
        rows.join(";"),
    );
    assert.ok(Math.abs(keys[0].s[0] - 130) <= 0.01, "the hold key starts at the exported range start's pose");
});

test("Lottie VM pins a gap hold to the exported range start", async () => {
    // CODING_STANDARDS §23: a range starting inside a hold pins the from-based hold key.
    const frames = pivotFrames(12);
    const parked = { ...frames[3], tx: frames[3].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move", firstFrame: 2 }],
        parentFrameCount: 12,
        tweenSpans: [
            { start: 0, end: 3, ease: 0, matrices: frames.slice(0, 4) },
            { start: 8, end: 11, ease: 0, matrices: frames.slice(8, 12) },
        ],
        startFrame: 7,
        endFrame: 12,
        stageMatrices: { 4: parked, 5: parked, 6: parked, 7: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|6|6|")),
        rows.join(";"),
    );
    const layer = convert(String(run.result)).animation.layers.find(({ nm }) => nm === "Move");
    assert.ok(layer?.ks.p.a === 1);
    const keys = (layer.ks.p as { k: { t: number; s: number[]; h?: number }[] }).k;
    assert.deepEqual(
        keys.map(({ t, h }) => ({ t, ...(h ? { h } : {}) })),
        [{ t: 0, h: 1 }, { t: 2 }, { t: 5 }],
        rows.join(";"),
    );
});

test("Lottie VM keeps shear decisions in parity across the three matrix checks", async () => {
    // CODING_STANDARDS §26: the JSFL probes run through runGroupExport, so the same rows reach
    // convert. §19: the matrices and their expected verdicts are the documented threshold cases.
    const cases = [
        {
            name: "rounded rotation, scale 1",
            matrix: { a: 0.8660254037844387, b: 0.5, c: -0.500034, d: 0.8660254037844387, tx: 0, ty: 0 },
            accepted: true,
        },
        {
            name: "rounded rotation, scale 1.3",
            matrix: {
                a: 0.3311004638671875,
                b: 1.254852294921875,
                c: -1.2558746337890625,
                d: 0.33135986328125,
                tx: 0,
                ty: 0,
            },
            accepted: true,
        },
        {
            name: "exact isotropic rotation",
            matrix: {
                a: Math.cos(Math.PI / 6),
                b: Math.sin(Math.PI / 6),
                c: -Math.sin(Math.PI / 6),
                d: Math.cos(Math.PI / 6),
                tx: 0,
                ty: 0,
            },
            accepted: true,
        },
        {
            name: "true shear c=-0.3",
            matrix: { a: 1.2976, b: 0.7438, c: -0.3, d: 0.693, tx: 0, ty: 0 },
            accepted: false,
        },
        {
            name: "non-isotropic 1-degree shear",
            matrix: { a: 100, b: 0, c: 0.0001745, d: 0.01, tx: 0, ty: 0 },
            accepted: false,
        },
        {
            name: "shear ratio just inside 1e-4",
            matrix: { a: 1, b: 0, c: 0.00009, d: 1, tx: 0, ty: 0 },
            accepted: true,
        },
        {
            name: "shear ratio just outside 1e-4",
            matrix: { a: 1, b: 0, c: 0.00011, d: 1, tx: 0, ty: 0 },
            accepted: false,
        },
    ];
    const base = await runGroupExport({ symbols: [{ name: "Move" }], parentFrameCount: 2 });
    assert.equal(base.error, undefined);
    const groupTransform = (base.context as { groupTransform: (matrix: object) => object | null }).groupTransform;
    /**
     * Runs the converter's instance-row matrix check.
     * @param matrix Wire matrix.
     * @param matrix.a Matrix a.
     * @param matrix.b Matrix b.
     * @param matrix.c Matrix c.
     * @param matrix.d Matrix d.
     * @returns True when convert accepts the instance row.
     */
    const convertAccepts = (matrix: { a: number; b: number; c: number; d: number }) => {
        try {
            convert(
                [
                    "META|/tmp/movie.fla|movie.fla|24|550|400|3|0|2",
                    `I|0|Move|Move|loop|0|0|3|${matrix.a}|${matrix.b}|${matrix.c}|${matrix.d}|0|0|100`,
                    "A|Move|Move|1|0|0",
                    "S|0|0|Inner|#123456|1|0,0;10,0;10,10;0,10",
                ].join("\n"),
            );
            return true;
        } catch {
            return false;
        }
    };
    for (const { name, matrix, accepted } of cases) {
        const grouped = groupTransform(matrix) !== null;
        const instance = await runGroupExport({
            symbols: [{ name: "Move", matrix }],
            parentFrameCount: 2,
        });
        const instanceAccepted =
            instance.error === undefined &&
            String(instance.result)
                .split("\n")
                .some((row) => row.startsWith("I|0|Move|"));
        assert.equal(grouped, accepted, `${name}: groupTransform`);
        assert.equal(instanceAccepted, accepted, `${name}: instanceMatrixOk`);
        assert.equal(convertAccepts(matrix), accepted, `${name}: convert`);
    }
    // Known intentional difference (reported, not fixed here): instanceMatrixOk also requires an
    // absolute determinant above 1e-4, so a tiny uniform scale is refused an instance row while
    // groupTransform and convert accept it.
    const tiny = { a: 0.005, b: 0, c: 0, d: 0.005, tx: 0, ty: 0 };
    assert.equal(groupTransform(tiny) !== null, true, "groupTransform accepts the small-scale rotation");
    assert.equal(convertAccepts(tiny), true, "convert accepts the small-scale rotation");
    const tinyRun = await runGroupExport({ symbols: [{ name: "Move", matrix: tiny }], parentFrameCount: 2 });
    assert.ok(
        !String(tinyRun.result)
            .split("\n")
            .some((row) => row.startsWith("I|")),
        "instanceMatrixOk's absolute determinant floor flattens the small-scale rotation",
    );
});

test("Lottie VM references rounded rotation instances and flattens a sheared matrix", async () => {
    // CODING_STANDARDS §26: both rows still feed convert via runGroupExport, so a slot or matrix
    // mismatch fails there as well.
    const rounded = await runGroupExport({
        symbols: [
            {
                name: "Move",
                matrix: {
                    a: 0.3311004638671875,
                    b: 1.254852294921875,
                    c: -1.2558746337890625,
                    d: 0.33135986328125,
                    tx: 0,
                    ty: 0,
                },
            },
        ],
        parentFrameCount: 2,
    });
    assert.equal(rounded.error, undefined);
    assert.ok(
        String(rounded.result)
            .split("\n")
            .some((row) => row.startsWith("I|0|Move|")),
        String(rounded.result),
    );
    const sheared = await runGroupExport({
        symbols: [
            {
                name: "Move",
                matrix: { a: 100, b: 0, c: 0.0001745, d: 0.01, tx: 0, ty: 0 },
            },
        ],
        parentFrameCount: 2,
    });
    assert.equal(sheared.error, undefined);
    const shearedRows = String(sheared.result).split("\n");
    assert.ok(!shearedRows.some((row) => row.startsWith("I|")), shearedRows.join(";"));
    assert.ok(
        shearedRows.some((row) => row.startsWith("S|") && row.split("|")[3] === "Move"),
        shearedRows.join(";"),
    );
});

test("Lottie VM keeps hold pseudo-spans after instance runs", async () => {
    // CODING_STANDARDS §26: the hold rows follow the real spans, so groupInstanceRuns still reads
    // the real span as spans[0] and keeps its playback rows/tm. §8: this ordering is the guarantee,
    // not a re-check.
    for (const symbolType of ["graphic", "movie clip"]) {
        const frames = pivotFrames(11);
        const parked = { ...frames[3], tx: frames[3].tx + 40 };
        const run = await runGroupExport({
            symbols: [{ name: "Move", symbolType, contents: [["shape"], ["shape"], ["shape"]] }],
            parentFrameCount: 11,
            tweenSpan: { start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) },
            stageMatrices: { 0: parked, 1: parked, 2: parked, 9: frames[8], 10: frames[8] },
        });
        assert.equal(run.error, undefined, symbolType);
        const rows = String(run.result).split("\n");
        assert.deepEqual(
            rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
            ["G|3|8", "G|0|0"],
            `${symbolType}: ${rows.join(";")}`,
        );
        assert.ok(
            rows.some((row) => row.startsWith("I|")),
            `${symbolType}: ${rows.join(";")}`,
        );
        const animation = convert(String(run.result)).animation;
        assert.ok(
            animation.layers.some((layer) => layer.tm !== undefined),
            `${symbolType}: the instance row keeps its time remap`,
        );
    }
});

test("Lottie VM keeps a tail hold inside the exported range", async () => {
    // CODING_STANDARDS §23: a range ending inside the tail keeps the hold key.
    const frames = pivotFrames(12);
    const parked = { ...frames[8], tx: frames[8].tx + 40 };
    const run = await runGroupExport({
        symbols: [{ name: "Move", firstFrame: 2 }],
        parentFrameCount: 12,
        tweenSpan: { start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) },
        startFrame: 1,
        endFrame: 11,
        stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3], 9: parked, 10: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|9|9|")),
        rows.join(";"),
    );
    const layer = convert(String(run.result)).animation.layers.find(({ nm }) => nm === "Move");
    assert.ok(layer?.ks.p.a === 1);
    const keys = (layer.ks.p as { k: { t: number; s: number[]; h?: number }[] }).k;
    assert.deepEqual(
        keys.map(({ t, h }) => ({ t, ...(h ? { h } : {}) })),
        [{ t: 0 }, { t: 3 }, { t: 8, h: 1 }, { t: 9 }],
        rows.join(";"),
    );
    const tailKey = keys.at(-1);
    assert.ok(tailKey);
    assert.ok(Math.abs(tailKey.s[0] - (parked.tx + parked.a * 10 + parked.c * 20)) <= 0.01);
});

test("Lottie VM drops hold rows when a grouped layer cancels with slot drift", async () => {
    // CODING_STANDARDS §8/§9: cancel must drop hold rows, never leave a dead row behind.
    const frames = pivotFrames(11, 15);
    const parked = { ...frames[3], tx: frames[3].tx + 40 };
    const run = await runGroupExport({
        symbols: [
            { name: "CoverA", stageLayer: 0 },
            // The harness selects the span's element by symbol order, so Move sits at index 1.
            { name: "Move", stageLayer: 1 },
            { name: "CoverB", stageLayer: 0, stageStartFrame: 3 },
        ],
        parentFrameCount: 11,
        tweenSpan: { layer: 1, start: 3, end: 10, ease: 0, matrices: frames.slice(3, 11) },
        stageMatrices: { 0: parked, 1: parked, 2: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 7 }, (_, index) => ({ frame: index + 3, reason: "classic;group=slot-drift" })),
        rows.join(";"),
    );
});

test("Lottie VM retries two grouped layers that lose their slots", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        // A second element joins layer 0 at frame 3, so both rotating layers' shape slots move.
        symbols: [
            { name: "CoverA", stageLayer: 0 },
            { name: "CoverB", stageLayer: 0, stageStartFrame: 3 },
            { name: "MoveA", stageLayer: 1 },
            { name: "MoveB", stageLayer: 2 },
        ],
        parentFrameCount: 11,
        tweenSpans: [
            { layer: 1, start: 0, end: 10, ease: 0, matrices: frames },
            { layer: 2, start: 0, end: 10, ease: 0, matrices: frames },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    for (const layer of ["MoveA", "MoveB"]) {
        assert.deepEqual(
            bakedDiagnostics(run.result, layer),
            Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=slot-drift" })),
            rows.join(";"),
        );
        const shapeFrames = rows
            .filter((row) => row.startsWith("S|") && row.split("|")[3] === layer)
            .map((row) => Number(row.split("|")[1]));
        assert.deepEqual(shapeFrames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], rows.join(";"));
    }
});

test("Lottie VM bakes a grouped layer when a preceding layer moves its shape slot", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        // A second element joins layer 0 at frame 3, so the rotating layer's shape slot moves by one.
        symbols: [
            { name: "CoverA", stageLayer: 0 },
            { name: "CoverB", stageLayer: 0, stageStartFrame: 3 },
            { name: "Move", stageLayer: 1 },
        ],
        parentFrameCount: 11,
        tweenSpan: { layer: 1, start: 0, end: 10, ease: 0, matrices: frames },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        Array.from({ length: 10 }, (_, frame) => ({ frame, reason: "classic;group=slot-drift" })),
        rows.join(";"),
    );
    const moveFrames = rows
        .filter((row) => row.startsWith("S|") && row.split("|")[3] === "Move")
        .map((row) => Number(row.split("|")[1]));
    assert.deepEqual(moveFrames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], rows.join(";"));
});

test("Lottie VM emits a group candidate with several paths or a stroke as a symbol instance", async () => {
    const frames = pivotFrames(11, 15);
    const fixtures = [
        { name: "Move", contents: [["shape", "shape"]] },
        {
            name: "Move",
            edgeOverrides: Array.from({ length: 4 }, () => ({
                stroke: {
                    style: "solid",
                    color: "#ff0000",
                    thickness: 4,
                    capType: "round",
                    joinType: "miter",
                    miterLimit: 3,
                },
            })),
        },
    ];
    for (const symbol of fixtures) {
        for (const matrices of [frames, Array.from({ length: 11 }, (_, index) => rotation(0, index * 10, 5))]) {
            const run = await runGroupExport({
                symbols: [symbol],
                parentFrameCount: 11,
                tweenSpan: { start: 0, end: 10, ease: 0, matrices },
            });
            assert.equal(run.error, undefined);
            const rows = String(run.result).split("\n");
            // The symbol keeps its local geometry in an A section; the group animates the instance row.
            assert.match(String(run.result), /^I\|0\|Move\|Move\|loop\|0\|/m);
            assert.ok(
                rows.some((row) => row.startsWith("G|0|10|0|0|")),
                rows.join(";"),
            );
            assert.ok(!rows.some((row) => row.includes("slot-geometry")), rows.join(";"));
            assert.ok(
                rows.some((row) => row.startsWith("A|Move|Move|1|0|0")),
                rows.join(";"),
            );
        }
    }
});

test("Lottie VM emits a group whose symbol contains a nested instance as a symbol chain", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        symbols: [
            { name: "Outer", contents: [["nested:Inner"]] },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.match(String(run.result), /^I\|0\|Outer\|Outer\|loop\|0\|/m);
    assert.match(String(run.result), /^I\|0\|Inner\|Inner\|loop\|0\|/m);
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|0|0|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("A|Outer|Outer|1|0|0")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("A|Inner|Inner|1|0|0")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.includes("tween-baked")), rows.join(";"));
});

test("Lottie VM bakes a group whose held frames carry a color effect", async () => {
    const frames = pivotFrames(11);
    const cases: {
        name: string;
        spans: NonNullable<Parameters<typeof runExportLottieJsfl>[0]["tweenSpans"]>;
        stageMatrices: Record<number, StageMatrix>;
        colorFrame: number;
        detail: string;
        bakedFrames: number[];
    }[] = [
        {
            name: "lead",
            spans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
            stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3] },
            colorFrame: 1,
            detail: "classic;group=hold:lead@2",
            bakedFrames: [3, 4, 5, 6, 7],
        },
        {
            name: "gap",
            spans: [
                { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
                { start: 7, end: 10, ease: 0, matrices: frames.slice(7) },
            ],
            stageMatrices: { 4: frames[4], 5: frames[4], 6: frames[4] },
            colorFrame: 5,
            detail: "classic;group=hold:gap@6",
            bakedFrames: [0, 1, 2, 3, 7, 8, 9],
        },
        {
            name: "tail",
            spans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
            stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3], 9: frames[8], 10: frames[8] },
            colorFrame: 9,
            detail: "classic;group=hold:tail@10",
            bakedFrames: [3, 4, 5, 6, 7],
        },
    ];
    for (const { name, spans, stageMatrices, colorFrame, detail, bakedFrames } of cases) {
        const run = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 11,
            tweenSpans: spans,
            stageMatrices,
            stageColorModes: { [colorFrame]: "brightness" },
        });
        assert.equal(run.error, undefined, name);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), `${name}: ${rows.join(";")}`);
        assert.deepEqual(
            bakedDiagnostics(run.result, "Move"),
            bakedFrames.map((frame) => ({ frame, reason: detail })),
            `${name}: ${rows.join(";")}`,
        );
        const colorFrames = rows
            .filter((row) => row.startsWith("D|") && row.split("|")[3] === "color-effect")
            .map((row) => Number(row.split("|")[1]));
        assert.deepEqual(colorFrames, [colorFrame], `${name}: ${rows.join(";")}`);
    }
});

test("Lottie VM keeps a within-tolerance hold implicit and writes a row beyond it", async () => {
    const frames = pivotFrames(11);
    /**
     * Shifts a stage matrix along x.
     * @param matrix Source matrix.
     * @param dx Horizontal offset.
     * @returns Shifted matrix.
     */
    const shifted = (matrix: StageMatrix, dx: number) => ({
        ...matrix,
        tx: matrix.tx + dx,
    });
    const spans = [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }];
    const within = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        stageMatrices: {
            0: shifted(frames[3], 0.3),
            1: shifted(frames[3], 0.3),
            2: shifted(frames[3], 0.3),
            9: shifted(frames[8], 0.2),
            10: shifted(frames[8], 0.2),
        },
    });
    assert.equal(within.error, undefined);
    const withinRows = String(within.result).split("\n");
    assert.deepEqual(
        withinRows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|3|8"],
        withinRows.join(";"),
    );
    assert.ok(!withinRows.some((row) => row.startsWith("D|")), withinRows.join(";"));
    // A uniform hold 1 px away is off-pose, so both ends get their own explicit hold keys.
    const beyond = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: spans,
        stageMatrices: {
            0: shifted(frames[3], 1),
            1: shifted(frames[3], 1),
            2: shifted(frames[3], 1),
            9: shifted(frames[8], 1),
            10: shifted(frames[8], 1),
        },
    });
    assert.equal(beyond.error, undefined);
    const beyondRows = String(beyond.result).split("\n");
    assert.deepEqual(
        beyondRows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|3|8", "G|0|0", "G|9|9"],
        beyondRows.join(";"),
    );
    assert.ok(!beyondRows.some((row) => row.startsWith("D|")), beyondRows.join(";"));
});

test("Lottie VM bakes a hold that moves, changes item or cannot decompose", async () => {
    const frames = pivotFrames(11);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: {
            0: frames[3],
            1: frames[3],
            2: { ...frames[3], tx: frames[3].tx + 2 },
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.includes("classic;group=hold:lead@3")),
        rows.join(";"),
    );
    // A color effect inside the run keeps the old fallback.
    const colored = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3] },
        stageColorModes: { 1: "brightness" },
    });
    const coloredRows = String(colored.result).split("\n");
    assert.ok(!coloredRows.some((row) => row.startsWith("G|")), coloredRows.join(";"));
    assert.ok(
        coloredRows.some((row) => row.includes("classic;group=hold:lead@2")),
        coloredRows.join(";"),
    );
    // A sheared matrix has no group decomposition.
    const skewed = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9) }],
        stageMatrices: {
            0: frames[3],
            1: { ...frames[3], b: frames[3].b + 0.2 },
            2: frames[3],
        },
    });
    const skewedRows = String(skewed.result).split("\n");
    assert.ok(!skewedRows.some((row) => row.startsWith("G|")), skewedRows.join(";"));
    assert.ok(
        skewedRows.some((row) => row.includes("classic;group=hold:lead@2")),
        skewedRows.join(";"),
    );
    // An item change inside the hold keeps the fallback even when the pose itself is constant.
    const swapped = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 11,
        tweenSpans: [{ start: 3, end: 8, ease: 0, matrices: frames.slice(3, 9), libraryItem: "Other" }],
        stageMatrices: { 0: frames[3], 1: frames[3], 2: frames[3] },
    });
    const swappedRows = String(swapped.result).split("\n");
    assert.ok(!swappedRows.some((row) => row.startsWith("G|")), swappedRows.join(";"));
    assert.ok(
        swappedRows.some((row) => row.includes("classic;group=hold:lead@1")),
        swappedRows.join(";"),
    );
});

test("Lottie VM bakes a rotation span mixed with another tween kind", async () => {
    const frames = pivotFrames(11);
    const translate = [0, 50, 100, 150, 200, 250].map((tx) => rotation(0, tx, 0));
    const mixed = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
            { start: 5, end: 10, ease: 0, matrices: translate },
        ],
    });
    const mixedRows = String(mixed.result).split("\n");
    assert.ok(!mixedRows.some((row) => row.startsWith("G|")), mixedRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(mixed.result, "Move"),
        [
            ...Array.from({ length: 4 }, (_, frame) => ({ frame, reason: "classic;group=span-count:1/2" })),
            ...Array.from({ length: 5 }, (_, index) => ({ frame: index + 5, reason: "classic" })),
        ],
        mixedRows.join(";"),
    );
    const mode = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
            { start: 5, end: 10, ease: 0, matrices: frames.slice(5), motionTweenRotate: "none" },
        ],
    });
    const modeRows = String(mode.result).split("\n");
    assert.ok(!modeRows.some((row) => row.startsWith("G|")), modeRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(mode.result, "Move"),
        [
            ...Array.from({ length: 4 }, (_, frame) => ({ frame, reason: "classic;group=span-count:1/2" })),
            ...Array.from({ length: 5 }, (_, index) => ({ frame: index + 5, reason: "rotation-mode" })),
        ],
        modeRows.join(";"),
    );
});

test("Lottie VM bakes a group whose spans use different symbols", async () => {
    const frames = pivotFrames(11);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }, { name: "Other", onStage: false }],
        parentFrameCount: 11,
        tweenSpans: [
            { start: 0, end: 5, ease: 0, matrices: frames.slice(0, 6) },
            { start: 5, end: 10, ease: 0, matrices: frames.slice(5), libraryItem: "Other" },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("G|")), rows.join(";"));
    // The shared keyframe belongs to the second span, so the first span ends on another item and
    // bakes with group=item; the second span is then the only candidate and bakes with span-count.
    assert.deepEqual(
        bakedDiagnostics(run.result, "Move"),
        [
            ...Array.from({ length: 5 }, (_, frame) => ({ frame, reason: "classic;group=item" })),
            ...Array.from({ length: 5 }, (_, index) => ({
                frame: index + 5,
                reason: "classic;group=span-count:1/2",
            })),
        ],
        rows.join(";"),
    );
});

test("Lottie VM groups a span that ends after the exported range", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
        startFrame: 1,
        endFrame: 7,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|0|0")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("D|")), rows.join(";"));
});

test("Lottie VM groups a span that starts before the exported range", async () => {
    const frames = pivotFrames(11, 15);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        tweenSpan: { start: 0, end: 10, ease: 0, matrices: frames },
        startFrame: 5,
        endFrame: 11,
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("G|0|10|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("I|0|Move|")),
        rows.join(";"),
    );
    assert.deepEqual(bakedDiagnostics(run.result, "Move"), [], rows.join(";"));
});

test("Lottie export converts the entire Classic span even for a range clipped to an interior frame", async () => {
    const { result, error, convertCalls } = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: { start: 1, end: 4, matrices: [10, 20, 30, 40].map((tx) => rotation(0, tx, 0)) },
        startFrame: 3,
        endFrame: 3,
    });
    assert.equal(error, undefined);
    assert.deepEqual(convertCalls, [[0, 1, 4]]);
    assert.deepEqual(firstXs(result), [30]);
    assert.deepEqual(
        String(result)
            .split("\n")
            .filter((row) => row.startsWith("D|")),
        ["D|2|Move|tween-baked|classic"],
    );
});

test("Lottie export keeps the tween diagnostic when a Classic span cannot be baked", async () => {
    const matrices = [rotation(0, 10, 5), rotation(30, 20, 5), rotation(60, 30, 5), rotation(90, 40, 5)];
    const fixture = { symbols: [{ name: "Move" }], parentFrameCount: 4 };
    for (const [convertFails, reason] of [
        ["throw", "convert-failed"],
        ["noop", "not-keyframed"],
    ] as const) {
        const refused = await runGroupExport({
            ...fixture,
            tweenSpan: { start: 0, end: 3, matrices },
            convertFails,
        });
        assert.equal(refused.error, undefined);
        const refusedRows = String(refused.result).split("\n");
        for (const frame of [0, 1, 2]) {
            assert.ok(refusedRows.includes(`D|${frame}|Move|tween|${reason}`));
            assert.equal(verticesAt(refused.result, frame), undefined);
        }
        assert.ok(!refusedRows.some((row) => row.includes("tween-baked")));
    }

    // Classic alpha is deferred (docs/instance-alpha/deferred.md): the span stays unconverted and
    // omitted with a plain `tween` diagnostic, unchanged by the instance-alpha support.
    const tinted = await runGroupExport({
        ...fixture,
        tweenSpan: { start: 0, end: 3, matrices, startColorMode: "alpha" },
    });
    assert.equal(tinted.error, undefined);
    assert.deepEqual(tinted.convertCalls, []);
    for (const frame of [0, 1, 2]) {
        assert.ok(String(tinted.result).split("\n").includes(`D|${frame}|Move|tween|`));
        assert.equal(verticesAt(tinted.result, frame), undefined);
    }
});

test("Lottie export leaves tween spans unbaked when the FLA has AS3 source dependencies", async () => {
    for (const linkage of [{ docClass: "Main" }, { as3SourcePath: "./src" }]) {
        const run = await runGroupExport({ ...linkage, tweenFrames: [0], isModified: true });
        assert.equal(run.error, undefined);
        assert.equal(run.modifiedCallCount(), 0);
        assert.deepEqual(run.copyEvents, []);
        assert.ok(String(run.result).split("\n").includes("D|0|Shapes|tween|"));
        assert.ok(verticesAt(run.result, 1), "ordinary frames still export");
    }
});

test("Lottie export keeps Animate's non-linear Classic positions and converted Graphic frame choices", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", contents: [["shape"], ["shape"], ["shape"]] }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 3, matrices: [0, 1, 12, 90].map((tx) => rotation(0, tx, 0)) },
        bakedFirstFrames: [0, 1, 2],
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(firstXs(run.result), [10, 21, 42, 100]);
});

test("Lottie VM emits compact easing metadata only when converted values fit", async () => {
    for (const [mid, customEase, expected] of [
        [25, false, "E|0|2|0|-100"],
        [25, true, "D|1|Move|tween-baked|unsupported-ease"],
        [30, false, "D|1|Move|tween-baked|ease-out-of-tolerance"],
    ] as const) {
        const { result, error } = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 3,
            tweenSpan: {
                start: 0,
                end: 2,
                ease: -100,
                customEase,
                matrices: [0, mid, 100].map((x) => rotation(0, x, 0)),
            },
        });
        assert.equal(error, undefined);
        assert.ok(String(result).split("\n").includes(expected));
        assert.equal(String(result).includes("\nE|"), expected.startsWith("E|"));
    }
});

test("Lottie VM bakes rotating spans with unsupported rotation mode or turn counts", async () => {
    const rotating = [30, 40, 50].map((angle) => rotation(angle, 0, 0));
    for (const [mode, times] of [
        ["none", undefined],
        ["clockwise", 1.5],
    ] as const) {
        const run = await runTweenSpan(
            { start: 0, end: 2, ease: 0, motionTweenRotate: mode, motionTweenRotateTimes: times, matrices: rotating },
            3,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(rows.includes("D|1|Move|tween-baked|rotation-mode"), `${mode}/${String(times)}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.startsWith("E|") || row.startsWith("G|")));
    }
    // The same metadata on a span that does not rotate keeps the compact translate/scale path.
    for (const [mode, times] of [
        ["none", undefined],
        ["auto", 2],
        ["clockwise", 1.5],
        ["clockwise", 0],
        ["counter-clockwise", 0],
    ] as const) {
        const run = await runTweenSpan(
            {
                start: 0,
                end: 2,
                ease: 0,
                motionTweenRotate: mode,
                motionTweenRotateTimes: times,
                matrices: [0, 50, 100].map((x) => rotation(0, x, 0)),
            },
            3,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(rows.includes("E|0|2|0|0"), `${mode}/${String(times)}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.includes("rotation-mode")), `${mode}/${String(times)}: ${rows.join(";")}`);
    }
});

test("Lottie VM keeps a zero-turn span compact when equal endpoints differ only by atan2 noise", async () => {
    // Identical authored matrices still read back ~1e-12 degrees apart; the positive modulo would
    // otherwise turn that noise into a whole ±360-degree turn and bake group-out-of-tolerance.
    const matrices = [0, 50, 100].map((x) => rotation(x === 100 ? -1e-12 : 0, x, 0));
    for (const mode of ["clockwise", "counter-clockwise"] as const) {
        const run = await runTweenSpan(
            { start: 0, end: 2, ease: 0, motionTweenRotate: mode, motionTweenRotateTimes: 0, matrices },
            3,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("G|")), `${mode}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.includes("group-out-of-tolerance")), `${mode}: ${rows.join(";")}`);
        // The noisy endpoint matrix takes this fixture's instance off the plain-rectangle slot path,
        // so the E row cannot be emitted here; the compact path still bakes the span as classic.
        assert.ok(rows.includes("D|1|Move|tween-baked|classic"), `${mode}: ${rows.join(";")}`);
    }
});

test("Lottie VM bakes an auto span with equal nonzero endpoints as a constant pose", async () => {
    // Probe (docs/animate-quirks.md): auto with 30 -> 30 (and 350/-10, the same pose) totals 0 at
    // times 0 and 2. The compact E row accepts only axis-aligned spans, so the constant rotated pose
    // bakes as classic; it must never report rotation-mode or take a zero-total group.
    const frames = Array.from({ length: 11 }, () => rotation(30, 10, 5));
    const outputs: string[][] = [];
    for (const times of [0, 2]) {
        const run = await runTweenSpan(
            { start: 0, end: 10, ease: 0, motionTweenRotate: "auto", motionTweenRotateTimes: times, matrices: frames },
            11,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        assert.ok(rows.includes("D|0|Move|tween-baked|classic"), `auto/${String(times)}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.includes("rotation-mode")), `auto/${String(times)}: ${rows.join(";")}`);
        assert.ok(
            !rows.some((row) => row.startsWith("G|") || row.startsWith("E|")),
            `auto/${String(times)}: ${rows.join(";")}`,
        );
        const shapePayloads = rows
            .filter((row) => row.startsWith("S|"))
            .map((row) => row.split("|").slice(2).join("|"));
        assert.equal(new Set(shapePayloads).size, 1, `auto/${String(times)} holds one constant pose`);
        outputs.push(rows);
    }
    assert.deepEqual(outputs[1], outputs[0], "times 2 matches times 0 row for row");
});

test("Lottie VM groups auto rotation that crosses the 180-degree wrap boundary", async () => {
    // The endpoint matrices read 170 and -170 degrees; the probe interpolation passes through +190.
    const matrices = Array.from({ length: 11 }, (_, index) => rotation(170 + 2 * index, 10 + index, 5));
    const run = await runTweenSpan({ start: 0, end: 10, ease: 0, matrices }, 11);
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    const group = groupRotations(rows);
    assert.ok(group, rows.join(";"));
    assert.ok(Math.abs(group.start - 170) < 0.001, rows.join(";"));
    assert.ok(Math.abs(group.end - 190) < 0.001, `unwrapped end rotation: ${rows.join(";")}`);
    assert.ok(!rows.some((row) => row.includes("tween-baked")));
});

test("Lottie VM groups clockwise and counter-clockwise turns with unwrapped endpoint rotation", async () => {
    for (const [mode, times, step, expected] of [
        ["clockwise", 1, 36, 360],
        ["counter-clockwise", 1, -36, -360],
        ["clockwise", 2, 75, 750],
        ["counter-clockwise", 2, -105, -1050],
        // Probe (docs/animate-quirks.md): Animate stores the count as uint16 and animates the signed
        // value, so 65535 is -1 turn and 65534 is -2.
        ["clockwise", 65535, -33, -330],
        ["clockwise", 65534, -69, -690],
        ["counter-clockwise", 65535, 3, 30],
        ["counter-clockwise", 65534, 39, 390],
        ["clockwise", 65535, -36, -360],
        ["counter-clockwise", 65535, 36, 360],
    ] as const) {
        const matrices = Array.from({ length: 11 }, (_, index) =>
            // The terminal keyframe of a same-endpoint span is an exact identity like Animate's authored 0.
            rotation(index === 10 && Math.abs(step) === 36 ? 0 : step * index, 10 + index, 5),
        );
        const run = await runTweenSpan(
            { start: 0, end: 10, ease: 0, motionTweenRotate: mode, motionTweenRotateTimes: times, matrices },
            11,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        const group = groupRotations(rows);
        assert.ok(group, `${mode}/${String(times)}: ${rows.join(";")}`);
        assert.ok(Math.abs(group.end - expected) < 0.01, `${mode}/${String(times)}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.includes("tween-baked")), "accepted turns are not reported as baked");
    }
    // Converted matrices that contradict the metadata stay baked: the per-frame check is the authority.
    const contradict = await runTweenSpan(
        {
            start: 0,
            end: 10,
            ease: 0,
            motionTweenRotate: "clockwise",
            motionTweenRotateTimes: 1,
            matrices: Array.from({ length: 11 }, (_, index) => rotation(index === 10 ? 0 : -36 * index, 10 + index, 5)),
        },
        11,
    );
    assert.equal(contradict.error, undefined);
    assert.match(String(contradict.result), /tween-baked\|group-out-of-tolerance/);
    assert.ok(!String(contradict.result).includes("\nG|"));
});

test("Lottie VM groups auto rotation with any turn count as the auto/0 shortest delta", async () => {
    // Probe (docs/animate-quirks.md): Animate ignores motionTweenRotateTimes for auto, so 0->30 at
    // times 1 and 2 both interpolate +30 and every exported row matches auto/0.
    const frames = pivotFrames(11, 3);
    const outputs: string[][] = [];
    for (const times of [0, 1, 2]) {
        const run = await runTweenSpan(
            { start: 0, end: 10, ease: 0, motionTweenRotate: "auto", motionTweenRotateTimes: times, matrices: frames },
            11,
        );
        assert.equal(run.error, undefined);
        const rows = String(run.result).split("\n");
        const group = groupRotations(rows);
        assert.ok(group, `auto/${String(times)}: ${rows.join(";")}`);
        assert.ok(Math.abs(group.start) < 0.001, `auto/${String(times)}: ${rows.join(";")}`);
        assert.ok(Math.abs(group.end - 30) < 0.01, `auto/${String(times)}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.includes("tween-baked")), `auto/${String(times)}: ${rows.join(";")}`);
        outputs.push(rows);
    }
    assert.deepEqual(outputs[1], outputs[0], "times 1 matches auto/0 row for row");
    assert.deepEqual(outputs[2], outputs[0], "times 2 matches auto/0 row for row");
});

test("Lottie VM groups an auto turn span on the shortest path to a reverse endpoint", async () => {
    // Authored 0->350 reads back as -10; a turn formula that added +360 would fail the frame fit.
    const frames = pivotFrames(11, -1);
    const run = await runTweenSpan(
        { start: 0, end: 10, ease: 0, motionTweenRotate: "auto", motionTweenRotateTimes: 1, matrices: frames },
        11,
    );
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    const group = groupRotations(rows);
    assert.ok(group, rows.join(";"));
    assert.ok(Math.abs(group.end + 10) < 0.01, `shortest-path end rotation: ${rows.join(";")}`);
    assert.ok(!rows.some((row) => row.includes("tween-baked")), rows.join(";"));
});

test("Lottie VM groups a layer mixing an eligible span and an auto/N span", async () => {
    const frames = pivotFrames(9, 3);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 9,
        tweenSpans: [
            { start: 0, end: 4, ease: 0, matrices: frames.slice(0, 5) },
            {
                start: 4,
                end: 8,
                ease: 0,
                matrices: frames.slice(4),
                motionTweenRotate: "auto",
                motionTweenRotateTimes: 2,
            },
        ],
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.deepEqual(
        rows.filter((row) => row.startsWith("G|")).map((row) => row.split("|").slice(0, 3).join("|")),
        ["G|0|4", "G|4|8"],
        rows.join(";"),
    );
    assert.deepEqual(
        rows
            .filter((row) => row.startsWith("G|"))
            .map((row) => {
                const fields = row.split("|").map(Number);
                return [Math.round(fields[9]), Math.round(fields[14])];
            }),
        [
            [0, 12],
            [12, 24],
        ],
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.includes("tween-baked") || row.includes("group=span-count")), rows.join(";"));
});

test("Lottie VM bakes unsupported rotating group spans with specific reasons", async () => {
    const cases: {
        reason: string;
        span: {
            customEase?: boolean;
            matrices: { a: number; b: number; c: number; d: number; tx: number; ty: number }[];
        };
    }[] = [
        {
            reason: "unsupported-ease",
            span: { customEase: true, matrices: [0, 30, 60, 90].map((angle) => rotation(angle, 0, 0)) },
        },
        {
            reason: "skew",
            span: {
                matrices: [
                    rotation(0, 0, 0),
                    { a: 0.8, b: 0.5, c: -0.3, d: 1, tx: 0, ty: 0 },
                    rotation(60, 0, 0),
                    rotation(90, 0, 0),
                ],
            },
        },
        {
            reason: "group-out-of-tolerance",
            span: { matrices: [0, 20, 60, 90].map((angle) => rotation(angle, 0, 0)) },
        },
    ];
    for (const { reason, span } of cases) {
        const { result, error } = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 4,
            tweenSpan: { start: 0, end: 3, ease: 0, ...span },
        });
        assert.equal(error, undefined);
        assert.ok(String(result).includes(`D|1|Move|tween-baked|${reason}`));
        assert.ok(!String(result).includes("\nG|"));
    }
    const detail = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 12,
        tweenSpan: {
            start: 0,
            end: 11,
            ease: 25,
            matrices: Array.from({ length: 12 }, (_, index) => rotation(index * 2, index === 6 ? 100 : index * 2, 0)),
        },
    });
    assert.equal(detail.error, undefined);
    const diagnostic = String(detail.result)
        .split("\n")
        .find((row) => row.includes("group-out-of-tolerance"));
    assert.ok(diagnostic);
    assert.match(diagnostic, /;ease=25;start=.*;end=.*;frames=/);
    const frames = diagnostic.match(/;frames=(.*)$/)?.[1].split(";") ?? [];
    assert.ok(frames.length < 12, "detail omits distant non-peak matrices");
    assert.ok(
        frames.some((frame) => frame.startsWith("6:")),
        "detail includes peak frame",
    );
});

test("Lottie VM compacts a late span only when it is complete and its output slot is stable", async () => {
    for (const [shift, clipped] of [
        [false, false],
        [true, false],
        [false, true],
    ] as const) {
        const { result, error } = await runGroupExport({
            symbols: shift
                ? [
                      // A second element joins layer 0 at frame 2, so the moving layer's slot moves.
                      { name: "LateA", stageLayer: 0 },
                      { name: "LateB", stageLayer: 0, stageStartFrame: 2 },
                      { name: "Move", stageLayer: 1 },
                  ]
                : [{ name: "Move" }],
            parentFrameCount: 4,
            startFrame: clipped ? 3 : 1,
            tweenSpan: {
                layer: shift ? 1 : 0,
                start: 1,
                end: 3,
                ease: 0,
                customEase: clipped,
                matrices: [0, 50, 100].map((x) => rotation(0, x, 0)),
            },
        });
        assert.equal(error, undefined);
        const rows = String(result).split("\n");
        assert.deepEqual(
            rows.filter((row) => row.startsWith("E|")),
            shift || clipped ? [] : ["E|1|3|0|0"],
        );
        // A span clipped by the range start no longer compacts; the custom-ease case reports its
        // ease fallback instead of the plain classic bake.
        assert.ok(rows.includes(clipped ? "D|2|Move|tween-baked|unsupported-ease" : "D|2|Move|tween-baked|classic"));
    }
    const inconsistent = Array.from({ length: 6 }, (_, frame) => {
        const t = frame / 5;
        const eased = t + 0.25 * t * (1 - t);
        const matrix = rotation(eased * 60, [0, 5, -5, 5, -5, 0][frame], 0);
        const scale = 1 + eased * 0.5;
        return { ...matrix, a: matrix.a * scale, b: matrix.b * scale, c: matrix.c * scale, d: matrix.d * scale };
    });
    const inconsistentResult = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        tweenSpan: { start: 0, end: 5, ease: 25, matrices: inconsistent },
    });
    assert.equal(inconsistentResult.error, undefined);
    assert.match(String(inconsistentResult.result), /tween-baked\|group-out-of-tolerance/);
    assert.ok(!String(inconsistentResult.result).includes("\nG|"));
});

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

test("Lottie VM bakes an ineligible MovieClip tween target", async () => {
    // Over 240 frames the clip is not a planned definition, so the span keeps its diagnosed bake.
    const long = await runGroupExport({
        symbols: [
            { name: "Clip", itemType: "movie clip", contents: Array.from({ length: 241 }, () => ["shape" as const]) },
        ],
        parentFrameCount: 4,
        tweenSpan: { start: 1, end: 3, ease: 0, matrices: [0, 50, 100].map((x) => rotation(0, x, 0)) },
    });
    assert.equal(long.error, undefined);
    const longRows = String(long.result).split("\n");
    assert.ok(!longRows.some((row) => row.startsWith("I|") || row.startsWith("G|")), longRows.join(";"));
    assert.deepEqual(
        bakedDiagnostics(long.result, "Clip").map(({ frame, reason }) => [frame, reason]),
        [
            [1, "classic"],
            [2, "classic"],
        ],
        longRows.join(";"),
    );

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

/**
 * Builds a Motion XML that fades instance alpha linearly over a span (24 fps, TimeScale 24000).
 * @param startPercent Alpha at the span start.
 * @param endPercent Alpha at the terminal keyframe.
 * @param spanLength Frames between the span's keyframes.
 * @returns Motion object XML with position/rotation/scale at their defaults.
 */
const motionFadeXml = (startPercent: number, endPercent: number, spanLength: number) => {
    const timeScale = 24000;
    const duration = spanLength * (timeScale / 24);
    /**
     * Reads the linear alpha at one curve fraction.
     * @param fraction Curve fraction from 0 to 1.
     * @returns Alpha percent at that fraction.
     */
    const at = (fraction: number) => startPercent + (endPercent - startPercent) * fraction;
    return `<AnimationCore TimeScale="${timeScale}" Version="1" duration="${duration}"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Motion_Y"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Rotation_Z"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Transformation"><Property id="Scale_X"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property><Property id="Scale_Y"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Colors"><Property id="Alpha_Amount"><Keyframe anchor="0,${startPercent}" next="${duration * 0.25},${at(0.25)}" previous="0,${startPercent}" roving="0" timevalue="0"/><Keyframe anchor="0,${endPercent}" next="0,${endPercent}" previous="${-duration * 0.25},${at(0.75)}" roving="0" timevalue="${duration}"/></Property></PropertyContainer></AnimationCore>`;
};

/**
 * Builds a Motion XML with explicit Alpha_Amount keys (times in milliseconds at 24 fps).
 * @param keys Alpha keys with time/value and outgoing/incoming handles.
 * @returns Motion object XML with position/rotation/scale at their defaults.
 */
const motionAlphaKeysXml = (
    keys: {
        time: number;
        value: number;
        nextTime: number;
        nextValue: number;
        previousTime: number;
        previousValue: number;
    }[],
) =>
    `<AnimationCore TimeScale="24000" Version="1" duration="${keys[keys.length - 1].time}"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Motion_Y"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Rotation_Z"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Transformation"><Property id="Scale_X"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property><Property id="Scale_Y"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Colors"><Property id="Alpha_Amount">${keys
        .map(
            (key) =>
                `<Keyframe anchor="0,${key.value}" next="${key.nextTime},${key.nextValue}" previous="${key.previousTime},${key.previousValue}" roving="0" timevalue="${key.time}"/>`,
        )
        .join("")}</Property></PropertyContainer></AnimationCore>`;

/**
 * Reads the animation a run's rows decode to.
 * @param payload Raw JSFL result.
 * @returns Decoded Lottie animation.
 */
const animationOf = (payload: unknown) => convert(String(payload)).animation;

/**
 * Builds a rotation matrix with a uniform scale, like Animate's live Motion pose reads.
 * @param degrees Rotation angle.
 * @param scale Uniform scale factor.
 * @param tx Horizontal translation.
 * @param ty Vertical translation.
 * @returns Animate-style matrix.
 */
const scaledRotation = (degrees: number, scale: number, tx: number, ty: number) => {
    const matrix = rotation(degrees, tx, ty);
    return { ...matrix, a: matrix.a * scale, b: matrix.b * scale, c: matrix.c * scale, d: matrix.d * scale };
};

test("Lottie export samples a supported Motion span through the baked path", async () => {
    const matrices = [rotation(0, 10, 0), scaledRotation(45, 1.5, 50, 10), rotation(60, 100, 20)];
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices },
    });
    assert.equal(run.error, undefined);
    assert.deepEqual(run.convertCalls, [], "Motion samples need no conversion");
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
    // The probe leaves the document frame, layer and selection untouched.
    assert.deepEqual(run.timeline.selectedFrames, [0, 0, 1]);
    assert.equal(run.timeline.currentLayer, 0);
    assert.equal(run.timeline.currentFrame, 7);
    // Frame 0 is the placed pose (tx 10); frame 1 applies scale 1.5 and rotation 45 about the origin.
    assert.deepEqual(verticesAt(run.result, 0)?.[0], [20, 20]);
    const [x, y] = verticesAt(run.result, 1)?.[0] ?? [];
    assert.ok(Math.abs(Number(x) - 39.3934) < 0.01, `sampled x: ${x}`);
    assert.ok(Math.abs(Number(y) - 41.8198) < 0.01, `sampled y: ${y}`);
    // The terminal keyframe is part of the Motion span and is sampled too.
    const end = verticesAt(run.result, 2)?.[0] ?? [];
    assert.ok(Math.abs(Number(end[0]) - 87.6795) < 0.01, `end x: ${end[0]}`);
});

test("Lottie export writes a Motion alpha fade as curve keys", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 0, 2),
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
    // The DOM alpha stays 100 on a Motion frame, so the fade comes from the XML curve.
    assert.ok(
        rows.some((row) => row.startsWith("C|0|2|0|")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("O|")), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer, "the faded target exports as a shape layer");
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [0], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [0] },
        ],
    });
});

test("Lottie export multiplies alpha through a flattened symbol chain", async () => {
    const sheared = { a: 1, b: 0, c: 0.05, d: 1, tx: 0, ty: 0 };
    const run = await runGroupExport({
        symbols: [
            {
                name: "Outer",
                matrix: sheared,
                colorMode: "alpha",
                colorAlphaPercent: 50,
                contents: [["nested:Inner"], ["nested:Inner"]],
                childColorMode: "alpha",
                childColorAlphaPercent: 50,
            },
            { name: "Inner", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 2,
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("I|")), rows.join(";"));
    assert.ok(rows.includes("O|0|0|25"), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, { a: 0, k: 25 });
});

test("Lottie export restores full opacity when a slot leaves an alpha instance", async () => {
    // The sheared target flattens, so its alpha rides on the shape layer; the later raw shape in
    // the same slot has no O row and must be fully opaque again.
    const sheared = { a: 1, b: 0, c: 0.05, d: 1, tx: 0, ty: 0 };
    const run = await runGroupExport({
        symbols: [
            {
                name: "Fade",
                matrix: sheared,
                colorMode: "alpha",
                colorAlphaPercent: 50,
                shapeFrames: [6, 7, 8, 9, 10],
            },
        ],
        parentFrameCount: 11,
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [50], h: 1 },
            { t: 6, s: [100], h: 1 },
        ],
    });
});

test("Lottie export ends a Motion alpha fade at full opacity", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 70,
            motionXML: motionFadeXml(70, 100, 2),
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // The curve ends at full opacity; no per-frame O rows are needed inside its span.
    assert.ok(
        rows.some((row) => row.startsWith("C|0|2|0|")),
        rows.join(";"),
    );
    assert.ok(!rows.some((row) => row.startsWith("O|")), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [70], e: [100], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [100] },
        ],
    });
});

test("Lottie export writes a multi-segment Motion alpha curve with overshoot handles", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionAlphaKeysXml([
                { time: 0, value: 100, nextTime: 1000, nextValue: 70, previousTime: 0, previousValue: 100 },
                { time: 2000, value: 60, nextTime: 1000, nextValue: 20, previousTime: -500, previousValue: 70 },
                { time: 4000, value: 40, nextTime: 0, nextValue: 40, previousTime: -1000, previousValue: 30 },
            ]),
            matrices: Array.from({ length: 5 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("C|0|4|0|") && row.split(";").length === 3),
        rows.join(";"),
    );
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    // The second segment's handles overshoot the 60 -> 40 range and are emitted as is.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [60], o: { x: 0.5, y: 0.75 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [60], e: [40], o: { x: 0.5, y: 2 }, i: { x: 0.5, y: 1.5 } },
            { t: 4, s: [40] },
        ],
    });
});

test("Lottie export holds a zero-delta Motion alpha segment", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionAlphaKeysXml([
                { time: 0, value: 100, nextTime: 1000, nextValue: 100, previousTime: 0, previousValue: 100 },
                { time: 2000, value: 100, nextTime: 1000, nextValue: 75, previousTime: -500, previousValue: 100 },
                { time: 4000, value: 50, nextTime: 0, nextValue: 50, previousTime: -1000, previousValue: 25 },
            ]),
            matrices: Array.from({ length: 5 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], h: 1 },
            { t: 2, s: [100], e: [50], o: { x: 0.5, y: 0.5 }, i: { x: 0.5, y: 1.5 } },
            { t: 4, s: [50] },
        ],
    });
});

test("Lottie export falls back to per-frame alpha when the curve handles do not fit", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionAlphaKeysXml([
                { time: 0, value: 100, nextTime: 3000, nextValue: 50, previousTime: 0, previousValue: 100 },
                { time: 2000, value: 50, nextTime: 0, nextValue: 50, previousTime: -500, previousValue: 50 },
            ]),
            matrices: Array.from({ length: 3 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // An outgoing time handle longer than its segment cannot be normalized: keep the hold-key bake.
    assert.ok(!rows.some((row) => row.startsWith("C|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("O|1|0|")),
        rows.join(";"),
    );
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
});

test("Lottie export resets to full opacity after a Motion alpha curve", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", shapeFrames: [3, 4] }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 50, 2),
            matrices: Array.from({ length: 3 }, (_, frame) => rotation(0, 10 + frame * 20, 0)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    // The curve ends at 50; the plain shape frames in the same slot reset to 100.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [50], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [50], h: 1 },
            { t: 3, s: [100], h: 1 },
        ],
    });
});

test("Lottie export reads a Motion alpha curve in a range that starts after frame 0", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        startFrame: 3,
        endFrame: 5,
        tweenSpan: {
            start: 2,
            end: 4,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 70, 2),
            matrices: [rotation(0, 10, 0), rotation(0, 30, 0), rotation(0, 50, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // The C row carries absolute timeline frames; convert rewrites them to scope-local frames.
    assert.ok(
        rows.some((row) => row.startsWith("C|2|4|0|")),
        rows.join(";"),
    );
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [70], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [70] },
        ],
    });
});

test("Lottie export writes several Motion alpha curves in one slot", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        tweenSpans: [
            {
                start: 0,
                end: 1,
                motionObject: true,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                motionXML: motionFadeXml(100, 80, 1),
                matrices: [rotation(0, 10, 0), rotation(0, 30, 0)],
            },
            {
                start: 3,
                end: 4,
                motionObject: true,
                startColorMode: "alpha",
                startColorAlphaPercent: 100,
                motionXML: motionFadeXml(100, 60, 1),
                matrices: [rotation(0, 70, 0), rotation(0, 90, 0)],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("C|0|1|0|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("C|3|4|0|")),
        rows.join(";"),
    );
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    // The second span is a separate curve, not a silent 100 after the first one.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [80], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 1, s: [80], h: 1 },
            { t: 2, s: [100], h: 1 },
            { t: 3, s: [100], e: [60], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 4, s: [60], h: 1 },
            { t: 5, s: [100], h: 1 },
        ],
    });
});

test("Lottie export holds the last curve value after a Motion alpha span", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", stageEndFrame: 2 }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 70, 2),
            matrices: [rotation(0, 10, 0), rotation(0, 30, 0), rotation(0, 50, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    // Frames after the span have no shape row, so they keep 70 instead of resetting to 100.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], e: [70], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [70] },
        ],
    });
});

/**
 * Builds a Motion XML whose position, rotation and scale channels carry two keys.
 * Position anchors are deltas from the span start; rotation is degrees and scale percent.
 * @param channels Channel start/end anchors.
 * @param channels.x Position X anchors (a delta from the span start).
 * @param channels.y Position Y anchors (a delta from the span start).
 * @param channels.rotation Rotation anchors in degrees.
 * @param channels.scale Scale anchors in percent.
 * @param curve Normalized cubic control points.
 * @param spanLength Frames between the span's keyframes.
 * @param xCurve Optional separate X control points, so a test can make X and Y differ.
 * @param transformPoint Transform point percentages of the symbol bounds.
 * @param alpha Optional constant Alpha_Amount anchor.
 * @returns Motion object XML.
 */
const motionTransformXml = (
    channels: { x: [number, number]; y: [number, number]; rotation: [number, number]; scale: [number, number] },
    curve: [number, number, number, number] = [0.25, 0.25, 0.75, 0.75],
    spanLength = 2,
    xCurve: [number, number, number, number] = curve,
    transformPoint: [number, number] = [0.5, 0.5],
    alpha?: number,
) => {
    const timeScale = 24000;
    const duration = spanLength * (timeScale / 24);
    /**
     * Writes one two-key channel with the same normalized handles.
     * @param id Property id.
     * @param start Start anchor.
     * @param end End anchor.
     * @param points Normalized cubic control points for this channel.
     * @returns Property XML.
     */
    const channel = (id: string, start: number, end: number, points = curve) => {
        const delta = end - start;
        return `<Property id="${id}"><Keyframe anchor="0,${start}" next="${duration * points[0]},${start + delta * points[1]}" previous="0,${start}" roving="0" timevalue="0"/><Keyframe anchor="0,${end}" next="0,${end}" previous="${-duration * (1 - points[2])},${start + delta * points[3]}" roving="0" timevalue="${duration}"/></Property>`;
    };
    const colors =
        alpha === undefined
            ? ""
            : `<PropertyContainer id="Colors"><Property id="Alpha_Amount"><Keyframe anchor="0,${alpha}" next="0,${alpha}" previous="0,${alpha}" roving="0" timevalue="0"/></Property></PropertyContainer>`;
    return `<AnimationCore TimeScale="${timeScale}" Version="1" duration="${duration}"><TimeMap strength="0" type="Quadratic"/><Settings orientToPath="0" xformPtXOffsetPct="${transformPoint[0]}" xformPtYOffsetPct="${transformPoint[1]}" xformPtZOffsetPixels="0"/><PropertyContainer id="Basic_Motion">${channel("Motion_X", ...channels.x, xCurve)}${channel("Motion_Y", ...channels.y)}${channel("Rotation_Z", ...channels.rotation)}</PropertyContainer><PropertyContainer id="Transformation">${channel("Scale_X", ...channels.scale)}${channel("Scale_Y", ...channels.scale)}</PropertyContainer>${colors}</AnimationCore>`;
};

/**
 * Builds the stage matrix of a Motion pose about a transform point.
 * @param progress Curve progress from 0 to 1.
 * @param localT Transform point in symbol-local coordinates (the Move symbol's (40,50) by default).
 * @param localT.x Transform point X.
 * @param localT.y Transform point Y.
 * @param startPose Span-start origin.
 * @param startPose.x Span-start origin X.
 * @param startPose.y Span-start origin Y.
 * @returns Animate-style matrix.
 */
const transformPose = (
    progress: number,
    localT: { x: number; y: number } = { x: 40, y: 50 },
    startPose: { x: number; y: number } = { x: 100, y: 60 },
) => {
    const radians = (60 * progress * Math.PI) / 180;
    const scale = 1 + 0.5 * progress;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const t = { x: startPose.x + localT.x + 200 * progress, y: startPose.y + localT.y + 50 * progress };
    return {
        a: cos * scale,
        b: sin * scale,
        c: -sin * scale,
        d: cos * scale,
        tx: t.x - (localT.x * cos - localT.y * sin) * scale,
        ty: t.y - (localT.x * sin + localT.y * cos) * scale,
    };
};

/**
 * Solves one normalized cubic's value at a time fraction.
 * @param curve Normalized control points.
 * @param target Time fraction.
 * @returns Value fraction.
 */
const curveProgress = (curve: [number, number, number, number], target: number) => {
    let low = 0;
    let high = 1;
    for (let step = 0; step < 60; step++) {
        const mid = (low + high) / 2;
        const inverse = 1 - mid;
        const x = 3 * inverse * inverse * mid * curve[0] + 3 * inverse * mid * mid * curve[2] + mid ** 3;
        if (x < target) {
            low = mid;
        } else {
            high = mid;
        }
    }
    const u = (low + high) / 2;
    const inverse = 1 - u;
    return 3 * inverse * inverse * u * curve[1] + 3 * inverse * u * u * curve[3] + u ** 3;
};

test("Lottie export writes a Motion transform span as instance p/r/s curves", async () => {
    const run = await runGroupExport({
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
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("T|0|0|40|50")),
        rows.join(";"),
    );
    for (const property of ["p", "r", "s"]) {
        assert.ok(
            rows.some((row) => row.startsWith(`M|0|2|0|${property}|`)),
            rows.join(";"),
        );
    }
    // A fully curved transform needs no tween-baked diagnostic.
    assert.ok(!rows.some((row) => row.includes("|tween-baked|motion")), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    assert.deepEqual(layer.ks.a, { a: 0, k: [40, 50, 0] });
    assert.deepEqual(layer.ks.p, {
        a: 1,
        k: [
            {
                t: 0,
                s: [140, 110, 0],
                e: [340, 160, 0],
                o: { x: 0.25, y: 0.25 },
                i: { x: 0.75, y: 0.75 },
            },
            { t: 2, s: [340, 160, 0] },
        ],
    });
    assert.deepEqual(layer.ks.r, {
        a: 1,
        k: [
            { t: 0, s: [0], e: [60], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [60] },
        ],
    });
    assert.deepEqual(layer.ks.s, {
        a: 1,
        k: [
            {
                t: 0,
                s: [100, 100, 100],
                e: [150, 150, 100],
                o: { x: 0.25, y: 0.25 },
                i: { x: 0.75, y: 0.75 },
            },
            { t: 2, s: [150, 150, 100] },
        ],
    });
});

test("Lottie export bakes one Motion transform property when its X and Y curves differ", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            // X and Y differ in both value and time handles, so position cannot share one easing.
            motionXML: motionTransformXml(
                { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                [0.25, 0.8, 0.75, 0.75],
                2,
                [0.4, 0.25, 0.75, 0.75],
            ),
            matrices: [transformPose(0), transformPose(curveProgress([0.25, 0.8, 0.75, 0.75], 0.5)), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const progress = curveProgress([0.25, 0.8, 0.75, 0.75], 0.5);
    const rows = String(run.result).split("\n");
    // A partly baked transform still reports its bake.
    assert.ok(rows.includes("D|1|Move|tween-baked|motion"), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    // Position keeps one hold key per frame; rotation and scale still curve.
    assert.deepEqual(layer.ks.p, {
        a: 1,
        k: [
            { t: 0, s: [140, 110, 0], h: 1 },
            { t: 1, s: [140 + 200 * progress, 110 + 50 * progress, 0], h: 1 },
            { t: 2, s: [340, 160, 0], h: 1 },
        ],
    });
    assert.equal(layer.ks.r.a, 1);
    assert.ok((layer.ks.r.k as Array<{ o?: unknown }>).some((key) => key.o));
});

test("Lottie export keeps a Motion span flattened when no transform curve is writable", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            // Single-key channels carry no handles, so every property stays baked.
            motionXML: `<AnimationCore TimeScale="24000" Version="1" duration="2000"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Motion_Y"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Rotation_Z"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Transformation"><Property id="Scale_X"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property><Property id="Scale_Y"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property></PropertyContainer></AnimationCore>`,
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("T|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|0|0|Move|")),
        rows.join(";"),
    );
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
});

test("Lottie export reads Motion transform curves in a range that starts after frame 0", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        startFrame: 3,
        endFrame: 5,
        tweenSpan: {
            start: 2,
            end: 4,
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
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("M|2|4|0|p|")),
        rows.join(";"),
    );
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    assert.deepEqual(
        (layer.ks.p.k as Array<{ t: number }>).map(({ t }) => t),
        [0, 2],
    );
    assert.deepEqual((layer.ks.p.k as Array<{ s: number[] }>)[0].s, [140, 110, 0]);
});

test("Lottie export stops a static instance run at a Motion transform span", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", symbolType: "movie clip", matrix: transformPose(0) }],
        parentFrameCount: 4,
        tweenSpan: {
            start: 1,
            end: 3,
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
    });
    assert.equal(run.error, undefined, String(run.error));
    const layers = animationOf(run.result).layers.filter(({ ty }) => ty === 0);
    // The held lead is its own static run; the span's row must not swallow it or overlap it.
    const staticLayer = layers.find(({ ip }) => ip === 0);
    assert.ok(staticLayer);
    assert.equal(staticLayer.op, 1);
    const motionLayer = layers.find(({ ip }) => ip === 1);
    assert.ok(motionLayer);
    assert.equal(motionLayer.op, 4);
});

test("Lottie export writes several Motion transform spans in one slot", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        tweenSpans: [
            {
                start: 0,
                end: 1,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0.25, 0.25, 0.75, 0.75],
                    1,
                ),
                matrices: [transformPose(0), transformPose(1)],
            },
            {
                start: 3,
                end: 4,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0.25, 0.25, 0.75, 0.75],
                    1,
                ),
                matrices: [transformPose(0), transformPose(1)],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(
        rows.some((row) => row.startsWith("M|0|1|0|p|")),
        rows.join(";"),
    );
    assert.ok(
        rows.some((row) => row.startsWith("M|3|4|0|p|")),
        rows.join(";"),
    );
    const layers = animationOf(run.result).layers.filter(({ ty }) => ty === 0);
    const curved = layers.filter((layer: { ks: { p: { a?: number } } }) => layer.ks.p.a === 1);
    assert.equal(curved.length, 2);
    // Two Motion runs and the static frames between them never overlap.
    assert.deepEqual(
        layers.map(({ ip, op }: { ip: number; op: number }) => [ip, op]).sort((a, b) => a[0] - b[0]),
        [
            [0, 2],
            [2, 3],
            [3, 5],
            [5, 6],
        ],
    );
});

test("Lottie export keeps a Motion transform span flattened when the range ends inside it", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        startFrame: 1,
        endFrame: 2,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("T|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|0|0|Move|")),
        rows.join(";"),
    );
    assert.ok(rows.includes("D|0|Move|tween-baked|motion"), rows.join(";"));
});

test("Lottie export keeps a Motion transform span flattened when the range starts inside it", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        startFrame: 2,
        endFrame: 5,
        tweenSpan: {
            start: 0,
            end: 4,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml(
                { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                [0.25, 0.25, 0.75, 0.75],
                4,
            ),
            matrices: [0, 0.25, 0.5, 0.75, 1].map((progress) => transformPose(progress)),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|1|0|Move|")),
        rows.join(";"),
    );
});

test("Lottie export flattens a Motion transform span with a mirrored frame", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 100], y: [0, 100], rotation: [0, 0], scale: [100, -100] }),
            matrices: [
                { a: 1, b: 0, c: 0, d: 1, tx: 100, ty: 100 },
                { a: -0.5, b: 0, c: 0, d: 1, tx: 150, ty: 150 },
                { a: -1, b: 0, c: 0, d: 1, tx: 200, ty: 200 },
            ],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|0|0|Move|")),
        rows.join(";"),
    );
});

test("Lottie export holds flat Motion rotation and scale keys", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 0], scale: [100, 100] }),
            matrices: [0, 0.5, 1].map((progress) => ({
                a: 1,
                b: 0,
                c: 0,
                d: 1,
                tx: 140 + 200 * progress,
                ty: 110 + 50 * progress,
            })),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    // A zero-delta segment holds instead of writing null easing handles.
    assert.deepEqual(layer.ks.r, {
        a: 1,
        k: [
            { t: 0, s: [0], h: 1 },
            { t: 2, s: [0] },
        ],
    });
    assert.deepEqual(layer.ks.s, {
        a: 1,
        k: [
            { t: 0, s: [100, 100, 100], h: 1 },
            { t: 2, s: [100, 100, 100] },
        ],
    });
});

test("Lottie export flattens a Motion transform span whose pivot estimate misses the poses", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
            matrices: [transformPose(0), { ...transformPose(0.5), tx: transformPose(0.5).tx + 2 }, transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("S|0|0|Move|")),
        rows.join(";"),
    );
    assert.ok(rows.includes("D|1|Move|tween-baked|motion"), rows.join(";"));
});

test("Lottie export flattens adjacent Motion transform spans instead of double-covering their join", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpans: [
            {
                start: 0,
                end: 2,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0.25, 0.25, 0.75, 0.75],
                    2,
                ),
                matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
            },
            {
                start: 2,
                end: 4,
                motionObject: true,
                startColorMode: "none",
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0.25, 0.25, 0.75, 0.75],
                    2,
                ),
                matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
            },
        ],
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("T|")), rows.join(";"));
    // Both spans stay sampled and baked; neither disappears from the export.
    for (const frame of [0, 3, 4]) {
        assert.ok(
            rows.some((row) => row.startsWith(`S|${frame}|0|Move|`)),
            rows.join(";"),
        );
    }
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
});

test("Lottie export writes the Motion transform point in the shifted asset space", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        shapePoints: [
            [-20, -10],
            [20, -10],
            [20, 10],
            [-20, 10],
        ],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
            matrices: [
                transformPose(0, { x: 0, y: 0 }),
                transformPose(0.5, { x: 0, y: 0 }),
                transformPose(1, { x: 0, y: 0 }),
            ],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    // The symbol bounds start at (-20,-10), so the viewport shifts content by (21,11).
    assert.deepEqual(layer.ks.a, { a: 0, k: [21, 11, 0] });
    assert.deepEqual((layer.ks.p.k as Array<{ s: number[] }>)[0].s, [100, 60, 0]);
});

test("Lottie export reads a non-default Motion transform point percentage", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml(
                { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                [0.25, 0.25, 0.75, 0.75],
                2,
                [0.25, 0.25, 0.75, 0.75],
                [0.25, 0.75],
            ),
            matrices: [
                transformPose(0, { x: 25, y: 65 }),
                transformPose(0.5, { x: 25, y: 65 }),
                transformPose(1, { x: 25, y: 65 }),
            ],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    assert.deepEqual(layer.ks.a, { a: 0, k: [25, 65, 0] });
    assert.deepEqual((layer.ks.p.k as Array<{ s: number[] }>)[0].s, [125, 125, 0]);
});

test("Lottie export carries a constant Motion alpha from the XML onto the instance row", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionTransformXml(
                { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                [0.25, 0.25, 0.75, 0.75],
                2,
                [0.25, 0.25, 0.75, 0.75],
                [0.5, 0.5],
                50,
            ),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, { a: 0, k: 50 });
});

test("Lottie export curves position when only one Motion axis moves", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 0], y: [0, 50], rotation: [0, 0], scale: [100, 100] }),
            matrices: [0, 0.5, 1].map((progress) => ({
                a: 1,
                b: 0,
                c: 0,
                d: 1,
                tx: 140,
                ty: 110 + 50 * progress,
            })),
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    // A flat X borrows the moving Y's easing.
    assert.deepEqual(layer.ks.p, {
        a: 1,
        k: [
            { t: 0, s: [180, 160, 0], e: [180, 210, 0], o: { x: 0.25, y: 0.25 }, i: { x: 0.75, y: 0.75 } },
            { t: 2, s: [180, 210, 0] },
        ],
    });
});

test("Lottie export reports a Motion bake when the curved span cannot become an instance row", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move", itemType: "button" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    // The sampling pass suppressed the diagnostic for the fully curved span; the flatten fallback
    // must report it again.
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
});

test("Lottie export treats Motion alpha handle overshoot as animated", async () => {
    const overshoot =
        '<PropertyContainer id="Colors"><Property id="Alpha_Amount"><Keyframe anchor="0,100" next="500,120" previous="0,100" roving="0" timevalue="0"/><Keyframe anchor="0,100" next="0,100" previous="-500,80" roving="0" timevalue="2000"/></Property></PropertyContainer>';
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            // Equal alpha anchors with handles outside the segment range: the channel still animates,
            // so the span must keep the flattened alpha curve rather than a static instance alpha.
            motionXML: motionTransformXml({
                x: [0, 200],
                y: [0, 50],
                rotation: [0, 60],
                scale: [100, 150],
            }).replace("</AnimationCore>", `${overshoot}</AnimationCore>`),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    assert.ok(
        rows.some((row) => row.startsWith("C|0|2|0|")),
        rows.join(";"),
    );
});

/**
 * Builds a Motion XML whose p/r/s channels carry three linear keys (a multi-segment span).
 * @param channels Channel values at the three keys.
 * @param channels.x Position X values.
 * @param channels.y Position Y values.
 * @param channels.rotation Rotation values in degrees.
 * @param channels.scale Scale values in percent.
 * @param spanLength Frames between the first and last keyframes.
 * @returns Motion object XML.
 */
const motionMultiSegmentXml = (
    channels: {
        x: [number, number, number];
        y: [number, number, number];
        rotation: [number, number, number];
        scale: [number, number, number];
    },
    spanLength = 2,
) => {
    const timeScale = 24000;
    const duration = spanLength * (timeScale / 24);
    const middle = duration / 2;
    const third = middle / 3;
    /**
     * Writes one three-key linear channel.
     * @param id Property id.
     * @param values Channel values at the three keys.
     * @returns Property XML.
     */
    const channel = (id: string, values: [number, number, number]) => {
        const [first, second, last] = values;
        return `<Property id="${id}"><Keyframe anchor="0,${first}" next="${third},${first + (second - first) / 3}" previous="0,${first}" roving="0" timevalue="0"/><Keyframe anchor="0,${second}" next="${third},${second + (last - second) / 3}" previous="${-third},${second - (second - first) / 3}" roving="0" timevalue="${middle}"/><Keyframe anchor="0,${last}" next="0,${last}" previous="${-third},${last - (last - second) / 3}" roving="0" timevalue="${duration}"/></Property>`;
    };
    return `<AnimationCore TimeScale="${timeScale}" Version="1" duration="${duration}"><TimeMap strength="0" type="Quadratic"/><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5" xformPtZOffsetPixels="0"/><PropertyContainer id="Basic_Motion">${channel("Motion_X", channels.x)}${channel("Motion_Y", channels.y)}${channel("Rotation_Z", channels.rotation)}</PropertyContainer><PropertyContainer id="Transformation">${channel("Scale_X", channels.scale)}${channel("Scale_Y", channels.scale)}</PropertyContainer></AnimationCore>`;
};

test("Lottie export writes a multi-segment Motion transform curve", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "none",
            motionXML: motionMultiSegmentXml({
                x: [0, 100, 200],
                y: [0, 25, 50],
                rotation: [0, 30, 60],
                scale: [100, 125, 150],
            }),
            matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.includes("|tween-baked|motion")), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 0);
    assert.ok(layer);
    for (const property of ["p", "r", "s"] as const) {
        assert.deepEqual(
            (layer.ks[property].k as Array<{ t: number }>).map(({ t }) => t),
            [0, 1, 2],
        );
    }
    const middleKey = layer.ks.p.k[1] as {
        t: number;
        s: number[];
        e: number[];
        o: { x: number; y: number };
        i: { x: number; y: number };
    };
    assert.equal(middleKey.t, 1);
    assert.deepEqual(middleKey.s, [240, 135, 0]);
    assert.deepEqual(middleKey.e, [340, 160, 0]);
    assert.ok(Math.abs(middleKey.o.x - 1 / 3) < 1e-9 && Math.abs(middleKey.o.y - 1 / 3) < 1e-9);
    assert.ok(Math.abs(middleKey.i.x - 2 / 3) < 1e-9 && Math.abs(middleKey.i.y - 2 / 3) < 1e-9);
});

test("Lottie export splits an instance run when its alpha changes", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 6,
        stageColorModes: { 0: "alpha", 4: "alpha", 5: "alpha" },
        stageAlphaPercents: { 0: 100, 4: 50, 5: 50 },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result)
        .split("\n")
        .filter((row) => row.startsWith("I|0|Move|"))
        .map((row) => row.split("|"));
    assert.equal(rows.length, 2, rows.map((row) => row.join("|")).join(";"));
    assert.deepEqual(
        rows.map((row) => [Number(row[6]), Number(row[7]), Number(row[14])]),
        [
            [0, 4, 100],
            [4, 6, 50],
        ],
    );
});

test("Lottie export keeps a Motion alpha span with another channel omitted", async () => {
    const brightness =
        '<Property id="Brightness_Amount"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/><Keyframe anchor="0,50" next="0,50" previous="0,50" roving="0" timevalue="2000"/></Property>';
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            motionXML: motionFadeXml(100, 0, 2).replace("</AnimationCore>", `${brightness}</AnimationCore>`),
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween|motion-not-supported`), rows.join(";"));
    }
    // The all-or-nothing rule omits the whole span, alpha included.
    assert.deepEqual(verticesAt(run.result, 2), undefined);
    assert.ok(!rows.some((row) => row.startsWith("O|")), rows.join(";"));
});

test("Lottie export writes a static instance alpha as layer opacity", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Fade", colorMode: "alpha", colorAlphaPercent: 50 }],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined, String(run.error));
    const row = String(run.result)
        .split("\n")
        .find((line) => line.startsWith("I|0|Fade|"));
    assert.ok(row, String(run.result));
    assert.equal(row.split("|")[14], "50", "the instance row carries its own alpha");
    const layer = animationOf(run.result).layers.find(({ refId }) => refId === "comp_Fade");
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, { a: 0, k: 50 });
});

test("Lottie export applies instance alpha to a flattened target", async () => {
    // A sheared matrix is not row-eligible, so the alpha rides on the flattened shape layer.
    const sheared = { a: 1, b: 0, c: 0.05, d: 1, tx: 0, ty: 0 };
    const run = await runGroupExport({
        symbols: [{ name: "Fade", matrix: sheared, colorMode: "alpha", colorAlphaPercent: 40 }],
        parentFrameCount: 2,
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("I|")), rows.join(";"));
    assert.ok(rows.includes("O|0|0|40"), rows.join(";"));
    const layer = animationOf(run.result).layers.find(({ ty }) => ty === 4);
    assert.ok(layer);
    assert.deepEqual(layer.ks.o, { a: 0, k: 40 });
});

test("Lottie export keeps nested instance alpha as the product of its layers", async () => {
    /**
     * Runs the nested fixture with one stage parent alpha.
     * @param outerAlpha Alpha percent on the stage placement.
     * @returns Harness run result.
     */
    const nested = async (outerAlpha: number) =>
        runGroupExport({
            symbols: [
                {
                    name: "Outer",
                    colorMode: "alpha",
                    colorAlphaPercent: outerAlpha,
                    contents: [["nested:Inner"], ["nested:Inner"]],
                    childColorMode: "alpha",
                    childColorAlphaPercent: 50,
                },
                { name: "Inner", onStage: false, contents: [["shape"]] },
            ],
            parentFrameCount: 2,
        });
    const run = await nested(50);
    assert.equal(run.error, undefined, String(run.error));
    const animation = animationOf(run.result);
    const outer = animation.layers.find(({ refId }) => refId === "comp_Outer");
    const inner = animation.assets
        .find(({ id }) => id === "comp_Outer")
        ?.layers?.find(({ refId }) => refId === "comp_Inner");
    assert.ok(outer && inner);
    assert.deepEqual(outer.ks.o, { a: 0, k: 50 });
    assert.deepEqual(inner.ks.o, { a: 0, k: 50 });
    // Lottie multiplies the precomp layer's opacity with the definition's own rows.
    assert.equal(((outer.ks.o as { k: number }).k * (inner.ks.o as { k: number }).k) / 100, 25);
    // A zero parent makes the effective child opacity zero.
    const zero = await nested(0);
    assert.equal(zero.error, undefined, String(zero.error));
    const zeroOuter = animationOf(zero.result).layers.find(({ refId }) => refId === "comp_Outer");
    assert.ok(zeroOuter);
    assert.deepEqual(zeroOuter.ks.o, { a: 0, k: 0 });
});

test("Lottie export samples a Motion span followed by a plain keyframe", async () => {
    const parked = rotation(0, 300, 0);
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 4,
        tweenSpan: { start: 0, end: 1, motionObject: true, matrices: [rotation(0, 10, 0), rotation(30, 50, 10)] },
        stageMatrices: { 2: parked, 3: parked },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    assert.ok(rows.includes("D|0|Move|tween-baked|motion"), rows.join(";"));
    assert.ok(rows.includes("D|1|Move|tween-baked|motion"), rows.join(";"));
    assert.deepEqual(verticesAt(run.result, 2)?.[0], [310, 20]);
    assert.deepEqual(verticesAt(run.result, 3)?.[0], [310, 20]);
});

test("Lottie export samples a Motion span that starts after frame 0", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 1,
            end: 3,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    for (const frame of [1, 2, 3]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.startsWith("D|0|")), rows.join(";"));
    assert.deepEqual(verticesAt(run.result, 0)?.[0], [10, 20]);
    // The probe restores the frame selection it changed to read the Motion XML.
    assert.deepEqual(run.timeline.selectedFrames, [0, 0, 1]);
    assert.equal(run.timeline.currentLayer, 0);
    assert.equal(run.timeline.currentFrame, 7);
});

test("Lottie export samples a Motion span when the exported range starts inside it", async () => {
    const matrices = Array.from({ length: 11 }, (_, index) => rotation(0, 10 + index * 20, 0));
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 11,
        startFrame: 4,
        endFrame: 11,
        tweenSpan: { start: 0, end: 10, motionObject: true, matrices },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    for (const frame of [3, 4, 5, 9, 10]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.startsWith("D|0|") || row.startsWith("D|1|") || row.startsWith("D|2|")));
    // The span is sampled from its own start; the range starts at frame 3 (tx 70) and ends at frame 10 (tx 210).
    assert.deepEqual(verticesAt(run.result, 3)?.[0], [80, 20]);
    assert.deepEqual(verticesAt(run.result, 10)?.[0], [220, 20]);
});

test("Lottie export keeps a roving Motion span omitted", async () => {
    const rovingXml =
        '<AnimationCore TimeScale="24000" Version="1" duration="10000"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="2500,50" previous="0,0" roving="1" timevalue="0"/><Keyframe anchor="0,200" next="0,200" previous="-2500,150" roving="1" timevalue="10000"/></Property></PropertyContainer></AnimationCore>';
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            motionXML: rovingXml,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween|motion-not-supported`), rows.join(";"));
    }
});

test("Lottie export reports a failed Motion XML read instead of unsupported channels", async () => {
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 5,
        tweenSpan: {
            start: 1,
            end: 3,
            motionObject: true,
            motionXMLFailure: true,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined);
    const rows = String(run.result).split("\n");
    for (const frame of [1, 2, 3]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween|motion-read-failed`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
    // The read failure still restores the frame, layer and selection.
    assert.deepEqual(run.timeline.selectedFrames, [0, 0, 1]);
    assert.equal(run.timeline.currentLayer, 0);
    assert.equal(run.timeline.currentFrame, 7);
});

test("Lottie export samples a Motion span inside a library symbol", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Inner",
                contents: [["nested:InnerBox"], ["nested:InnerBox"], ["nested:InnerBox"]],
                innerMotion: true,
                innerMatrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
            { name: "InnerBox", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined);
    assert.equal(run.editedItems.includes("Inner"), true);
    assert.ok(String(run.result).includes("tween-baked|motion"), String(run.result));
    assert.deepEqual(verticesAt(run.result, 0)?.[0], [20, 20]);
    assert.deepEqual(verticesAt(run.result, 1)?.[0], [120, 20]);
    assert.deepEqual(verticesAt(run.result, 2)?.[0], [220, 20]);
});

test("Lottie export bakes a mirrored Motion span instead of omitting it", async () => {
    // A -1 scale reads rotation NaN with the flip on skewY 180 (probe); the sampler must still build
    // the mirrored matrix. The 0.01 frame is the near-zero crossing, not a degenerate matrix.
    const flipped = { a: -1, b: 0, c: 0, d: 1, tx: 110, ty: 0 };
    const crossing = { a: 0.01, b: 0, c: 0, d: 1, tx: 60, ty: 0 };
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [rotation(0, 10, 0), crossing, flipped] },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
    // The mirrored frame keeps y and reflects x about the instance origin.
    assert.deepEqual(verticesAt(run.result, 2)?.[0], [100, 20]);
    const crossingVertex = verticesAt(run.result, 1)?.[0] ?? [];
    assert.ok(Math.abs(Number(crossingVertex[0]) - 60.1) < 0.001, `crossing x: ${crossingVertex[0]}`);
});

test("Lottie export bakes Y-flipped and rotated-mirror Motion spans", async () => {
    // A -1 Scale_Y reads skewX 180 / skewY 0; a -1 Scale_X combined with a 30 deg rotation reads
    // skewX ~30 / skewY ~-150 (probe). Both must rebuild the mirrored matrix from those angles.
    const flipY = { a: 1, b: 0, c: 0, d: -1, tx: 110, ty: 0 };
    const radians = Math.PI / 6;
    const rotatedMirror = {
        a: -Math.cos(radians),
        b: -Math.sin(radians),
        c: -Math.sin(radians),
        d: Math.cos(radians),
        tx: 110,
        ty: 0,
    };
    const run = await runGroupExport({
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices: [rotation(0, 10, 0), flipY, rotatedMirror] },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Move|tween-baked|motion`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.includes("motion-not-supported")), rows.join(";"));
    // The Y flip keeps x and mirrors y about the instance origin.
    assert.deepEqual(verticesAt(run.result, 1)?.[0], [120, -20]);
    const mirroredVertex = verticesAt(run.result, 2)?.[0] ?? [];
    assert.ok(Math.abs(Number(mirroredVertex[0]) - 91.339746) < 0.001, `rotated-mirror x: ${mirroredVertex[0]}`);
    assert.ok(Math.abs(Number(mirroredVertex[1]) - 12.320508) < 0.001, `rotated-mirror y: ${mirroredVertex[1]}`);
});

test("Lottie export hoists a MovieClip whose placement carries a Motion span at each sampled pose", async () => {
    const matrices = [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)];
    const run = await runGroupExport({
        symbols: [
            {
                name: "Host",
                contents: [["nested:Clip"], ["nested:Clip"], ["nested:Clip"]],
                innerMotion: true,
                innerMatrices: matrices,
            },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result)
        .split("\n")
        .filter((row) => row.startsWith("I|") && row.split("|")[2] === "Clip")
        .map((row) => row.split("|"));
    // The stale element matrix would collapse every frame into one run at the start pose; the sampler
    // gives one hoist run per sampled pose, each covering its own frame.
    assert.deepEqual(
        rows.map((row) => Number(row[12])),
        [10, 110, 210],
    );
    assert.deepEqual(
        rows.map((row) => [Number(row[6]), Number(row[7])]),
        [
            [0, 1],
            [1, 2],
            [2, 3],
        ],
    );
    // The clip stays out of the Graphic definition, so the hoisted runs are its only representation.
    assert.ok(String(run.result).includes("A|Host|Host|3|"), String(run.result));
    assert.doesNotMatch(String(run.result), /nested-movieclip/);
});

test("Lottie export hoists a MovieClip under a stage Graphic that carries a Motion span", async () => {
    const matrices = [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)];
    const run = await runGroupExport({
        symbols: [
            { name: "Host", contents: [["nested:Clip"]] },
            { name: "Clip", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
        parentFrameCount: 3,
        tweenSpan: { start: 0, end: 2, motionObject: true, matrices },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result)
        .split("\n")
        .filter((row) => row.startsWith("I|") && row.split("|")[2] === "Clip")
        .map((row) => row.split("|"));
    // The stage element's own matrix read stays stale; the hoist walk must take the sampled pose.
    assert.deepEqual(
        rows.map((row) => Number(row[12])),
        [10, 110, 210],
    );
});

test("Lottie export samples a symbol Motion span on the copy and leaves the original unmodified", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Inner",
                contents: [["nested:InnerBox"], ["nested:InnerBox"], ["nested:InnerBox"]],
                innerMotion: true,
                innerMatrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
            { name: "InnerBox", onStage: false, contents: [["shape"]] },
            { name: "Move" },
        ],
        parentFrameCount: 3,
        // A Classic span forces the disposable copy; entering Inner for Motion sampling must hit it.
        tweenSpan: {
            layer: 1,
            start: 0,
            end: 2,
            matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
        },
    });
    assert.equal(run.error, undefined);
    const isModified = run.originalDoc.isModified;
    assert.ok(isModified, "the fixture document reports its dirty state");
    assert.equal(isModified(), false);
    assert.ok(run.editedItems.includes("Inner"), run.editedItems.join(","));
    assert.ok(
        run.copyEvents.some((event) => event.startsWith("close:")),
        run.copyEvents.join(","),
    );
});

test("Lottie export samples a Motion tween in an unsaved document", async () => {
    const run = await runGroupExport({
        isModified: true,
        symbols: [{ name: "Move" }],
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            matrices: [rotation(0, 10, 0), rotation(30, 50, 10), rotation(60, 100, 20)],
        },
    });
    assert.equal(run.error, undefined);
    assert.equal(run.modifiedCallCount(), 0);
    assert.ok(String(run.result).split("\n").includes("D|0|Move|tween-baked|motion"));
});

test("Lottie export bakes a Classic tween inside a symbol timeline", async () => {
    for (const itemType of ["graphic", "movie clip"]) {
        const run = await runGroupExport({
            symbols: [
                {
                    name: "Spin",
                    itemType,
                    innerSpan: true,
                    innerCustomEase: true,
                    contents: [["shape"], ["shape"], ["shape"]],
                },
            ],
            parentFrameCount: 3,
        });
        assert.equal(run.error, undefined);
        assert.deepEqual(run.convertCalls, [[-1, 0, 2]]);
        assert.deepEqual(run.editedItems.slice(0, 1), ["Spin"]);
        const rows = String(run.result).split("\n");
        // A Graphic and a MovieClip are both one instance row, and the definition bakes its inner span.
        const playback = itemType === "graphic" ? "loop" : "movieclip";
        assert.ok(rows[1].startsWith(`I|0|Spin|Spin|${playback}|`), rows.join(";"));
        assert.ok(rows.includes("A|Spin|Spin|3|0|0"));
        assert.ok(rows.includes("D|0|Inner|tween-baked|classic"));
        assert.ok(rows.includes("D|1|Inner|tween-baked|classic"));
        assert.ok(!rows.some((row) => row.startsWith("D|2|")));
        assert.deepEqual(
            [0, 1, 2].map((frame) => verticesAt(run.result, frame)?.[0][0]),
            [10, 20, 30],
        );
    }
});

test("export_lottie returns a baked-tween diagnostic reason and keeps rows without one", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-tween-baked-"));
    const flaPath = join(root, "movie.fla");
    const called = await callExportLottie(
        flaPath,
        { outputDir: join(root, "out") },
        extractionWithRows(flaPath, ["D|0|Move|tween-baked|classic", "D|1|Move|tween|", "D|2|Move|text|"]),
    );
    try {
        assert.equal(called.result.isError, undefined);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, [
            { frame: 1, layer: "Move", kind: "tween-baked", reason: "classic" },
            { frame: 2, layer: "Move", kind: "tween" },
            { frame: 3, layer: "Move", kind: "text" },
        ]);
        // The copy lives in the OS temp folder; the tool resolves symlinks (macOS /var) before passing it on.
        assert.equal(
            called.generatedJsfl.match(/var __copyDir = ("[^"]*");/)?.[1],
            JSON.stringify(await realpath(tmpdir())),
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("export_lottie decodes an easing row through the tool and writes two path keys", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-easing-"));
    const called = await callExportLottie("", { outputDir: root }, `${extraction("", 0, 2, 3)}\nE|0|2|0|0`);
    const path = (called.result.structuredContent as { path?: string } | undefined)?.path;
    try {
        assert.equal(called.result.isError, undefined);
        assert.ok(path);
        const animation = JSON.parse(await readFile(path, "utf8"));
        assert.deepEqual(
            animation.layers[0].shapes[0].ks.k.map(({ t }: { t: number }) => t),
            [0, 2],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});
