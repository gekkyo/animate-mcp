import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { shapeItems } from "./convert-helpers.js";
import { motionTransformXml, rotation, runGroupExport, transformPose, verticesAt } from "./group-helpers.js";
import { callExportLottie, extraction, extractionWithRows } from "./payload.js";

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

test("Lottie export reports a Motion span with an unsupported instance color as color-effect when its channels pass the allowlist", async () => {
    for (const startColorMode of ["tint", "advanced", "brightness"]) {
        const run = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 3,
            tweenSpan: {
                start: 0,
                end: 2,
                motionObject: true,
                startColorMode,
                matrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
            },
        });
        assert.equal(run.error, undefined, String(run.error));
        const rows = String(run.result).split("\n");
        for (const frame of [0, 1, 2]) {
            assert.ok(rows.includes(`D|${frame}|Move|color-effect|`), `${startColorMode}: ${rows.join(";")}`);
        }
        // The sampled pose must not be emitted silently for an unsupported color effect.
        assert.ok(!rows.some((row) => row.startsWith("S|")), `${startColorMode}: ${rows.join(";")}`);
    }
});

test("Lottie export reports an inner Motion span with an unsupported color as color-effect when its channels pass the allowlist", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: "Inner",
                contents: [["nested:InnerBox"], ["nested:InnerBox"], ["nested:InnerBox"]],
                innerMotion: true,
                innerMatrices: [rotation(0, 10, 0), rotation(0, 110, 0), rotation(0, 210, 0)],
                childColorMode: "tint",
            },
            { name: "InnerBox", onStage: false, contents: [["shape"]] },
        ],
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    for (const frame of [0, 1, 2]) {
        assert.ok(rows.includes(`D|${frame}|Inner|color-effect|`), rows.join(";"));
    }
    assert.ok(!rows.some((row) => row.startsWith("S|")), rows.join(";"));
});

test("Lottie export rejects a Motion instance row whose element carries an unsupported color after the channel allowlist", async () => {
    for (const startColorMode of ["tint", "advanced", "brightness"]) {
        const run = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: 3,
            tweenSpan: {
                start: 0,
                end: 2,
                motionObject: true,
                startColorMode,
                motionXML: motionTransformXml({ x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] }),
                matrices: [transformPose(0), transformPose(0.5), transformPose(1)],
            },
        });
        assert.equal(run.error, undefined, String(run.error));
        const rows = String(run.result).split("\n");
        assert.ok(!rows.some((row) => row.startsWith("I|")), `${startColorMode}: ${rows.join(";")}`);
        assert.ok(!rows.some((row) => row.startsWith("S|")), `${startColorMode}: ${rows.join(";")}`);
        for (const frame of [0, 1, 2]) {
            assert.ok(rows.includes(`D|${frame}|Move|color-effect|`), `${startColorMode}: ${rows.join(";")}`);
        }
    }
});

test("Lottie export rejects an inner Motion instance row whose element carries an unsupported color after the channel allowlist", async () => {
    for (const childColorMode of ["tint", "advanced", "brightness"]) {
        const run = await runGroupExport({
            symbols: [
                {
                    name: "Inner",
                    contents: Array.from({ length: 3 }, () => ["nested:Box"]),
                    innerMotion: true,
                    childColorMode,
                    innerMatrices: [transformPose(0), transformPose(0.5), transformPose(1)],
                    motionXML: motionTransformXml({
                        x: [0, 200],
                        y: [0, 50],
                        rotation: [0, 60],
                        scale: [100, 150],
                    }),
                },
                { name: "Box", onStage: false, contents: [["shape"]] },
            ],
            parentFrameCount: 3,
        });
        assert.equal(run.error, undefined, String(run.error));
        const rows = String(run.result).split("\n");
        assert.ok(
            !rows.some((row) => row.startsWith("I|") && row.includes("Box")),
            `${childColorMode}: ${rows.join(";")}`,
        );
        assert.ok(!rows.some((row) => row.startsWith("S|")), `${childColorMode}: ${rows.join(";")}`);
        for (const frame of [0, 1, 2]) {
            assert.ok(rows.includes(`D|${frame}|Inner|color-effect|`), `${childColorMode}: ${rows.join(";")}`);
        }
    }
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
            shapeItems(animation.layers[0])
                .find(({ ty }) => ty === "sh")
                ?.ks.k.map(({ t }: { t: number }) => t),
            [0, 2],
        );
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("Lottie export reads a Motion span once per span, not once per exported frame", async () => {
    const lengths = [4, 12];
    const reads: number[] = [];
    for (const length of lengths) {
        const counter = { count: 0 };
        const run = await runGroupExport({
            symbols: [{ name: "Move" }],
            parentFrameCount: length,
            tweenSpan: {
                start: 0,
                end: length - 1,
                motionObject: true,
                startColorMode: "none" as const,
                motionXML: motionTransformXml(
                    { x: [0, 200], y: [0, 50], rotation: [0, 60], scale: [100, 150] },
                    [0, 0, 1, 1],
                    length - 1,
                ),
                matrices: Array.from({ length }, (_, index) => transformPose(index / (length - 1))),
            },
            stageElementReads: counter,
        });
        assert.equal(run.error, undefined, String(run.error));
        const rows = String(run.result).split("\n");
        assert.equal(rows.filter((row) => row.startsWith("I|0|Move|")).length, 1, rows.join(";"));
        reads.push(counter.count);
    }
    const [short, long] = reads;
    assert.ok(short > 0, "the counter observes the copy's stage reads");
    // A rescan per frame makes reads grow with the span length; the fixed per-frame work must not.
    assert.ok(
        long / lengths[1] <= (short / lengths[0]) * 1.1,
        `per-frame stage reads grew with the span: ${short} at ${lengths[0]} frames vs ${long} at ${lengths[1]}`,
    );
});
