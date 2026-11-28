import assert from "node:assert/strict";
import { test } from "node:test";
import { assertEndSwapMoveCurve, readMovePositions } from "../../verification/smoke/lib/lottie/tween/assertions.mjs";
import { TWEEN_FIXTURES } from "../../verification/smoke/lib/lottie/tween/fixtures.mjs";
import { animationOf, rotation, runGroupExport } from "./group-helpers.js";

const SPAN = 10;
const EASE = 50;
const MOVE = { dx: 300, dy: 30 };
const region = {
    layer: "smoke_alpha_end_swap_move",
    top: 140,
    bottom: 210,
    type: "motion",
    reason: "group",
    endSwapMoveCurve: { ease: EASE, spanFrames: SPAN },
};
const positions = { startX: 40, startY: 155, endX: 340, endY: 185 };

/**
 * Exports a moving, eased 0..10 end-swap MovieClip span with Animate-style converted matrices.
 * @param ease Authored Classic ease the converted frames follow.
 * @returns The exported Lottie animation.
 */
async function exportMovingEndSwap(ease = EASE) {
    const k = ease / 100;
    const matrices = Array.from({ length: SPAN + 1 }, (_, frame) => {
        const t = frame / SPAN;
        const eased = t + k * t * (1 - t);
        return rotation(0, Math.round(MOVE.dx * eased * 10000) / 10000, Math.round(MOVE.dy * eased * 10000) / 10000);
    });
    const run = await runGroupExport({
        symbols: [
            { name: "EndA", itemType: "movie clip", symbolType: "movie clip", contents: [["shape"], ["shape"]] },
            { name: "EndB", onStage: false, itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]] },
        ],
        parentFrameCount: SPAN + 1,
        tweenSpan: {
            start: 0,
            end: SPAN,
            ease,
            startColorMode: "alpha",
            startColorAlphaPercent: 100,
            endColorMode: "alpha",
            endColorAlphaPercent: 40,
            convertedAlphaPercents: [100, 91, 83, 75, 67, 60, 54, 49, 45, 43, 40],
            endLibraryItem: "EndB",
            matrices,
        },
    });
    assert.equal(run.error, undefined, String(run.error));
    return animationOf(run.result);
}

test("the end-swap move assertion accepts the exporter's re-fitted position ease", async () => {
    assertEndSwapMoveCurve(await exportMovingEndSwap(), region, positions);
});

test("the end-swap move assertion rejects a wrong ease, move or missing readback", async () => {
    const animation = await exportMovingEndSwap();
    // A different authored ease changes the re-fitted handles, so the 50 expectation fails.
    assert.throws(() =>
        assertEndSwapMoveCurve(animation, { ...region, endSwapMoveCurve: { ease: 20, spanFrames: SPAN } }, positions),
    );
    // The span length is part of the re-fit rule.
    assert.throws(() =>
        assertEndSwapMoveCurve(animation, { ...region, endSwapMoveCurve: { ease: EASE, spanFrames: 8 } }, positions),
    );
    assert.throws(() => assertEndSwapMoveCurve(animation, region, { ...positions, endX: positions.endX + 20 }));
    assert.throws(() => assertEndSwapMoveCurve(animation, region, undefined));
    // A band that does not move exports no moving instance row.
    const still = await runGroupExport({
        symbols: [{ name: "EndA", itemType: "movie clip", contents: [["shape"], ["shape"]] }],
        parentFrameCount: 2,
    });
    assert.throws(() => assertEndSwapMoveCurve(animationOf(still.result), region, positions));
});

test("the end-swap move readback columns come from the tween row after the single-ease column", () => {
    const row = ["tween", "smoke_alpha_end_swap_move", ...Array(16).fill("x"), "40", "155", "340", "185"].join("\t");
    assert.deepEqual(readMovePositions(row, "smoke_alpha_end_swap_move"), positions);
    assert.equal(readMovePositions(row, "other"), undefined);
    assert.equal(readMovePositions("tween\tsmoke_alpha_end_swap_move\tx", "smoke_alpha_end_swap_move"), undefined);
});

test("the alpha-end-swap fixture's moving band keeps a unique alpha and a band of its own", () => {
    const fixture = TWEEN_FIXTURES["alpha-end-swap"];
    const lastAlphas = fixture.regions.map(({ alphaKeyAt }) => alphaKeyAt?.find(({ frame }) => frame === 9)?.value);
    assert.deepEqual(lastAlphas, [32, 29, 43], "each band's frame-9 opacity is unique");
    const bands = fixture.regions.map(({ top, bottom }) => [top, bottom]);
    assert.deepEqual(bands, [
        [0, 70],
        [70, 140],
        [140, 210],
    ]);
    const moving = fixture.specs.find(({ layer }) => layer === region.layer);
    assert.deepEqual(
        moving?.keys?.map(({ dx, dy }) => [dx, dy]),
        [[MOVE.dx, MOVE.dy]],
    );
    assert.ok(fixture.stageHeight >= 210, "the stage holds the third band");
    assert.equal(
        fixture.regions.find(({ layer }) => layer === region.layer)?.endSwapMoveCurve?.ease,
        moving?.spans?.[0].ease,
    );
});
