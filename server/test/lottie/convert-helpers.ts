import assert from "node:assert/strict";
import { convert } from "../../src/tools/lottie/convert.js";
import type {
    LottieAnimatedTransform,
    LottieContour,
    LottieGroup,
    LottieItem,
    LottieStaticTransform,
} from "../../src/tools/lottie/model.js";

export const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|3|0|2";

/**
 * Verifies every animated Lottie property has ordered interpolation keys.
 * @param value Lottie value tree.
 */
export function assertAnimatedKeys(value: unknown): void {
    if (Array.isArray(value)) {
        value.forEach(assertAnimatedKeys);
    } else if (value && typeof value === "object") {
        const property = value as { a?: unknown; k?: unknown };
        if (property.a === 1) {
            if (!Array.isArray(property.k)) {
                throw new Error("animated property keys must be an array");
            }
            const keys = property.k as { t: number }[];
            assert.ok(keys.length >= 2, "animated property must have at least two keys");
            assert.ok(
                keys.every((key, index) => index === 0 || keys[index - 1].t < key.t),
                "animated property key times must ascend",
            );
        }
        Object.values(value).forEach(assertAnimatedKeys);
    }
}

/**
 * Converts extraction and validates all emitted animated properties.
 * @param extraction Wire-format extraction.
 * @returns Converted Lottie animation.
 */
export function checkedConvert(extraction: string) {
    const result = convert(extraction);
    assertAnimatedKeys(result.animation);
    return result;
}

/**
 * Creates a delimited shape record.
 * @param frame Zero-based frame.
 * @param fill Fill color.
 * @param points Encoded contour coordinates.
 * @returns Extraction record.
 */
export const rectangle = (frame: number, fill = "16711680", points = "0,0;10,0;10,10;0,10") =>
    `S|${frame}|0|Layer|${fill}|1|${points}`;

/**
 * Converts selected records using a standard metadata header.
 * @param rows Extraction records.
 * @returns Converted animation data and diagnostics.
 */
export const animation = (rows: string[]) => {
    return checkedConvert([meta, ...rows].join("\n"));
};

/**
 * Reads the static group transform that closes a wrapped shape layer.
 * @param layer Lottie layer.
 * @param layer.shapes Layer shape items.
 * @returns The static transform, if any.
 */
export function shapeTransform(layer: { shapes?: LottieItem[] }) {
    return shapeItems(layer).find((item): item is LottieStaticTransform => item.ty === "tr");
}

/**
 * Reads drawable items from the emitted shape group, or legacy top-level shapes.
 * @param layer Lottie layer.
 * @param layer.shapes Layer shape items.
 * @returns Shape items without changing their structure.
 */
// biome-ignore lint/suspicious/noExplicitAny: callers read parsed JSON layers and typed layers alike.
export function shapeItems(layer: { shapes?: any[] }): any[] {
    const only = layer.shapes?.length === 1 ? layer.shapes[0] : undefined;
    return only?.ty === "gr" ? only.it : (layer.shapes ?? []);
}

/**
 * Reads the first layer's contour keys, requiring the contour to exist.
 * @param result Lottie conversion result.
 * @returns Contour keys.
 */
export function contourKeys(result: ReturnType<typeof convert>) {
    const contour = shapeItems(result.animation.layers[0]).find((item): item is LottieContour => item.ty === "sh");
    assert.ok(contour?.ks);
    assert.ok(Array.isArray(contour.ks.k));
    return contour.ks.k;
}

/**
 * Reads the first layer's animated group transform channels, requiring a grouped slot.
 * @param result Lottie conversion result.
 * @returns Position, scale, and rotation keys.
 */
export function groupedTransformKeys(result: ReturnType<typeof convert>) {
    const group = result.animation.layers[0].shapes?.find((item): item is LottieGroup => item.ty === "gr");
    assert.ok(group);
    const transform = group.it.find((item): item is LottieAnimatedTransform => item.ty === "tr" && item.p.a === 1);
    assert.ok(transform);
    return { position: transform.p.k, scale: transform.s.k, rotation: transform.r.k };
}

/**
 * Converts records over a ten-frame timeline.
 * @param rows Extraction records after the metadata row.
 * @returns Converted animation.
 */
export const spanAnimation = (rows: string[]) =>
    checkedConvert([`META|/tmp/movie.fla|movie.fla|24|550|400|10|0|9`, ...rows].join("\n"));

/**
 * Samples transform keys like lottie-web 5.13: a segment ends at the next keyframe's `s` (its `e`
 * is only a fallback), `h: 1` holds `s`, and these test spans use ease 0, so progress is linear.
 * @param keys Transform keyframes.
 * @param frame Frame to sample.
 * @returns Channel values at the frame.
 */
export function sampleTransform(keys: { t: number; s: number[]; h?: number }[], frame: number) {
    let index = 0;
    while (index < keys.length - 1 && keys[index + 1].t <= frame) {
        index += 1;
    }
    const key = keys[index];
    if (key.h === 1 || index === keys.length - 1) {
        return key.s;
    }
    const next = keys[index + 1];
    const progress = (frame - key.t) / (next.t - key.t);
    return key.s.map((value, channel) => value + (next.s[channel] - value) * progress);
}

/**
 * Converts a symbol frame to the seconds a Lottie time remap stores (meta frame rate 24).
 * @param frame Symbol-local frame.
 * @returns Time-remap value in seconds.
 */
export const seconds = (frame: number) => (frame + 0.001) / 24;
