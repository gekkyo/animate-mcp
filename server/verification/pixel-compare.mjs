// Pixel comparison for real-Animate probes: Animate's authoring PNG (alpha kept) against a lottie-web render.
// Probes feed PNG-shaped objects ({ width, height, data: RGBA bytes }); nothing here touches Animate.

/** Provisional tolerance shared by the three-stop Reflect probes. */
export const DEFAULT_TOLERANCE = { mean: 4, p99: 16, max: 64, fractionOver32: 0.005 };
/** The outline band (about 3px wide: ~8% of a tight box around a 260x100 rotated rectangle) may cover at most this share of a region, so excluding it cannot hide a real defect. */
export const MAX_BAND_FRACTION = 0.15;
/** Each region lists its `WORST_COUNT` largest differences above `WORST_FLOOR`, so a failure can be located without an ad-hoc script. */
const WORST_COUNT = 10;
const WORST_FLOOR = 32;

/**
 * Marks pixels on the expected image's anti-aliased edge: alpha strictly between 0 and 255, dilated by one pixel.
 * @param expected Animate PNG with alpha.
 * @returns One byte per pixel, 1 inside the band.
 */
export function outlineBand(expected) {
    const { width, height, data } = expected;
    const partial = new Uint8Array(width * height);
    for (let i = 0; i < partial.length; i++) {
        const alpha = data[i * 4 + 3];
        partial[i] = alpha > 0 && alpha < 255 ? 1 : 0;
    }
    const band = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (!partial[y * width + x]) {
                continue;
            }
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    const nx = x + dx;
                    const ny = y + dy;
                    if (nx >= 0 && ny >= 0 && nx < width && ny < height) {
                        band[ny * width + nx] = 1;
                    }
                }
            }
        }
    }
    return band;
}

/**
 * Summarises sorted-able channel differences against the tolerance.
 * @param differences Max-channel differences, one per pixel.
 * @param tolerance Limits for mean, p99, max and share over 32.
 * @returns Pixel count, statistics and pass flag; an empty set passes with zero statistics.
 */
function summarise(differences, tolerance) {
    if (!differences.length) {
        return { pixels: 0, mean: 0, p99: 0, max: 0, fractionOver32: 0, pass: true };
    }
    differences.sort((a, b) => a - b);
    const mean = differences.reduce((a, b) => a + b, 0) / differences.length;
    const p99 = differences[Math.floor(differences.length * 0.99)];
    const max = differences.at(-1);
    const fractionOver32 = differences.filter((value) => value > 32).length / differences.length;
    return {
        pixels: differences.length,
        mean,
        p99,
        max,
        fractionOver32,
        pass:
            mean <= tolerance.mean &&
            p99 <= tolerance.p99 &&
            max <= tolerance.max &&
            fractionOver32 <= tolerance.fractionOver32,
    };
}

/**
 * Compares expected (alpha, composited on white) with actual over rectangular regions.
 * Each region reports `full` (every pixel, informational) and `interior` (outline band excluded).
 * `pass` follows `interior` and also requires the band to stay within MAX_BAND_FRACTION.
 * @param expected Animate PNG.
 * @param actual Rendered PNG of the same size.
 * @param regions `{label, left, top, right, bottom}` rectangles (right/bottom exclusive).
 * @param options Comparison options.
 * @param options.tolerance Limits for mean, p99, max and share over 32.
 * @param options.inset Pixels trimmed from each region edge.
 * @returns Metrics keyed by region label.
 */
export function compareRegions(expected, actual, regions, { tolerance = DEFAULT_TOLERANCE, inset = 3 } = {}) {
    if (expected.width !== actual.width || expected.height !== actual.height) {
        throw new Error(`Image sizes differ: ${expected.width}x${expected.height} vs ${actual.width}x${actual.height}`);
    }
    const band = outlineBand(expected);
    const metrics = {};
    for (const { label, left, top, right, bottom } of regions) {
        const all = [];
        const interior = [];
        const worst = [];
        for (let y = top + inset; y < bottom - inset; y++) {
            for (let x = left + inset; x < right - inset; x++) {
                const index = (y * expected.width + x) * 4;
                const alpha = expected.data[index + 3] / 255;
                let difference = 0;
                for (let channel = 0; channel < 3; channel++) {
                    const composite = Math.round(expected.data[index + channel] * alpha + 255 * (1 - alpha));
                    difference = Math.max(difference, Math.abs(composite - actual.data[index + channel]));
                }
                all.push(difference);
                const inBand = band[y * expected.width + x] === 1;
                if (!inBand) {
                    interior.push(difference);
                }
                if (difference > WORST_FLOOR) {
                    worst.push({ x, y, difference, inBand });
                }
            }
        }
        worst.sort((a, b) => b.difference - a.difference);
        worst.length = Math.min(worst.length, WORST_COUNT);
        const bandFraction = all.length ? (all.length - interior.length) / all.length : 0;
        const inner = summarise(interior, tolerance);
        metrics[label] = {
            ...inner,
            bandFraction,
            full: summarise(all, tolerance),
            worst,
            pass: inner.pass && bandFraction <= MAX_BAND_FRACTION,
        };
    }
    return metrics;
}
