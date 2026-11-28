// Offline-checkable assertions for the long (>240 frame) Lottie smoke fixtures (not in CI).
// ADR 0009: a symbol or an export range of any length is supported. The live section calls these on
// real export output; `server/test/lottie/long-smoke-assertions.test.ts` runs them on VM-built JSON.
import assert from "node:assert/strict";

export const LONG_FRAME_COUNT = 300;
export const LONG_SYMBOL_NAME = "lottie_long_symbol";
export const LONG_SYMBOL_LAYER = "smoke_long_symbol";
export const RANGE_TIMELINE_FRAMES = 320;
// 1-based inclusive export range of exactly LONG_FRAME_COUNT frames that starts after frame 1.
export const RANGE_START_FRAME = 11;
export const RANGE_END_FRAME = RANGE_START_FRAME + LONG_FRAME_COUNT - 1;
// Zero-based frames compared against Animate PNGs: around the old 240 cap and at both ends.
export const SYMBOL_SAMPLE_FRAMES = [0, 1, 239, 240, 241, 299];
export const RANGE_SAMPLE_FRAMES = [10, 11, 249, 250, 251, 309];
/** Authored left edge of the long symbol's rectangle.
 * @param frame Zero-based inner frame.
 * @returns Left edge in symbol coordinates.
 */
export function SYMBOL_LEFT(frame) {
    return 10 + frame;
}

/** Authored left edge of the long range's rectangle.
 * @param frame Zero-based stage frame.
 * @returns Left edge in stage coordinates.
 */
export function RANGE_LEFT(frame) {
    return 20 + frame;
}

/** Asserts a long symbol exported as one Instance row over a shared definition.
 * @param exported export_lottie structured result.
 * @param animation Parsed Lottie JSON.
 * @returns Nothing; throws on a mismatch.
 */
export function assertLongSymbolExport(exported, animation) {
    assert.equal(exported.frameCount, LONG_FRAME_COUNT);
    assert.deepEqual(exported.diagnostics, [], "a long symbol exports without diagnostics");
    assert.equal(animation.op - animation.ip, LONG_FRAME_COUNT);
    assert.equal(animation.layers.length, 1, "one stage layer: the Instance row");
    const [layer] = animation.layers;
    assert.equal(layer.ty, 0, "the stage layer is a precomp layer");
    assert.equal(layer.refId, `comp_${LONG_SYMBOL_NAME}`);
    assert.equal(layer.nm, LONG_SYMBOL_NAME);
    assert.equal(animation.assets.length, 1, "one shared definition");
    const asset = animation.assets.find(({ id }) => id === layer.refId);
    assert.ok(asset, "the precomp asset exists");
    assert.ok(asset.layers.length >= 1 && asset.layers.every(({ ty }) => ty === 4), "definition holds shape layers");
    assert.equal(
        Math.max(...asset.layers.map(({ op }) => op)),
        LONG_FRAME_COUNT,
        "the definition keeps all its inner frames",
    );
}

/** Asserts the same symbol, forced to flatten by a shear, exports as shape layers with no precomp.
 * @param exported export_lottie structured result.
 * @param animation Parsed Lottie JSON.
 * @returns Nothing; throws on a mismatch.
 */
export function assertFlattenedSymbolExport(exported, animation) {
    assert.equal(exported.frameCount, LONG_FRAME_COUNT);
    assert.equal(animation.op - animation.ip, LONG_FRAME_COUNT);
    assert.ok(!(animation.assets?.length > 0), "a flattened symbol has no precomp asset");
    assert.ok(animation.layers.length >= 1 && animation.layers.every(({ ty }) => ty === 4));
}

/** Asserts a range export of LONG_FRAME_COUNT raw-shape frames.
 * @param exported export_lottie structured result.
 * @param animation Parsed Lottie JSON.
 * @param frameCount Expected exported frame count.
 * @returns Nothing; throws on a mismatch.
 */
export function assertLongRangeExport(exported, animation, frameCount) {
    assert.equal(exported.frameCount, frameCount);
    assert.deepEqual(exported.diagnostics, [], "a long range exports without diagnostics");
    assert.equal(animation.op - animation.ip, frameCount);
    assert.equal(animation.layers.length, 1, "one raw-shape layer");
    assert.equal(animation.layers[0].ty, 4);
    const path = animation.layers[0].shapes?.[0]?.it?.find(({ ty }) => ty === "sh") ?? animation.layers[0].shapes?.[0];
    const keys = path?.ks?.k;
    assert.ok(Array.isArray(keys) && keys.length >= frameCount, `one path key per frame, got ${keys?.length}`);
}

/** Checks the per-frame readback rows a builder returned before any export is trusted.
 * @param rows Parsed `{frame, startFrame, left}` rows.
 * @param frameCount Expected number of rows.
 * @param expectedLeft Authored left edge for a frame.
 * @param label Description for failure messages.
 * @returns Nothing; throws on a mismatch.
 */
export function assertFixtureReadback(rows, frameCount, expectedLeft, label) {
    assert.equal(rows.length, frameCount, `${label}: frame count readback`);
    rows.forEach((row, frame) => {
        assert.equal(row.frame, frame, `${label}: row order`);
        assert.equal(row.startFrame, frame, `${label}: frame ${frame} is its own keyframe`);
        // Animate may quantize coordinates; the tolerance is wide enough for that, narrow enough to catch a wrong frame.
        assert.ok(
            Math.abs(row.left - expectedLeft(frame)) <= 0.5,
            `${label}: frame ${frame} left ${row.left} differs from authored ${expectedLeft(frame)}`,
        );
    });
}
