// @ts-check
// Entry for the mask section of the real-Animate Lottie smoke scenario.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runMaskCopyCase } from "./mask/band-copy.mjs";
import { runMaskHoistedMovieClipCase } from "./mask/band-hoist-mc.mjs";
import { runMaskInstanceCase } from "./mask/band-instance.mjs";
import { runMaskInstanceMultiContourCase } from "./mask/band-instance-multi.mjs";
import { runMaskMovieClipCase } from "./mask/band-movieclip-instance.mjs";
import { runMaskMovingContentCase } from "./mask/band-moving-content.mjs";
import { runMaskMultiContourCase } from "./mask/band-multi-contour.mjs";
import { runMaskMultipleCase } from "./mask/band-multiple.mjs";
import { runMaskShapeTweenCase } from "./mask/band-shape-tween.mjs";
import { runMaskStageMotionCase } from "./mask/band-stage-motion.mjs";
import { runStaticMaskCase } from "./mask/band-static.mjs";
import { runMaskSymbolInstanceCase } from "./mask/band-symbol-instance.mjs";
import { runMaskSymbolInternalCase } from "./mask/band-symbol-internal.mjs";
import { runMaskSymbolTweenCase } from "./mask/band-symbol-tween.mjs";
import { restoreMainDocument } from "./mask/shared.mjs";

/**
 * Runs every mask band.
 * @param {import("./mask/shared.mjs").MaskContext} ctx Shared scenario context.
 * @returns {Promise<void>} Resolves when every mask band is recorded.
 */
export async function runMaskSection(ctx) {
    const maskDir = join(ctx.outputDir, "mask");
    const staticBand = await runStaticMaskCase(ctx);
    await runMaskCopyCase(ctx, maskDir);
    await runMaskShapeTweenCase(ctx, maskDir);
    await runMaskInstanceCase(ctx, maskDir);
    await runMaskStageMotionCase(ctx, maskDir);
    await runMaskHoistedMovieClipCase(ctx, maskDir);
    await runMaskMovingContentCase(ctx, maskDir);
    await runMaskMultipleCase(ctx, maskDir);
    await runMaskMultiContourCase(ctx, maskDir);
    await runMaskSymbolInternalCase(ctx, maskDir);
    await runMaskMovieClipCase(ctx, maskDir);
    await runMaskSymbolInstanceCase(ctx, maskDir);
    await runMaskInstanceMultiContourCase(ctx, maskDir);
    await runMaskInstanceMultiContourCase(ctx, maskDir, "movie clip");
    await runMaskSymbolTweenCase(ctx, maskDir);
    await runMaskSymbolTweenCase(ctx, maskDir, "motion");
    await runMaskSymbolTweenCase(ctx, maskDir, "classic", "movie clip");
    // Later sections export through the active document; leave the main Lottie document active.
    await restoreMainDocument(ctx.runValue, ctx.document?.pathURI);
    await writeFile(join(maskDir, "summary.json"), `${JSON.stringify(staticBand.summary, null, 2)}\n`);
    console.log(staticBand.message);
}

export { assertTweenMovementMatchesReadback } from "./mask/band-copy.mjs";
export {
    assertHoistedMovieClipMaskFramePng,
    assertHoistedMovieClipMaskJson,
    assertHoistedMovieClipMaskReadback,
    buildHoistedMovieClipMaskFixtureCode,
    MASK_HOIST_CLIP_POSE,
    MASK_HOIST_DOCUMENT_NAME,
    MASK_HOIST_FRAMES,
    MASK_HOIST_MASK_POSE,
    MASK_HOIST_MASK_RECT,
    MASK_HOIST_MASKED_RECT,
    MASK_HOIST_PROBES,
    MASK_HOIST_STAGE,
} from "./mask/band-hoist-mc.mjs";
export {
    assertInstanceMaskFramePng,
    assertInstanceMaskJson,
    assertInstanceMaskReadback,
    buildInstanceMaskFixtureCode,
    instanceMaskFixturePoses,
    MASK_INSTANCE_DOCUMENT_NAME,
    MASK_INSTANCE_FRAMES,
    MASK_INSTANCE_SYMBOL_RECT,
    MASK_INSTANCE_TURN_MASKED_RECT,
} from "./mask/band-instance.mjs";
export {
    assertInstanceMultiContourMaskFramePng,
    assertInstanceMultiContourMaskJson,
    assertInstanceMultiContourMaskReadback,
    buildInstanceMultiContourMaskFixtureCode,
    instanceMultiContourMaskPoses,
    MASK_INSTANCE_MULTI_DOCUMENT_NAME,
    MASK_INSTANCE_MULTI_FRAMES,
    MASK_INSTANCE_MULTI_HOLE_RECT,
    MASK_INSTANCE_MULTI_MASKED_RECT,
    MASK_INSTANCE_MULTI_POSE,
    MASK_INSTANCE_MULTI_PROBES,
    MASK_INSTANCE_MULTI_RECT_A,
    MASK_INSTANCE_MULTI_RECT_B,
    MASK_INSTANCE_MULTI_RING_RECT,
    MASK_INSTANCE_MULTI_STAGE,
} from "./mask/band-instance-multi.mjs";
export {
    assertMovieClipMaskJson,
    assertMovieClipMaskReadback,
    buildMovieClipMaskFixtureCode,
    MASK_MC_DOCUMENT_NAME,
    MASK_MC_FRAMES,
    MASK_MC_MASKED_RECT,
    MASK_MC_POSE,
    MASK_MC_SYMBOL_RECT,
    movieClipMaskPoses,
} from "./mask/band-movieclip-instance.mjs";
export {
    assertMovingContentFramePng,
    assertMovingContentMaskJson,
    assertMovingContentMaskReadback,
    buildMovingMaskFixtureCode,
    MASK_MOVING_DOCUMENT_NAME,
    MASK_MOVING_END_X,
    MASK_MOVING_FRAMES,
    MASK_MOVING_MASK_RECT,
    MASK_MOVING_PROBES,
    MASK_MOVING_START_X,
    MASK_MOVING_SYMBOL_RECT,
    movingContentFixturePoses,
} from "./mask/band-moving-content.mjs";
export {
    assertMultiContourMaskFramePng,
    assertMultiContourMaskJson,
    assertMultiContourMaskProbes,
    assertMultiContourMaskReadback,
    buildMultiContourMaskFixtureCode,
    MASK_MULTI_DOCUMENT_NAME,
    MASK_MULTI_FRAMES,
    MASK_MULTI_HOLE_RECT,
    MASK_MULTI_MASKED_RECT,
    MASK_MULTI_PROBES,
    MASK_MULTI_RECT_A,
    MASK_MULTI_RECT_B,
    MASK_MULTI_RING_RECT,
} from "./mask/band-multi-contour.mjs";
export {
    assertMultipleMaskFramePng,
    assertMultipleMaskJson,
    assertMultipleMaskProbes,
    assertMultipleMaskReadback,
    buildMultipleMaskFixtureCode,
    MASK_MULTIPLE_DOCUMENT_NAME,
    MASK_MULTIPLE_FRAMES,
    MASK_MULTIPLE_PROBES,
    MASK_MULTIPLE_STACK,
} from "./mask/band-multiple.mjs";
export {
    assertShapeTweenMaskJson,
    assertShapeTweenMaskPng,
    assertShapeTweenMaskReadback,
    buildShapeTweenMaskFixtureCode,
    MASK_TWEEN_DOCUMENT_NAME,
    MASK_TWEEN_END_POINTS,
    MASK_TWEEN_FRAMES,
    MASK_TWEEN_MASKED_RECT,
    MASK_TWEEN_PROBES,
    MASK_TWEEN_START_RECT,
} from "./mask/band-shape-tween.mjs";
export {
    assertStageMotionMaskFramePng,
    assertStageMotionMaskJson,
    assertStageMotionMaskReadback,
    buildStageMotionMaskFixtureCode,
    MASK_STAGE_MOTION_DOCUMENT_NAME,
    MASK_STAGE_MOTION_END,
    MASK_STAGE_MOTION_FRAMES,
    MASK_STAGE_MOTION_MASK_RECT,
    MASK_STAGE_MOTION_MASKED_RECT,
    MASK_STAGE_MOTION_PROBES,
    MASK_STAGE_MOTION_START,
} from "./mask/band-stage-motion.mjs";
export { assertMaskPixelsPng, MASK_DOCUMENT_NAME } from "./mask/band-static.mjs";
export {
    assertSymbolInstanceMaskJson,
    assertSymbolInstanceMaskReadback,
    buildSymbolInstanceMaskFixtureCode,
    MASK_SYMBOL_INSTANCE_DOCUMENT_NAME,
    MASK_SYMBOL_INSTANCE_FRAMES,
    MASK_SYMBOL_INSTANCE_MASKED_RECT,
    MASK_SYMBOL_INSTANCE_POSE,
    MASK_SYMBOL_INSTANCE_SHAPE,
    MASK_SYMBOL_INSTANCE_STAGE,
    symbolInstanceMaskPoses,
} from "./mask/band-symbol-instance.mjs";
export {
    assertSymbolInternalMaskFramePng,
    assertSymbolInternalMaskJson,
    assertSymbolInternalMaskReadback,
    buildSymbolInternalMaskFixtureCode,
    MASK_SYMBOL_DOCUMENT_NAME,
    MASK_SYMBOL_HOLE_RECT,
    MASK_SYMBOL_MASKED_RECT,
    MASK_SYMBOL_POSE_A,
    MASK_SYMBOL_POSE_B,
    MASK_SYMBOL_PROBES,
    MASK_SYMBOL_RING_RECT,
} from "./mask/band-symbol-internal.mjs";
export {
    assertSymbolTweenMaskJson,
    assertSymbolTweenMaskReadback,
    buildSymbolTweenMaskFixtureCode,
    MASK_MOTION_TWEEN_DOCUMENT_NAME,
    MASK_SYMBOL_TWEEN_CONTENT_MASK_X,
    MASK_SYMBOL_TWEEN_CONTENT_RECT,
    MASK_SYMBOL_TWEEN_CONTENT_X,
    MASK_SYMBOL_TWEEN_DOCUMENT_NAME,
    MASK_SYMBOL_TWEEN_FRAMES,
    MASK_SYMBOL_TWEEN_MASK_X,
    MASK_SYMBOL_TWEEN_MASKED_RECT,
    MASK_SYMBOL_TWEEN_SHAPE,
    MASK_SYMBOL_TWEEN_STAGE,
    symbolTweenMaskPoses,
} from "./mask/band-symbol-tween.mjs";
export {
    assertMaskReadback,
    assertMovieClipMaskFramePng,
    buildStaticMaskFixtureCode,
    MASK_RECT,
    MASKED_RECT,
    movieClipMaskProbes,
} from "./mask/shared.mjs";
