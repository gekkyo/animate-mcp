// Values shared by the tween fixture data modules: the frame count and their expected diagnostics.

// Sample ten Classic/Shape span frames and their terminal keyframe, plus eleven Motion frames.
export const TWEEN_FRAME_COUNT = 11;

/**
 * Builds expected baked diagnostics for consecutive zero-based frame indices.
 * @param frames Zero-based frame indices.
 * @param reason Base diagnostic reason.
 * @param detail Optional exact ";detail" suffix.
 * @returns Expected diagnostic entries.
 */
const expectedBaked = (frames, reason, detail) =>
    frames.map((frame) => ({ frame, reason, ...(detail === undefined ? {} : { detail }) }));
/**
 * Builds expected color-effect diagnostics, which carry no reason.
 * @param frames Zero-based frame indices.
 * @returns Expected diagnostic entries.
 */
const expectedColorEffect = (frames) => frames.map((frame) => ({ frame, kind: "color-effect", reason: "" }));

export { expectedBaked, expectedColorEffect };
