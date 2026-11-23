// Band measurement for the MovieClip captures: clutter is one row range at a time.
import assert from "node:assert/strict";

import { MOVIECLIP_FRAME_RATE } from "./assertions-fixtures.mjs";

/**
 * Measures the mean RGB colour of one rectangular region, composited over white.
 * @param png Decoded image.
 * @param region Row band and column bounds.
 * @param region.top First row.
 * @param region.bottom Row after the band.
 * @param region.left First column.
 * @param region.right Column after the region.
 * @returns Mean red, green and blue values.
 */
function measureRegionColor(png, { top, bottom, left, right }) {
    let red = 0;
    let green = 0;
    let blue = 0;
    let count = 0;
    for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
            const offset = (y * png.width + x) * 4;
            const alpha = png.data[offset + 3] / 255;
            red += png.data[offset] * alpha + 255 * (1 - alpha);
            green += png.data[offset + 1] * alpha + 255 * (1 - alpha);
            blue += png.data[offset + 2] * alpha + 255 * (1 - alpha);
            count++;
        }
    }
    return { red: red / count, green: green / count, blue: blue / count };
}

/** Compares two measured centroids within the capture's one-pixel roundoff.
 * @param left First centroid.
 * @param right Second centroid.
 * @param message Failure message.
 * @returns Nothing.
 */
function sameCenter(left, right, message) {
    assert.ok(Math.abs(left - right) <= 0.5, `${message}: ${left} vs ${right}`);
}

/**
 * Reads one exported layer's time-remap start as a local frame.
 * @param layer Exported root layer, or undefined when the animation has no such layer.
 * @returns Local frame, or null when the layer has no time remap.
 */
function remapStart(layer) {
    const keys = layer?.tm?.k;
    if (Array.isArray(keys)) {
        return Math.round(keys[0].s[0] * MOVIECLIP_FRAME_RATE);
    }
    return typeof keys === "number" ? Math.round(keys * MOVIECLIP_FRAME_RATE) : null;
}

/** Measures one band's dark-ink coverage and centroid, using the darkest channel so red, green and
 * blue frames all read as ink (measureInk in the tween runner weights the red channel only).
 * @param png Decoded image.
 * @param top First row of the band.
 * @param bottom Row after the band.
 * @returns Coverage area in pixels and the centroid x, or a null centroid for an empty band.
 */
export function measureBand(png, top, bottom) {
    let area = 0;
    let sumX = 0;
    for (let y = top; y < bottom; y++) {
        for (let x = 0; x < png.width; x++) {
            const offset = (y * png.width + x) * 4;
            const alpha = png.data[offset + 3] / 255;
            const darkest = Math.min(png.data[offset], png.data[offset + 1], png.data[offset + 2]);
            const ink = 1 - (darkest * alpha + 255 * (1 - alpha)) / 255;
            area += ink;
            sumX += ink * (x + 0.5);
        }
    }
    return { area, cx: area > 0 ? sumX / area : null };
}

// The clip draws one 20 px rectangle per inner frame, so consecutive inner frames shift the centroid.
const EDGE_INNER_PITCH = 20;

export { EDGE_INNER_PITCH, measureRegionColor, remapStart, sameCenter };
