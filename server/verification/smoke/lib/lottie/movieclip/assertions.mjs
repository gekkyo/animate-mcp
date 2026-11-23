// Published-Canvas MovieClip capture and comparison for the Lottie smoke (not in CI).
// Renderer details and the capture method are recorded in docs/animate-quirks.md.
// The entry keeps the import surface; fixtures, band measurement and runs live in assertions-*.mjs.

export { movieClipSummary, runMovieClipComparison, runMovieClipSwitchComparison } from "./assertions-compare.mjs";
export {
    MOVIECLIP_FRAME_COUNT,
    MOVIECLIP_FRAME_RATE,
    MOVIECLIP_HEIGHT,
    MOVIECLIP_TWEEN_BANDS,
    MOVIECLIP_WIDTH,
    SWITCH_FRAME_COUNT,
    SWITCH_HEIGHT,
    SWITCH_RANGE_END,
    SWITCH_RANGE_START,
    SWITCH_WIDTH,
} from "./assertions-fixtures.mjs";
export { measureBand } from "./assertions-measure.mjs";
export { runMovieClipEdgeComparison, runMovieClipTweenSizeComparison } from "./assertions-runs.mjs";
