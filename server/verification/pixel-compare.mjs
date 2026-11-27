// Pixel comparison for real-Animate probes: Animate's authoring PNG (alpha kept) against a rendered PNG.
// Both images may carry alpha; the difference composites each over white, the band logic keeps each alpha.
// Probes feed PNG-shaped objects ({ width, height, data: RGBA bytes }); nothing here touches Animate.

/** Provisional tolerance shared by the three-stop Reflect probes. */
export const DEFAULT_TOLERANCE = { mean: 4, p99: 16, max: 64, fractionOver32: 0.005 };
/** The outline band (about 3px wide: ~8% of a tight box around a 260x100 rotated rectangle) may cover at most this share of a region, so excluding it cannot hide a real defect. */
export const MAX_BAND_FRACTION = 0.15;
/** Each region lists its `WORST_COUNT` largest differences above `WORST_FLOOR`, so a failure can be located without an ad-hoc script. */
const WORST_COUNT = 10;
const WORST_FLOOR = 32;

/**
 * Tells whether a pixel's alpha differs from any 4-neighbour.
 * @param image PNG-shaped object.
 * @param x Pixel column.
 * @param y Pixel row.
 * @returns True when a neighbour has another alpha.
 */
function hasAlphaStep(image, x, y) {
    const { width, height, data } = image;
    const alpha = data[(y * width + x) * 4 + 3];
    return [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
    ].some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return nx >= 0 && ny >= 0 && nx < width && ny < height && data[(ny * width + nx) * 4 + 3] !== alpha;
    });
}

/**
 * Marks pixels on the expected image's anti-aliased edge: alpha strictly between 0 and 255, dilated by one pixel,
 * plus hard alpha steps when the area has any partial alpha. The rendered image's own partial coverage joins the
 * band in `compareRegions`, not here.
 * @param expected Animate PNG with alpha.
 * @param area Rectangle (right/bottom exclusive) that decides whether hard steps join the band; default whole image.
 * @returns One byte per pixel, 1 inside the band.
 */
export function outlineBand(expected, area) {
    const { width, height, data } = expected;
    const partial = new Uint8Array(width * height);
    for (let i = 0; i < partial.length; i++) {
        const alpha = data[i * 4 + 3];
        partial[i] = alpha > 0 && alpha < 255 ? 1 : 0;
    }
    const band = new Uint8Array(width * height);
    const box = area ?? { left: 0, top: 0, right: width, bottom: height };
    let antialiased = false;
    for (let y = box.top; y < box.bottom && !antialiased; y++) {
        for (let x = box.left; x < box.right; x++) {
            antialiased ||= partial[y * width + x] === 1;
        }
    }
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            // Animate probably quantises edge coverage to quarters (inferred from one 2 degree frame), so on a slanted
            // outline a hard 0/255 step can differ from the exact render by 1/4; only an area that already shows
            // partial alpha gets this ring.
            if (antialiased && !partial[y * width + x] && hasAlphaStep(expected, x, y)) {
                band[y * width + x] = 1;
            }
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
    const metrics = {};
    for (const { label, left, top, right, bottom } of regions) {
        const band = outlineBand(expected, { left, top, right, bottom });
        // dotLottie's rasteriser antialiases each clipped band edge, leaving partial coverage on the shared
        // period-boundary seam where Animate's single shape is opaque (`verification-runs/dotlottie-renderer-20261127T050654Z`);
        // the rendered side's partial alpha is edge coverage, so it joins the band like the expected's own edges.
        const partialActual = new Uint8Array(band.length);
        for (let i = 0; i < partialActual.length; i++) {
            const alpha = actual.data[i * 4 + 3];
            partialActual[i] = alpha > 0 && alpha < 255 ? 1 : 0;
        }
        for (let y = 0; y < actual.height; y++) {
            for (let x = 0; x < actual.width; x++) {
                if (!partialActual[y * actual.width + x]) {
                    continue;
                }
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const nx = x + dx;
                        const ny = y + dy;
                        if (nx >= 0 && ny >= 0 && nx < actual.width && ny < actual.height) {
                            band[ny * actual.width + nx] = 1;
                        }
                    }
                }
            }
        }
        const all = [];
        const interior = [];
        const worst = [];
        for (let y = top + inset; y < bottom - inset; y++) {
            for (let x = left + inset; x < right - inset; x++) {
                const index = (y * expected.width + x) * 4;
                const alpha = expected.data[index + 3] / 255;
                const actualAlpha = actual.data[index + 3] / 255;
                let difference = 0;
                for (let channel = 0; channel < 3; channel++) {
                    const composite = Math.round(expected.data[index + channel] * alpha + 255 * (1 - alpha));
                    const actualComposite = Math.round(
                        actual.data[index + channel] * actualAlpha + 255 * (1 - actualAlpha),
                    );
                    difference = Math.max(difference, Math.abs(composite - actualComposite));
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
