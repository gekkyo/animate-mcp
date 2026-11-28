import assert from "node:assert/strict";
import { test } from "node:test";
import { runExportLottieJsfl } from "./harness.js";
import { firstXs, stageLayerNames } from "./payload.js";

test("production export_lottie JSFL hoists a MovieClip inside a Graphic but flattens one inside a MovieClip", async () => {
    /**
     * Runs the nested-clip fixture with the given parent symbol type.
     * @param itemType Outer symbol item type.
     * @returns JSFL run result.
     */
    const wrapper = async (itemType: string) =>
        runExportLottieJsfl({
            parentFrameCount: 4,
            symbols: [
                { name: "Outer", itemType, contents: [["nested:Child"], ["nested:Child"], ["nested:Child"]] },
                {
                    name: "Child",
                    itemType: "movie clip",
                    onStage: false,
                    contents: [["shape"], ["shape"]],
                    scripts: { 1: "stop();" },
                },
            ],
        });
    // A Graphic ancestor hoists the clip: its own stage row takes the composed matrix and the runtime
    // playhead (the two-frame clip stops on frame 1), and the Graphic's definition no longer carries it.
    const graphic = await wrapper("graphic");
    assert.equal(graphic.error, undefined);
    assert.match(String(graphic.result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|4\|1\|0\|0\|1\|0\|0\|100\|0,1,1,1$/m);
    assert.match(String(graphic.result), /^I\|1\|Outer\|Outer\|loop\|0\|0\|4\|/m);
    assert.match(String(graphic.result), /^A\|Child\|Child\|2\|0\|0$/m);
    assert.deepEqual(firstXs(graphic.result), [10, 20]);
    assert.doesNotMatch(String(graphic.result), /nested-movieclip/);
    // A MovieClip ancestor keeps the flatten, and the new diagnostic says its inner frame will not match.
    const clip = await wrapper("movie clip");
    assert.equal(clip.error, undefined);
    assert.doesNotMatch(String(clip.result), /^I\|[^|]*\|Child\|/m);
    assert.doesNotMatch(String(clip.result), /^A\|Child\|/m);
    // Its two-frame timeline stops on frame 1: frames 0, 1 and the hold read as x = 10, 20, 20.
    assert.deepEqual(firstXs(clip.result), [10, 20, 20]);
    assert.match(String(clip.result), /^A\|Outer\|Outer\|3\|/m);
    assert.match(String(clip.result), /^D\|0\|Inner\|nested-movieclip\|/m);
    // A stage MovieClip still takes its own row with the runtime playhead.
    assert.match(String(clip.result), /^I\|0\|Outer\|Outer\|movieclip\|0\|0\|4\|.*\|100\|0,1,2,0$/m);
});

test("production export_lottie JSFL keeps a hoisted clip's playhead across the ancestor Graphic's loop", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 6,
        symbols: [
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"]] },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // The two-frame Graphic loops at stage frames 2 and 4, but the published clip keeps playing, so one
    // row runs through the whole range instead of restarting at each wrap.
    assert.match(String(result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|6\|1\|0\|0\|1\|0\|0\|100\|0,1,2,0,1,2$/m);
});

test("production export_lottie JSFL counts a hoisted clip from an appearance before the range", async () => {
    // Frames 0-1 hold the clip in a one-frame Graphic and the range starts at frame 2. ADR 0008 counts
    // the playhead from the appearance start, so the first exported frame shows inner 2, not a restart
    // at 0; the backward walk must see the frames before the range.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        startFrame: 3,
        endFrame: 5,
        symbols: [
            { name: "Outer", contents: [["nested:Child"]] },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    const row = String(result)
        .split("\n")
        .find((line) => line.startsWith("I|"));
    const fields = row?.split("|") ?? [];
    assert.equal(fields[5], "2", `first visible inner frame must count from the appearance: ${row}`);
    assert.equal(fields[fields.length - 1], "2,0,1", `playheads continue the appearance: ${row}`);
});

test("production export_lottie JSFL starts a hoisted clip at 0 when the ancestor item changes", async () => {
    // X and Y are two Graphics on the same stage layer and element index (frames 0-1 and 2-3), and
    // both hoist the same clip item. The range starts at Y: Y's appearance must start its playhead at
    // 0 instead of continuing the frames X's placement already showed.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        startFrame: 3,
        endFrame: 4,
        symbols: [
            {
                name: "X",
                stageLayer: 0,
                stageStartFrame: 0,
                stageEndFrame: 1,
                contents: [["nested:Clip"], ["nested:Clip"]],
            },
            {
                name: "Y",
                stageLayer: 0,
                stageStartFrame: 2,
                stageEndFrame: 3,
                contents: [["nested:Clip"], ["nested:Clip"]],
            },
            {
                name: "Clip",
                itemType: "movie clip",
                onStage: false,
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
            },
        ],
    });
    assert.equal(error, undefined);
    const row = String(result)
        .split("\n")
        .find((line) => line.startsWith("I|"));
    const fields = row?.split("|") ?? [];
    assert.equal(fields[5], "0", `Y's hoisted clip starts at inner 0: ${row}`);
    assert.equal(fields[fields.length - 1], "0,1", `Y's playheads restart: ${row}`);
});

test("production export_lottie JSFL splits a hoisted clip row where its ancestor moves on a keyframe", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 6,
        symbols: [
            {
                name: "Outer",
                contents: [["nested:Child"], ["nested:Child"]],
                keyframes: [3],
                keyframeMatrices: { 3: { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 0 } },
            },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // Two runs of the same item keep the layer's slot and never share a frame. The published clip keeps
    // playing through the move, so the second run continues its playhead instead of restarting it.
    assert.match(String(result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|3\|1\|0\|0\|1\|0\|0\|100\|0,1,0$/m);
    assert.match(String(result), /^I\|1\|Child\|Child\|movieclip\|1\|3\|6\|1\|0\|0\|1\|40\|0\|100\|1,0,1$/m);
});

test("production export_lottie JSFL keeps a hoisted clip's playhead across an ancestor that moves every frame", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Outer",
                contents: [["nested:Child"]],
                keyframes: [1, 2, 3],
                keyframeMatrices: {
                    1: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 0 },
                    2: { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 0 },
                    3: { a: 1, b: 0, c: 0, d: 1, tx: 30, ty: 0 },
                },
            },
            {
                name: "Child",
                itemType: "movie clip",
                onStage: false,
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
            },
        ],
    });
    assert.equal(error, undefined);
    // One row per ancestor pose, but the playhead keeps counting from the first visible frame.
    const rows = [
        ...String(result).matchAll(
            /^I\|(\d+)\|Child\|Child\|movieclip\|(\d+)\|(\d+)\|(\d+)\|1\|0\|0\|1\|(\d+)\|0\|100\|([\d,]+)$/gm,
        ),
    ].map((match) => [Number(match[1]), Number(match[3]), Number(match[5]), Number(match[4]), match[6]]);
    assert.deepEqual(rows, [
        [0, 0, 0, 1, "0"],
        [1, 1, 10, 2, "1"],
        [2, 2, 20, 3, "2"],
        [3, 3, 30, 4, "3"],
    ]);
});

test("production export_lottie JSFL falls back to flattening a hoisted clip whose composed matrix has shear", async () => {
    // A 45-degree child below a non-uniform scale produces a sheared composed matrix, which no Lottie
    // layer transform can express; the clip must flatten and say so instead of disappearing.
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "Outer",
                matrix: { a: 2, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                contents: [["nested:Child"], ["nested:Child"]],
                childMatrix: {
                    a: Math.cos(Math.PI / 4),
                    b: Math.sin(Math.PI / 4),
                    c: -Math.sin(Math.PI / 4),
                    d: Math.cos(Math.PI / 4),
                    tx: 0,
                    ty: 0,
                },
            },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /^I\|[^|]*\|Child\|/m);
    assert.match(String(result), /^D\|0\|Inner\|nested-movieclip\|/m);
    assert.ok(firstXs(result).length > 0, "the flattened clip still draws its contours");
});

/**
 * Hoists a clip below an ancestor of one frame length.
 * @param length Frame count under test.
 * @returns Nothing; assertions throw.
 */
async function runLengthCase(length: number) {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Outer", contents: Array.from({ length }, () => ["nested:Child"]) },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|[^|]*\|Child\|/m);
    assert.doesNotMatch(String(result), /^D\|[^|]*\|Outer\|nested-movieclip\|/m);
    assert.deepEqual(stageLayerNames(result), ["Child", "Outer"]);
}

for (const length of [240, 241, 1000]) {
    test(`production export_lottie JSFL hoists a clip below a ${length}-frame ancestor`, () => runLengthCase(length));
}

test("production export_lottie JSFL keeps a hoisted clip's slot inside its ancestor layer", async () => {
    const child = { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] };
    // A raw-shape layer below the ancestor layer: the clip's slot must stay inside the ancestor band.
    const shapeBelow = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"]] },
            { name: "Other", contents: [["shape"], ["shape"]], shapeFrames: [0, 1] },
            child,
        ],
    });
    assert.equal(shapeBelow.error, undefined);
    assert.deepEqual(stageLayerNames(shapeBelow.result), ["Child", "Outer", "Rectangle"]);
    // A raw-shape layer above the ancestor layer keeps its place in front.
    const shapeAbove = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Other", contents: [["shape"], ["shape"]], shapeFrames: [0, 1] },
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"]] },
            child,
        ],
    });
    assert.equal(shapeAbove.error, undefined);
    assert.deepEqual(stageLayerNames(shapeAbove.result), ["Rectangle", "Child", "Outer"]);
    // Two Graphic ancestors on two layers each keep their own clip inside their band.
    const twoAncestors = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "OuterA", contents: [["nested:ChildA"], ["nested:ChildA"]] },
            { name: "OuterB", stageLayer: 1, contents: [["nested:ChildB"], ["nested:ChildB"]] },
            { name: "ChildA", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "ChildB", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(twoAncestors.error, undefined);
    assert.deepEqual(stageLayerNames(twoAncestors.result), ["ChildA", "OuterA", "ChildB", "OuterB"]);
});

test("production export_lottie JSFL keeps a clip that first appears later in front of an earlier one", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Outer", contents: [["nested:Second"], ["nested:Second", "nested:First"]] },
            { name: "First", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "Second", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // First only appears on frame 1, where it is the front element (element 1), so its slot must stay in
    // front of Second even on frame 0, where Second sits behind First's placeholder.
    assert.match(String(result), /^I\|0\|First\|First\|movieclip\|0\|1\|2\|/m);
    assert.match(String(result), /^I\|1\|Second\|Second\|movieclip\|0\|0\|2\|/m);
    assert.deepEqual(stageLayerNames(result), ["First", "Second", "Outer"]);
});

test("production export_lottie JSFL falls back to flattening hoisted clips whose layer slot drifts", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            // Sheared, so it cannot take a row: its flattened shape count changes 1 -> 2 across frames,
            // which shifts the slots of the next layer's hoisted clips on every retry.
            {
                name: "Shift",
                matrix: { a: 1, b: 0, c: 0.5, d: 1, tx: 0, ty: 0 },
                contents: [["nested:Leaf"], ["nested:Leaf", "nested:Leaf"]],
            },
            {
                name: "Outer",
                stageLayer: 1,
                contents: [
                    ["nested:First", "nested:Second", "nested:Third"],
                    ["nested:First", "nested:Second", "nested:Third"],
                ],
            },
            { name: "Leaf", onStage: false, contents: [["shape"]] },
            { name: "First", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "Second", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "Third", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    // Three clips drift once each; the retry must converge on the flatten instead of throwing.
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /^I\|[^|]*\|(First|Second|Third)\|/m);
    assert.match(String(result), /nested-movieclip/);
});

test("production export_lottie JSFL gives two placements of one clip their own slots", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "Outer",
                contents: [
                    ["nested:Child", "nested:Child"],
                    ["nested:Child", "nested:Child"],
                ],
            },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    const slots = [...String(result).matchAll(/^I\|(\d+)\|Child\|/gm)].map((match) => Number(match[1]));
    assert.deepEqual(slots.sort(), [0, 1]);
});

test("production export_lottie JSFL ends a hoisted clip row where its ancestor holds another element", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"], ["shape"], ["shape"]] },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|2\|1\|0\|0\|1\|0\|0\|100\|0,1$/m);
    // The ancestor's own raw shapes stay in its definition.
    assert.deepEqual(
        [...firstXs(result)].sort((left, right) => left - right),
        [10, 20, 30, 40],
    );
});

test("production export_lottie JSFL gives each hoisted clip of one layer its own sibling slot", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [
            {
                name: "Outer",
                contents: [
                    ["nested:First", "nested:Second"],
                    ["nested:First", "nested:Second"],
                    ["nested:First", "nested:Second"],
                ],
            },
            { name: "First", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
            { name: "Second", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // Slots sit beyond the layer's own siblings (the Graphic is slot 0), and the front clip takes the
    // lower slot so its stacking stays stable.
    const slots = [...String(result).matchAll(/^I\|(\d+)\|(First|Second|Outer)\|/gm)].map(
        (match) => `${match[2]}:${match[1]}`,
    );
    assert.deepEqual(slots.sort(), ["First:1", "Outer:2", "Second:0"]);
});

test("production export_lottie JSFL composes every Graphic ancestor into a hoisted clip's matrix", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            {
                name: "Outer",
                matrix: { a: 2, b: 0, c: 0, d: 2, tx: 10, ty: 20 },
                contents: [["nested:Middle"], ["nested:Middle"]],
            },
            {
                name: "Middle",
                onStage: false,
                contents: [["nested:Child"], ["nested:Child"]],
                childMatrix: { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 7 },
            },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // Outer scales by 2 at (10,20); Middle's offset (5,7) is therefore scaled too: (20,34).
    assert.match(String(result), /^I\|0\|Child\|Child\|movieclip\|0\|0\|2\|2\|0\|0\|2\|20\|34\|100\|0,1$/m);
});

test("production export_lottie JSFL keeps a clip flattened when its Graphic also sits below a MovieClip", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 2,
        symbols: [
            { name: "Outer", contents: [["nested:Child"], ["nested:Child"]] },
            { name: "Holder", itemType: "movie clip", stageLayer: 1, contents: [["nested:Outer"], ["nested:Outer"]] },
            { name: "Child", itemType: "movie clip", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    // One shared Graphic definition also renders below a MovieClip, so it cannot drop the clip: the clip
    // stays flattened everywhere and says its inner frame will not follow.
    assert.doesNotMatch(String(result), /^I\|[^|]*\|Child\|/m);
    assert.match(String(result), /^D\|0\|Inner\|nested-movieclip\|/m);
});

test("production export_lottie JSFL diagnoses a MovieClip that stays flattened below a MovieClip", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Outer",
                itemType: "movie clip",
                contents: [["nested:Middle"], ["nested:Middle"], ["nested:Middle"]],
            },
            { name: "Middle", itemType: "movie clip", onStage: false, contents: [["nested:Leaf"]] },
            { name: "Leaf", onStage: false, contents: [["shape"], ["shape"]] },
        ],
    });
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /^I\|[^|]*\|Middle\|/m);
    assert.match(String(result), /^D\|0\|Inner\|nested-movieclip\|/m);
    assert.match(String(result), /^D\|2\|Inner\|nested-movieclip\|/m);
});
