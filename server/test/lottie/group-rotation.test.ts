import assert from "node:assert/strict";
import { test } from "node:test";
import { groupRotations, pivotFrames, rotation, runGroupExport, runTweenSpan, verticesAt } from "./group-helpers.js";
import { firstXs } from "./payload.js";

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
