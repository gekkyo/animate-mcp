import assert from "node:assert/strict";
import { test } from "node:test";
import { animationOf, motionTransformXml, runGroupExport, verticesAt } from "./group-helpers.js";
import { runExportLottieJsfl } from "./harness.js";

/**
 * Builds the stage pose of a translation-only Motion frame.
 * @param tx Horizontal translation.
 * @param ty Vertical translation.
 * @returns Animate-style matrix.
 */
const pose = (tx: number, ty: number) => ({ a: 1, b: 0, c: 0, d: 1, tx, ty });

// A symbol whose own Motion span moves its nested 20x20 box to x = 40, -30, 40. The element
// matrix only ever holds the identity placement, so a bounds read that trusts it reports
// minX = 0 and clips the frame at x = -30 out of the precomp viewport.
const hostSymbol = {
    name: "Host",
    contents: [["nested:Box"], ["nested:Box"], ["nested:Box"]],
    innerMotion: true,
    innerMatrices: [pose(40, 0), pose(-30, 0), pose(40, 0)],
};

const boxSymbol = { name: "Box", onStage: false, contents: [["shape"]] };

/** A 20x20 box outline at the symbol origin. */
const boxOutline: [number, number][] = [
    [0, 0],
    [20, 0],
    [20, 20],
    [0, 20],
];

// A source-linked document keeps its first pass as the output, so a one-frame Motion is omitted
// while the next frame's static content still renders. The viewport must cover that static frame.
const partialHost = {
    name: "Host",
    contents: [["nested:Box"], ["nested:Box"]],
    childMatrix: pose(-30, 0),
    innerMotion: true,
    motionFrames: [0],
    innerMatrices: [pose(40, 0)],
};

test("Lottie export covers the static frames of a partially omitted Motion symbol", async () => {
    const fixture = {
        symbols: [partialHost, boxSymbol],
        shapePoints: boxOutline,
        parentFrameCount: 2,
        // A source-linked document never takes the disposable copy, so its omitted Motion frame
        // keeps only the static frame in the output.
        docClass: "Main",
    };
    const run = await runGroupExport(fixture);
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // The Motion frame is dropped, so the static frame at x = -30 alone bounds the viewport.
    assert.ok(rows.includes("A|Host|Host|2|31|0"), rows.join(";"));
    assert.deepEqual(verticesAt(run.result, 1)?.[0], [-30, 0], rows.join(";"));
    const asset = animationOf(run.result).assets.find(({ nm }) => nm === "Host");
    assert.ok(asset);
    assert.equal(asset.w, 131);
    // The same fixture without the Motion span reports the same offset.
    const staticOnly = await runGroupExport({
        ...fixture,
        symbols: [{ ...partialHost, innerMotion: false }, boxSymbol],
    });
    assert.equal(staticOnly.error, undefined, String(staticOnly.error));
    assert.ok(String(staticOnly.result).includes("A|Host|Host|2|31|0"), String(staticOnly.result));
});

test("Lottie export fits a nested Motion symbol's precomp to its sampled frames", async () => {
    const run = await runGroupExport({
        symbols: [hostSymbol, boxSymbol],
        shapePoints: boxOutline,
        parentFrameCount: 3,
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    // Frame 1 keeps its live pose at x = -30, unlike the identity element matrix.
    assert.deepEqual(verticesAt(run.result, 1)?.[0], [-30, 0], rows.join(";"));
    // The viewport offset covers that negative frame, so convert's shift keeps every frame's
    // drawn left edge inside the precomp.
    assert.ok(rows.includes("A|Host|Host|3|31|0"), rows.join(";"));
    const offset = 31;
    for (const frame of [0, 1, 2]) {
        const left = Number(verticesAt(run.result, frame)?.[0][0]);
        assert.ok(left + offset >= 0, `frame ${frame} left edge ${left + offset}`);
    }
    const asset = animationOf(run.result).assets.find(({ nm }) => nm === "Host");
    assert.ok(asset);
    assert.equal(asset.w, 131);
    assert.equal(asset.h, 100);
});

test("Lottie export flattens a stage Motion span while its target's Motion bounds wait", async () => {
    // The sampler reads the stage before Library items, so Host's own Motion poses are not known
    // when the stage span asks for Host's bounds. Those provisional bounds must not become a pivot
    // (the A row's viewport would later differ); the span bakes with the sampled combined poses.
    const run = await runGroupExport({
        symbols: [hostSymbol, boxSymbol],
        shapePoints: boxOutline,
        parentFrameCount: 3,
        tweenSpan: {
            start: 0,
            end: 2,
            motionObject: true,
            motionXML: motionTransformXml({ x: [0, 10], y: [0, 0], rotation: [0, 0], scale: [100, 100] }),
            matrices: [pose(0, 0), pose(5, 0), pose(10, 0)],
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    const rows = String(run.result).split("\n");
    assert.ok(!rows.some((row) => row.startsWith("T|")), rows.join(";"));
    assert.ok(!rows.some((row) => row.startsWith("M|")), rows.join(";"));
    // Each frame keeps the stage pose plus Host's own sampled pose (40, -30, 40).
    assert.deepEqual(
        [0, 1, 2].map((frame) => verticesAt(run.result, frame)?.[0][0]),
        [40, -25, 50],
    );
});

/** State fields the bounds helpers read. */
type BoundsState = { motionSpanStarts: Record<string, number>; bakeResults: Record<string, unknown> };

/** JSFL helpers the bundle leaves on the VM context, typed for the scan-count tests. */
type BoundsHelpers = {
    motionBoundsPending: (
        state: BoundsState,
        item: unknown,
        ancestors: Record<string, boolean>,
        visited: Record<string, boolean>,
    ) => boolean;
};

/**
 * Reaches the JSFL helper functions the bundle leaves on the VM context.
 * The entry's required files declare them at script scope, so one probe export suffices.
 * @returns The production bundle's bounds helpers.
 */
async function boundsHelpers(): Promise<BoundsHelpers> {
    const run = await runExportLottieJsfl({ symbols: [{ name: "Probe" }], parentFrameCount: 1 });
    assert.equal(run.error, undefined, String(run.error));
    // The bundle's required files declare these at script scope, i.e. on the VM context.
    return run.context as BoundsHelpers;
}

/**
 * Builds a complete binary definition graph: every item has two frames and each frame places both
 * children, so a walk without per-definition sharing repeats the whole subtree four times per level.
 * @param level Current level; zero is the root.
 * @param levels Levels below the root (zero builds a leaf).
 * @param reads Timeline reads recorded per definition name.
 * @param counter Allocator for unique definition names.
 * @param counter.value Next definition number.
 * @returns One definition item.
 */
function definitionGraph(
    level: number,
    levels: number,
    reads: Record<string, number>,
    counter: { value: number },
): Record<string, unknown> {
    const name = `Def${counter.value++}`;
    const children =
        level >= levels
            ? []
            : [definitionGraph(level + 1, levels, reads, counter), definitionGraph(level + 1, levels, reads, counter)];
    const frames = [0, 1].map(() => ({
        startFrame: 0,
        elements: children.map((child) => ({ elementType: "instance", instanceType: "symbol", libraryItem: child })),
    }));
    const timeline = { frameCount: 2, layers: [{ layerType: "normal", frames }] };
    const item: Record<string, unknown> = { name };
    Object.defineProperty(item, "timeline", {
        enumerable: true,
        get() {
            reads[name] = (reads[name] ?? 0) + 1;
            return timeline;
        },
    });
    return item;
}

test("Lottie export resolves a shared definition once per bounds scan", async () => {
    const helpers = await boundsHelpers();
    const reads: Record<string, number> = {};
    const root = definitionGraph(0, 3, reads, { value: 0 });
    const state: BoundsState = { motionSpanStarts: {}, bakeResults: {} };
    assert.equal(helpers.motionBoundsPending(state, root, {}, {}), false);
    // 15 definitions, one timeline read each; without per-scan sharing the same walk reads 85.
    assert.equal(Object.keys(reads).length, 15);
    assert.equal(
        Object.values(reads).reduce((total, count) => total + count, 0),
        15,
    );
});

test("Lottie export re-reads a definition's Motion state after sampling", async () => {
    const helpers = await boundsHelpers();
    const item = {
        name: "Move",
        timeline: {
            frameCount: 2,
            layers: [
                {
                    layerType: "normal",
                    frames: [
                        { startFrame: 0, duration: 1, tweenType: "motion object", elements: [] },
                        { startFrame: 1, duration: 1, tweenType: "none", elements: [] },
                    ],
                },
            ],
        },
    };
    const state: BoundsState = { motionSpanStarts: {}, bakeResults: {} };
    // Before sampling the span has no recorded start, so the pivot walk must refuse.
    assert.equal(helpers.motionBoundsPending(state, item, {}, {}), true);
    // The sampler then records the scope; a later scan sees the new answer, not a cached visit.
    state.motionSpanStarts["$Move|0"] = 0;
    assert.equal(helpers.motionBoundsPending(state, item, {}, {}), false);
});
