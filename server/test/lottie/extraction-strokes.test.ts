import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { shapeItems } from "./convert-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie } from "./payload.js";

test("production export_lottie JSFL exports matching strokes and diagnoses unsupported stroke records", async () => {
    const stroke = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.equal(stroke.error, undefined);
    assert.match(String(stroke.result), /S\|0\|0\|Shapes\|#123456\|1\|.*\|#ff0000\|4\|round\|miter\|3/);

    const caseOnlyColorDifference = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, (_, index) => ({
            stroke: {
                style: "solid",
                color: index === 1 ? "#ff0000" : "#FF0000",
                thickness: 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(caseOnlyColorDifference.result), /\|#ff0000\|4\|round\|miter\|3/);
    assert.doesNotMatch(String(caseOnlyColorDifference.result), /D\|0\|Shapes\|mixed-stroke/);

    const mixed = await runExportLottieJsfl({
        edgeOverrides: [
            {
                stroke: {
                    style: "solid",
                    color: "#FF0000",
                    thickness: 4,
                    capType: "round",
                    joinType: "miter",
                    miterLimit: 3,
                },
            },
        ],
    });
    assert.match(String(mixed.result), /D\|0\|Shapes\|mixed-stroke/);

    const differing = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, (_, index) => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: index === 2 ? 5 : 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(differing.result), /D\|0\|Shapes\|mixed-stroke/);

    const capNone = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(capNone.result), /\|none\|miter\|3/);

    const invalidCap = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "unknown",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(invalidCap.result), /D\|0\|Shapes\|non-solid-stroke/);
    assert.doesNotMatch(String(invalidCap.result), /\nS\|/);

    const invalidJoin = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "unknown",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(invalidJoin.result), /D\|0\|Shapes\|non-solid-stroke/);

    const invalidMiter = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "miter",
                miterLimit: 0,
            },
        })),
    });
    assert.match(String(invalidMiter.result), /D\|0\|Shapes\|non-solid-stroke/);

    const invalidCapRoot = await mkdtemp(join(tmpdir(), "lottie-invalid-cap-"));
    const invalidCapPath = join(invalidCapRoot, "movie.fla");
    const exportedInvalidCap = await callExportLottie(
        invalidCapPath,
        { outputDir: join(invalidCapRoot, "out") },
        String(invalidCap.result),
    );
    try {
        assert.equal(exportedInvalidCap.result.isError, undefined);
    } finally {
        await rm(invalidCapRoot, { recursive: true, force: true });
        await rm(exportedInvalidCap.directory, { recursive: true, force: true });
    }

    const nonSolid = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({ stroke: { style: "dash" } })),
    });
    assert.match(String(nonSolid.result), /D\|0\|Shapes\|non-solid-stroke/);

    const mixedAndNonSolid = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, (_, index) => ({
            stroke: {
                style: index === 0 ? "dash" : "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(mixedAndNonSolid.result), /D\|0\|Shapes\|mixed-stroke/);

    const translucent = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF000080",
                thickness: 4,
                capType: "round",
                joinType: "miter",
                miterLimit: 3,
            },
        })),
    });
    assert.match(String(translucent.result), /S\|0\|0\|Shapes\|#123456\|1\|.*\|#ff000080\|4\|round\|miter\|3/);
    assert.doesNotMatch(String(translucent.result), /D\|0\|Shapes\|non-opaque-stroke/);

    const curve = await runExportLottieJsfl({ edgeOverrides: [{ isLine: 0, control: [40, 10] }] });
    assert.equal(curve.error, undefined);
    assert.match(String(curve.result), /S\|0\|0\|Shapes\|#123456\|1\|10,20,40,10/);
    assert.doesNotMatch(String(curve.result), /D\|0\|Shapes\|curve/);

    // Real Animate returns a Stroke object with style "noStroke" for stroke-less edges.
    const noStroke = await runExportLottieJsfl({
        edgeOverrides: [{ stroke: { style: "noStroke" } }, { stroke: { style: "noStroke" } }],
    });
    assert.equal(noStroke.error, undefined);
    assert.match(String(noStroke.result), /S\|0\|0\|Shapes\|#123456\|1\|/);
    assert.doesNotMatch(String(noStroke.result), /\|mixed-stroke/);
});

test("production export_lottie JSFL diagnoses one-edge curves and unreadable quadratic controls", async () => {
    const oneEdge = await runExportLottieJsfl({
        shapePoints: [[10, 20]],
        edgeOverrides: [{ isLine: 0, control: [15, 10] }],
    });
    const thrownControl = await runExportLottieJsfl({
        edgeOverrides: [{ isLine: 0, controlFailure: "throw" }],
    });
    const nonFiniteControl = await runExportLottieJsfl({
        edgeOverrides: [{ isLine: 0, controlFailure: "non-finite" }],
    });
    for (const result of [oneEdge, thrownControl, nonFiniteControl]) {
        assert.equal(result.error, undefined);
        assert.match(String(result.result), /D\|0\|Shapes\|curve/);
        assert.doesNotMatch(String(result.result), /\nS\|/);
    }
});

test("production export_lottie JSFL splits open edge graphs into chains", async () => {
    const stroke = {
        style: "solid",
        color: "#ff0000",
        thickness: 4,
        capType: "round",
        joinType: "miter",
        miterLimit: 3,
    };
    /**
     * Runs the extractor for open graph contours with the requested walk order.
     * @param paths Open contours represented as edge lists.
     * @param reverseOpenWalk Whether to reverse each contour's edge order.
     * @param edgeOverrides Per-edge stroke and geometry overrides.
     * @returns Raw JSFL extraction result.
     */
    const run = async (
        paths: {
            from: [number, number];
            to: [number, number];
            control?: [number, number];
            controlStart?: [number, number];
            controlEnd?: [number, number];
        }[][],
        reverseOpenWalk = false,
        edgeOverrides = Array.from({ length: 8 }, () => ({ stroke })),
    ) =>
        runExportLottieJsfl({
            noFill: true,
            openPaths: paths,
            reverseOpenWalk,
            edgeOverrides,
        });
    const chain = [
        { from: [0, 0] as [number, number], to: [10, 0] as [number, number] },
        { from: [10, 0] as [number, number], to: [20, 0] as [number, number] },
        { from: [20, 0] as [number, number], to: [30, 0] as [number, number] },
    ];
    for (const reverse of [false, true]) {
        const lineChain = await run([chain], reverse);
        assert.equal(lineChain.error, undefined);
        assert.equal((String(lineChain.result).match(/\nS\|0\|/g) ?? []).length, 1);
        assert.match(
            String(lineChain.result),
            /(?:0,0,0,0,0,0;10,0,10,0,10,0;20,0,20,0,20,0;30,0,30,0,30,0|30,0,30,0,30,0;20,0,20,0,20,0;10,0,10,0,10,0;0,0,0,0,0,0)/,
        );
        const curveChain = await run(
            [[chain[0], { from: chain[1].from, to: chain[1].to, control: [15, 5] }, chain[2]]],
            reverse,
        );
        assert.equal(curveChain.error, undefined);
        assert.match(String(curveChain.result), /15,5/);
        const branch = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [20, 0] },
                    { from: [10, 0], to: [10, 10] },
                ],
            ],
            reverse,
        );
        assert.equal(branch.error, undefined);
        assert.equal((String(branch.result).match(/\nS\|0\|/g) ?? []).length, 3);
        const disjoint = await run([[{ from: [0, 0], to: [10, 0] }], [{ from: [20, 0], to: [30, 0] }]], reverse);
        assert.equal(disjoint.error, undefined);
        assert.equal((String(disjoint.result).match(/\nS\|0\|/g) ?? []).length, 2);
        const cycle = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [10, 10] },
                    { from: [10, 10], to: [0, 0] },
                ],
            ],
            reverse,
        );
        assert.equal(cycle.error, undefined);
        assert.match(String(cycle.result), /D\|0\|Shapes\|open-contour/);
        assert.doesNotMatch(String(cycle.result), /\nS\|/);
        const tailedCycle = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [10, 10] },
                    { from: [10, 10], to: [0, 0] },
                    { from: [0, 0], to: [-10, 0] },
                ],
            ],
            reverse,
        );
        assert.match(String(tailedCycle.result), /D\|0\|Shapes\|open-contour/);
        assert.doesNotMatch(String(tailedCycle.result), /\nS\|/);
        const straightCurveLoop = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [0, 0], control: [5, 5] },
                ],
            ],
            reverse,
        );
        assert.match(String(straightCurveLoop.result), /D\|0\|Shapes\|open-contour/);
        assert.doesNotMatch(String(straightCurveLoop.result), /\nS\|/);
        const mixedStroke = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [20, 0] },
                ],
            ],
            reverse,
            [{ stroke }, { stroke: { ...stroke, color: "#0000ff" } }],
        );
        assert.match(String(mixedStroke.result), /D\|0\|Shapes\|mixed-stroke/);
        const mismatchedCurve = await run(
            [
                [
                    { from: [0, 0], to: [10, 0] },
                    { from: [10, 0], to: [20, 0], control: [15, 5], controlStart: [11, 0] },
                ],
            ],
            reverse,
        );
        assert.match(String(mismatchedCurve.result), /D\|0\|Shapes\|curve/);
    }
});

test("production export_lottie JSFL diagnoses interior noFill and duplicate solids but exports translucent fill", async () => {
    const hole = await runExportLottieJsfl({ interiorNoFill: true });
    assert.equal(hole.error, undefined);
    assert.match(String(hole.result), /D\|0\|Shapes\|hole/);

    const multiple = await runExportLottieJsfl({ duplicateSolid: true });
    assert.equal(multiple.error, undefined);
    assert.match(String(multiple.result), /D\|0\|Shapes\|multiple-contours/);

    const translucent = await runExportLottieJsfl({ fillColor: "#12345680" });
    assert.equal(translucent.error, undefined);
    assert.match(String(translucent.result), /S\|0\|0\|Shapes\|#12345680\|1\|/);
    assert.doesNotMatch(String(translucent.result), /non-opaque-fill/);
});

test("production export_lottie JSFL exports stroked no-fill contours and open paths", async () => {
    const stroke = {
        style: "solid",
        color: "#FF0000",
        thickness: 4,
        capType: "square",
        joinType: "miter",
        miterLimit: 3,
    };
    const closedNoFill = await runExportLottieJsfl({
        noFill: true,
        edgeOverrides: Array.from({ length: 4 }, () => ({ stroke })),
    });
    assert.equal(closedNoFill.error, undefined);
    assert.match(String(closedNoFill.result), /S\|0\|0\|Shapes\|\|1\|.*\|#ff0000\|4\|square\|miter\|3/);

    const openLine = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [10, 20],
            [70, 80],
        ],
        edgeOverrides: [{ stroke }, { stroke }],
    });
    assert.equal(openLine.error, undefined);
    const openLinePayload = String(openLine.result);
    assert.match(
        openLinePayload,
        /S\|0\|0\|Shapes\|\|open\|10,20,10,20,10,20;70,80,70,80,70,80\|#ff0000\|4\|square\|miter\|3\|0/,
    );

    const emptyNoFill = await runExportLottieJsfl({ noFill: true });
    assert.equal(emptyNoFill.error, undefined);
    assert.doesNotMatch(String(emptyNoFill.result), /(?:^|\n)[SD]\|/);

    const openCurve = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [10, 20],
            [70, 80],
        ],
        edgeOverrides: [{ isLine: 0, control: [25, 30], stroke }, { stroke }],
    });
    assert.equal(openCurve.error, undefined);
    const openCurvePayload = String(openCurve.result);
    assert.match(openCurvePayload, /S\|0\|0\|Shapes\|\|open\|10,20,10,20,25,30;70,80,25,30,70,80/);

    const reverseCurveTraversal = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [70, 80],
            [10, 20],
        ],
        edgeOverrides: [
            {
                isLine: 0,
                control: [25, 30],
                controlStart: [10, 20],
                controlEnd: [70, 80],
                stroke,
            },
            { stroke },
        ],
    });
    assert.equal(reverseCurveTraversal.error, undefined);
    assert.match(String(reverseCurveTraversal.result), /S\|0\|0\|Shapes\|\|open\|.*25,30,.*\|0/);

    const root = await mkdtemp(join(tmpdir(), "lottie-open-line-"));
    const outputDir = join(root, "out");
    const called = await callExportLottie(join(root, "movie.fla"), { outputDir }, openLinePayload);
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const layer = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8")).layers[0];
        const path = shapeItems(layer).find(({ ty }: { ty: string }) => ty === "sh");
        assert.equal(path.ks.k[0].s[0].c, false);
        const strokeItem = shapeItems(layer).find(({ ty }: { ty: string }) => ty === "st");
        assert.equal(strokeItem?.lc, 3);
        assert.ok(!shapeItems(layer).some(({ ty }: { ty: string }) => ty === "fl"));
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }

    const curveRoot = await mkdtemp(join(tmpdir(), "lottie-open-curve-"));
    const curveOutput = join(curveRoot, "out");
    const curveExport = await callExportLottie(
        join(curveRoot, "movie.fla"),
        { outputDir: curveOutput },
        openCurvePayload,
    );
    try {
        assert.equal(curveExport.result.isError, undefined, JSON.stringify(curveExport.result));
        const curveLayer = JSON.parse(await readFile(join(curveOutput, "movie.json"), "utf8")).layers[0];
        const path = shapeItems(curveLayer).find(({ ty }: { ty: string }) => ty === "sh").ks.k[0].s[0];
        assert.equal(path.c, false);
        assert.equal(path.v.length, 2);
        assert.deepEqual(path.o, [
            [10, 6.666666666666667],
            [0, 0],
        ]);
        assert.deepEqual(path.i, [
            [0, 0],
            [-30, -33.333333333333336],
        ]);
        assert.ok(shapeItems(curveLayer).some(({ ty }: { ty: string }) => ty === "st"));
        assert.ok(!shapeItems(curveLayer).some(({ ty }: { ty: string }) => ty === "fl"));
    } finally {
        await rm(curveRoot, { recursive: true, force: true });
        await rm(curveExport.directory, { recursive: true, force: true });
    }

    const reversedOpenCurve = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [10, 20],
            [70, 80],
        ],
        edgeOverrides: [{ stroke }, { isLine: 0, control: [25, 30], stroke }],
    });
    assert.equal(reversedOpenCurve.error, undefined);
    const reversedCurveExport = await callExportLottie(
        join(curveRoot, "movie.fla"),
        { outputDir: curveOutput },
        String(reversedOpenCurve.result),
    );
    try {
        assert.equal(reversedCurveExport.result.isError, undefined, JSON.stringify(reversedCurveExport.result));
        const curveLayer = JSON.parse(await readFile(join(curveOutput, "movie.json"), "utf8")).layers[0];
        const path = shapeItems(curveLayer).find(({ ty }: { ty: string }) => ty === "sh").ks.k[0].s[0];
        assert.deepEqual(path.o[0], [10, 6.666666666666667]);
        assert.deepEqual(path.i[1], [-30, -33.333333333333336]);
    } finally {
        await rm(reversedCurveExport.directory, { recursive: true, force: true });
    }

    const multiEdgeOpen = await runExportLottieJsfl({
        noFill: true,
        contourOpen: true,
        shapePoints: [
            [10, 20],
            [40, 50],
            [70, 80],
        ],
        edgeOverrides: [{ stroke }, { stroke }, { stroke }],
    });
    assert.equal(multiEdgeOpen.error, undefined);
    assert.match(String(multiEdgeOpen.result), /D\|0\|Shapes\|open-contour/);
    assert.doesNotMatch(String(multiEdgeOpen.result), /\nS\|/);
});
