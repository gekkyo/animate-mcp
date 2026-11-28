/**
 * Builds Lottie properties (path, fill, stroke, opacity and transform keys) from wire records.
 * The functions are pure: they read `protocol` types and return `model` structures, never a `convert` layer.
 */

import {
    type LottieAnimatedTransform,
    type LottieGradientPaint,
    type LottieGroup,
    type LottieItem,
    type LottieKey,
    type LottieOpacity,
    type LottiePath,
    type LottieStaticTransform,
    TWEEN_POSITION_TOLERANCE,
    TWEEN_ROTATION_TOLERANCE,
    TWEEN_SCALE_TOLERANCE,
} from "./model.js";
import type {
    EaseSpan,
    ExportFrame,
    ExportGradient,
    ExportGradientStop,
    ExportShape,
    GroupSpan,
    InstanceMatrix,
    LayerOpacity,
    LayerOpacityCurve,
    MotionTransformCurve,
} from "./protocol.js";

/**
 * Checks that exported vertices and tangents follow the same curve without a style or topology change.
 * @param frames Shapes in the candidate slot for the whole export.
 * @param span Candidate easing span.
 * @returns True when the per-frame output can be represented by the endpoints.
 */
export function fitsEase(frames: readonly (ExportShape | undefined)[], span: EaseSpan): boolean {
    const { start, end, ease } = span;
    const first = frames[start];
    const last = frames[end];
    if (!first || !last) {
        return false;
    }
    for (let frame = start; frame <= end; frame++) {
        const shape = frames[frame];
        if (
            !shape ||
            shape.layer !== first.layer ||
            shape.closed !== first.closed ||
            shape.stroke ||
            shape.alpha !== first.alpha ||
            String(shape.color) !== String(first.color)
        ) {
            return false;
        }
        const t = (frame - start) / (end - start);
        const p = t + (ease / 100) * t * (1 - t);
        for (const field of ["vertices", "inTangents", "outTangents"] as const) {
            const from = first[field],
                to = last[field];
            // Ticket tolerance: position 0.5 px, scale 1 %.
            if (
                shape[field].length !== from.length ||
                to.length !== from.length ||
                shape[field].some(
                    ([x, y], n) =>
                        Math.hypot(
                            x - (from[n][0] + p * (to[n][0] - from[n][0])),
                            y - (from[n][1] + p * (to[n][1] - from[n][1])),
                        ) > TWEEN_POSITION_TOLERANCE,
                )
            ) {
                return false;
            }
        }
    }
    return true;
}

/**
 * Returns the outgoing Bézier control point for a numeric Classic ease.
 * @param ease Numeric ease from -100 to 100.
 * @returns Lottie outgoing control point.
 */
export const easeOut = (ease: number) => ({ x: 1 / 3, y: (1 + ease / 100) / 3 });

/**
 * Returns the incoming Bézier control point for a numeric Classic ease.
 * @param ease Numeric ease from -100 to 100.
 * @returns Lottie incoming control point.
 */
export const easeIn = (ease: number) => ({ x: 2 / 3, y: (2 + ease / 100) / 3 });

/**
 * Builds held keyframes plus the terminal key at the exclusive end frame.
 * @param frames Frame values.
 * @param pick Serialized value for one frame.
 * @param fallback Terminal value when the final frame is absent.
 * @returns Hold keyframes.
 */
export function holdKeys<T>(
    frames: readonly (T | undefined)[],
    pick: (frame: T | undefined, index: number) => number[],
    fallback: number[],
): { t: number; s: number[]; h?: number }[] {
    const keys: { t: number; s: number[]; h?: number }[] = frames.map((frame, index) => ({
        t: index,
        s: pick(frame, index),
        h: 1,
    }));
    const lastFrame = frames.at(-1);
    keys.push({ t: frames.length, s: lastFrame === undefined ? fallback : pick(lastFrame, frames.length - 1) });
    return keys;
}

/**
 * Pads a path to a consistent vertex count without changing its rendered contour.
 * @param frame Extracted shape for one keyframe.
 * @param vertexCount Required path vertex count.
 * @returns Lottie shape path with padded vertices and tangents.
 */
export function pathShape(frame: ExportShape, vertexCount: number): LottiePath {
    const vertices = frame.vertices.map((vertex) => [...vertex] as [number, number]);
    const inTangents = frame.inTangents.map((tangent) => [...tangent] as [number, number]);
    const outTangents = frame.outTangents.map((tangent) => [...tangent] as [number, number]);
    const lastVertex = vertices.at(-1);
    const lastOutTangent = outTangents.at(-1);
    if (!lastVertex || !lastOutTangent) {
        throw new Error("Cannot pad an empty Lottie path.");
    }
    while (vertices.length < vertexCount) {
        outTangents[outTangents.length - 1] = [0, 0];
        vertices.push([...lastVertex]);
        inTangents.push([0, 0]);
        outTangents.push(vertices.length === vertexCount ? [...lastOutTangent] : [0, 0]);
    }
    return { c: frame.closed, v: vertices, i: inTangents, o: outTangents };
}

/**
 * Builds one layer's opacity property from its flattened alpha rows and Motion alpha curves.
 * An `O` row exists only while the layer's alpha is below 100, so a frame that has a shape row
 * (`S`) but no `O` row is fully opaque; frames without a shape row (inside a compact ease or a
 * group span) keep the previous value. A curve replaces the hold keys inside its span and leaves
 * the sparse values outside it alone.
 * @param rows Alpha rows of the whole scope.
 * @param curves Motion alpha curves of the whole scope.
 * @param slot Sibling slot the layer occupies.
 * @param frames Scope frames, used to tell shape frames from compact/group span frames.
 * @param frameCount Scope frame count.
 * @returns Static opacity, hold keys, or curve keys.
 */
export function opacityProperty(
    rows: LayerOpacity[],
    curves: LayerOpacityCurve[],
    slot: number,
    frames: ExportFrame[],
    frameCount: number,
): LottieOpacity {
    const byFrame = new Map(rows.filter((row) => row.slot === slot).map((row) => [row.frame, row.alpha]));
    const slotCurves = curves.filter((entry) => entry.slot === slot).sort((a, b) => a.start - b.start);
    const keys: OpacityKey[] = [];
    let terminal = 100;
    let frame = 0;
    let curveIndex = 0;
    while (frame < frameCount) {
        const curve = slotCurves[curveIndex];
        if (curve && frame === curve.start) {
            appendCurveKeys(keys, curve);
            terminal = curve.keys[curve.keys.length - 1].value;
            frame = curve.end + 1;
            curveIndex++;
            continue;
        }
        const row = byFrame.get(frame);
        const hasShape = Object.keys(frames[frame] ?? {}).some((key) => key.startsWith(`${slot}:`));
        let value = terminal;
        if (row !== undefined) {
            value = row;
        } else if (hasShape) {
            value = 100;
        }
        if (frame === 0 || value !== terminal) {
            if (keys.length > 0) {
                keys[keys.length - 1].h = 1;
            }
            keys.push({ t: frame, s: [value], h: 1 });
        }
        terminal = value;
        frame++;
    }
    if (slotCurves.length === 0 && keys.length === 1) {
        return { a: 0, k: keys[0].s[0] };
    }
    return { a: 1, k: keys };
}

/** One animated layer-opacity key. */
type OpacityKey = {
    t: number;
    s: number[];
    e?: number[];
    h?: number;
    o?: { x: number; y: number };
    i?: { x: number; y: number };
};

/**
 * Appends one Motion alpha curve's keys, holding from the previous key into the span start.
 * @param keys Key list being built, in frame order.
 * @param curve Motion alpha curve of the slot.
 */
function appendCurveKeys(keys: OpacityKey[], curve: LayerOpacityCurve): void {
    if (keys.length > 0) {
        keys[keys.length - 1].h = 1;
    }
    for (const [index, key] of curve.keys.entries()) {
        const next = curve.keys[index + 1];
        if (!next) {
            keys.push({ t: key.frame, s: [key.value] });
            break;
        }
        const delta = next.value - key.value;
        if (Math.abs(delta) < 1e-9) {
            keys.push({ t: key.frame, s: [key.value], h: 1 });
            continue;
        }
        const duration = next.frame - key.frame;
        keys.push({
            t: key.frame,
            s: [key.value],
            e: [next.value],
            o: { x: key.nextDelta / duration, y: (key.nextValue - key.value) / delta },
            i: { x: 1 + next.previousDelta / duration, y: (next.previousValue - key.value) / delta },
        });
    }
}

/**
 * Decomposes an instance matrix into Lottie layer transform properties, refusing shear.
 * @param matrix Animate element matrix (a, b, c, d, tx, ty).
 * @param offsetX Symbol viewport offset that the referenced asset applies to its content.
 * @param offsetY Symbol viewport offset that the referenced asset applies to its content.
 * @param alpha Instance layer opacity (0-100).
 * @returns Static layer transform properties.
 */
export function instanceTransform(matrix: InstanceMatrix, offsetX: number, offsetY: number, alpha: number) {
    const scaleX = Math.hypot(matrix.a, matrix.b);
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    if (!(scaleX > 0) || !Number.isFinite(determinant)) {
        throw new Error("Animate returned a degenerate Lottie symbol matrix.");
    }
    // A layer transform has no shear channel; the JSFL only references similarity matrices.
    const scaleY = determinant / scaleX;
    const radians = Math.atan2(matrix.b, matrix.a);
    // The shear measure is the correlation of the two axis vectors, relative to their lengths;
    // 1e-4 matches the JSFL's groupTransform bound. Animate's ~4-decimal matrix rounding gives
    // ~4e-5 for a rotated scale-1.3 instance, while a real 1-degree shear is ~0.017.
    if (Math.abs(matrix.a * matrix.c + matrix.b * matrix.d) > 1e-4 * scaleX * Math.abs(scaleY)) {
        throw new Error("Animate returned a sheared Lottie symbol matrix.");
    }
    return {
        o: { a: 0 as const, k: alpha },
        r: { a: 0 as const, k: (radians * 180) / Math.PI },
        p: { a: 0 as const, k: [matrix.tx, matrix.ty, 0] },
        // The asset content is shifted by its viewport offset, so the anchor takes the same shift.
        a: { a: 0 as const, k: [offsetX, offsetY, 0] },
        s: { a: 0 as const, k: [scaleX * 100, scaleY * 100, 100] },
    };
}

/**
 * Builds the Lottie gradient fill for one static Animate gradient.
 * Animate positions are 0-255 and colors 8-bit; Lottie takes 0-1 stops. Opacity stops are only
 * written when a stop is transparent, matching lottie-web's `g.p` color-stop count.
 * @param fill Parsed gradient.
 * @param opacity Fill opacity property (0-100); a gradient frame missing from a slot holds 0.
 * @param extent Expanded linear span for Repeat or Reflect; absent uses Animate's fixed space.
 * @returns Lottie gradient fill item.
 */
export function gradientPaint(
    fill: ExportGradient,
    opacity: LottieGradientPaint["o"],
    extent?: GradientExtent,
): LottieGradientPaint {
    const hasAlpha = fill.stops.some((stop) => stop.alpha < 255);
    const values: number[] = [];
    for (const stop of fill.stops) {
        values.push(stop.position / 255, stop.color[0] / 255, stop.color[1] / 255, stop.color[2] / 255);
    }
    if (hasAlpha) {
        for (const stop of fill.stops) {
            values.push(stop.position / 255, stop.alpha / 255);
        }
    }
    // Animate's gradient space is fixed: linear spans -819.2..819.2, radial grows to radius 819.2.
    const linear = fill.type === 1;
    const start = extent?.start ?? (linear ? -819.2 : 0);
    const end = extent?.end ?? 819.2;
    return {
        ty: "gf",
        o: opacity,
        r: 1,
        s: { a: 0, k: [start, 0] },
        e: { a: 0, k: [end, 0] },
        t: fill.type,
        g: { p: fill.stops.length, k: { a: 0, k: values } },
        nm: "Gradient Fill",
        mn: "ADBE Vector Graphic - G-Fill",
        hd: false,
    };
}

/**
 * Builds the static shape-group transform that places the fixed gradient space into the parent.
 * A Lottie group transform has rotation and scale but no shear, so a sheared matrix is refused.
 * @param matrix Gradient matrix in the parent scope's coordinates.
 * @returns Static Lottie transform.
 */
export function gradientTransform(matrix: InstanceMatrix): LottieStaticTransform {
    const scaleX = Math.hypot(matrix.a, matrix.b);
    const scaleY = Math.hypot(matrix.c, matrix.d);
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    // 1e-3 matches the JSFL's sheared-gradient check; Animate's ~4-decimal matrix rounding puts a
    // real rotated non-uniform gradient at ~1e-4 relative, while a 1-degree shear is ~0.017.
    if (
        !(scaleX > 0) ||
        !(scaleY > 0) ||
        !Number.isFinite(determinant) ||
        determinant <= 1e-9 * scaleX * scaleY ||
        Math.abs(matrix.a * matrix.c + matrix.b * matrix.d) > 1e-3 * scaleX * scaleY ||
        !Number.isFinite(matrix.tx) ||
        !Number.isFinite(matrix.ty) ||
        !Number.isFinite(scaleX * 100) ||
        !Number.isFinite(scaleY * 100)
    ) {
        throw new Error("Animate returned a mirrored, sheared or degenerate Lottie gradient matrix.");
    }
    return {
        ty: "tr",
        p: { a: 0, k: [matrix.tx, matrix.ty] },
        a: { a: 0, k: [0, 0] },
        s: { a: 0, k: [scaleX * 100, scaleY * 100] },
        r: { a: 0, k: (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI },
        o: { a: 0, k: 100 },
        sk: { a: 0, k: 0 },
        sa: { a: 0, k: 0 },
        nm: "Transform",
    };
}

/**
 * Moves one already-transformed shape into gradient-local coordinates, so the fixed gradient
 * space lines up with the contour. Translate first, then the inverse linear map.
 * @param shape Shape in the parent scope's coordinates.
 * @param matrix Gradient matrix in the parent scope's coordinates.
 * @returns Shape with vertices and tangents in gradient-local coordinates.
 */
export function gradientLocalShape(shape: ExportShape, matrix: InstanceMatrix): ExportShape {
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    const scaleX = Math.hypot(matrix.a, matrix.b);
    const scaleY = Math.hypot(matrix.c, matrix.d);
    // Match the JSFL and gradientTransform relative bound; an absolute 1e-12 rejected the
    // JSFL-valid a=d=1e-6 case before this inverse could be formed.
    if (
        !Number.isFinite(determinant) ||
        !(scaleX > 0) ||
        !(scaleY > 0) ||
        Math.abs(determinant) <= 1e-9 * scaleX * scaleY
    ) {
        throw new Error("Animate returned a degenerate Lottie gradient matrix.");
    }
    const inverse = {
        a: matrix.d / determinant,
        b: -matrix.b / determinant,
        c: -matrix.c / determinant,
        d: matrix.a / determinant,
    };
    /**
     * Maps one absolute point into gradient-local coordinates.
     * @param value Point in the parent scope's coordinates.
     * @returns Point in gradient-local coordinates.
     */
    const point = (value: [number, number]): [number, number] => {
        const [x, y] = value;
        const dx = x - matrix.tx;
        const dy = y - matrix.ty;
        return [inverse.a * dx + inverse.c * dy, inverse.b * dx + inverse.d * dy];
    };
    /**
     * Maps one relative tangent vector through the inverse linear part.
     * @param value Tangent in the parent scope's coordinates.
     * @returns Tangent in gradient-local coordinates.
     */
    const vector = (value: [number, number]): [number, number] => {
        const [x, y] = value;
        return [inverse.a * x + inverse.c * y, inverse.b * x + inverse.d * y];
    };
    return {
        ...shape,
        vertices: shape.vertices.map(point),
        inTangents: shape.inTangents.map(vector),
        outTangents: shape.outTangents.map(vector),
    };
}

/** Half-width of Animate's fixed linear gradient space: local x spans -819.2..819.2. */
const GRADIENT_HALF_SPAN = 819.2;
/** Most stops one repeated or reflected gradient may write before the slot is diagnosed instead. */
const MAX_EXPANDED_STOPS = 256;
/**
 * Absolute cap for snapping a period quotient to an integer. A genuine fraction this small is a
 * negligible part of a period, so a large offset cannot hide a real fractional period.
 */
const PERIOD_QUOTIENT_SNAP = 1e-9;

/**
 * Snaps a period quotient that matrix inversion left a few machine epsilons off an integer.
 * @param value Period quotient in gradient-local space.
 * @returns Nearest integer when within a scaled epsilon, otherwise the unchanged value.
 */
function snapPeriodQuotient(value: number): number {
    const nearest = Math.round(value);
    const tolerance = Math.min(PERIOD_QUOTIENT_SNAP, Math.max(1, Math.abs(value)) * Number.EPSILON * 8);
    return Math.abs(value - nearest) <= tolerance ? nearest : value;
}

/** Linear gradient span along x in gradient-local coordinates, derived from a period expansion. */
export type GradientExtent = { start: number; end: number };

/** A point in gradient-local coordinates. */
type LocalPoint = [number, number];

/**
 * Clips one convex polygon to the vertical band [left, right] with Sutherland-Hodgman.
 * @param vertices Convex polygon vertices in order.
 * @param left Left band edge in gradient-local x.
 * @param right Right band edge in gradient-local x.
 * @returns Clipped convex polygon in the original winding, or an empty list.
 */
function clipBand(vertices: readonly LocalPoint[], left: number, right: number): LocalPoint[] {
    /**
     * Removes exact consecutive duplicates and a duplicated closing point.
     * @param polygon Clipped polygon in order.
     * @returns Deduplicated polygon preserving order.
     */
    const dedupe = (polygon: LocalPoint[]): LocalPoint[] => {
        const output: LocalPoint[] = [];
        for (const point of polygon) {
            const last = output.at(-1);
            if (!last || last[0] !== point[0] || last[1] !== point[1]) {
                output.push(point);
            }
        }
        const first = output[0];
        const last = output.at(-1);
        if (first && last && output.length > 1 && first[0] === last[0] && first[1] === last[1]) {
            output.pop();
        }
        return output;
    };
    /**
     * Clips one convex polygon to a single vertical half-plane.
     * @param polygon Polygon vertices in order.
     * @param boundary Boundary x in gradient-local coordinates.
     * @param keepGreater True to keep x >= boundary, false to keep x <= boundary.
     * @returns Clipped polygon in order.
     */
    const clipHalf = (polygon: LocalPoint[], boundary: number, keepGreater: boolean): LocalPoint[] => {
        const output: LocalPoint[] = [];
        for (let index = 0; index < polygon.length; index += 1) {
            const current = polygon[index];
            const next = polygon[(index + 1) % polygon.length];
            if (!current || !next) {
                continue;
            }
            const currentInside = keepGreater ? current[0] >= boundary : current[0] <= boundary;
            const nextInside = keepGreater ? next[0] >= boundary : next[0] <= boundary;
            if (currentInside) {
                output.push(current);
            }
            if (currentInside !== nextInside) {
                const dx = next[0] - current[0];
                // One endpoint is inside and one is outside, so their x values cannot be equal.
                const t = (boundary - current[0]) / dx;
                output.push([boundary, current[1] + t * (next[1] - current[1])]);
            }
        }
        return output;
    };
    return dedupe(clipHalf(clipHalf([...vertices], left, true), right, false));
}

/**
 * Reads a straight, convex, ordered four-vertex contour in gradient-local coordinates.
 * @param shape Shape already moved into gradient-local coordinates.
 * @returns The convex vertices, or undefined for curves, open contours, concavity or self-intersection.
 */
function convexQuad(shape: ExportShape): LocalPoint[] | undefined {
    if (!shape.closed || shape.vertices.length !== 4) {
        return undefined;
    }
    if (shape.inTangents.some(([x, y]) => x !== 0 || y !== 0)) {
        return undefined;
    }
    if (shape.outTangents.some(([x, y]) => x !== 0 || y !== 0)) {
        return undefined;
    }
    const vertices = shape.vertices;
    for (const [x, y] of vertices) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            return undefined;
        }
    }
    let sign = 0;
    for (let index = 0; index < vertices.length; index += 1) {
        const first = vertices[index];
        const second = vertices[(index + 1) % vertices.length];
        const third = vertices[(index + 2) % vertices.length];
        if (!first || !second || !third) {
            return undefined;
        }
        const cross = (second[0] - first[0]) * (third[1] - second[1]) - (second[1] - first[1]) * (third[0] - second[0]);
        // Exact signs: a collinear corner is not a rectangle corner, and a sign change is a
        // concave or self-intersecting order.
        if (cross === 0) {
            return undefined;
        }
        const current = cross > 0 ? 1 : -1;
        if (sign === 0) {
            sign = current;
        } else if (sign !== current) {
            return undefined;
        }
    }
    return vertices;
}

/**
 * Checks that a gradient carries the opaque stop scope the exporter can express.
 * @param fill Parsed gradient.
 * @returns True for a 2 or 3 stop opaque Repeat/Reflect fill.
 */
function supportedReflectStops(fill: ExportGradient): boolean {
    if (fill.type !== 1 || fill.overflow === "extend") {
        return false;
    }
    const count = fill.stops.length;
    if (count < 2 || count > 3) {
        return false;
    }
    if (fill.overflow === "repeat" && count !== 2) {
        return false;
    }
    const first = fill.stops[0];
    const last = fill.stops[count - 1];
    if (!first || !last || first.position !== 0 || last.position !== 255) {
        return false;
    }
    if (count === 3) {
        const middle = fill.stops[1];
        if (!middle || !(middle.position > 0 && middle.position < 255)) {
            return false;
        }
    }
    return fill.stops.every((stop) => stop.alpha === 255);
}

/**
 * Expands a repeated or reflected linear gradient into finite stops over the slot's local x range.
 * Lottie has no spread mode, so whole periods of the ramp become explicit stops: a reflected
 * period reverses the ramp, while a repeated one restarts it and duplicates both colours at each
 * shared boundary (the hard edge).
 * @param fill Parsed two-stop linear gradient with non-extend overflow and opaque endpoints.
 * @param shapes Slot shapes already moved into gradient-local coordinates.
 * @returns Expanded fill and its span, or undefined when the range is unsafe, empty or too wide.
 */
export function expandedGradient(
    fill: ExportGradient,
    shapes: readonly (ExportShape | undefined)[],
): { fill: ExportGradient; extent: GradientExtent } | undefined {
    // The three-stop Reflect form is sliced by gradientSliceGroups; only the two-stop form expands.
    if (fill.stops.length !== 2 || !supportedReflectStops(fill)) {
        return undefined;
    }
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    for (const shape of shapes) {
        for (const [x] of shape?.vertices ?? []) {
            // A corrupted wire range must be diagnosed, not narrowed to the finite vertices.
            if (!Number.isFinite(x)) {
                return undefined;
            }
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
        }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
        return undefined;
    }
    const period = GRADIENT_HALF_SPAN * 2;
    // The base span is one period; whole periods on both sides cover the contour and keep the
    // shared boundaries exact.
    const first = Math.floor(snapPeriodQuotient((minX + GRADIENT_HALF_SPAN) / period));
    const last = Math.ceil(snapPeriodQuotient((maxX + GRADIENT_HALF_SPAN) / period));
    // An unsafe target would make the loop below unbounded; the wire parser bounds stop positions
    // and colours but not vertex magnitude.
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) {
        return undefined;
    }
    const periods = last - first;
    // A repeated period duplicates both boundary stops; a reflected period shares one boundary and
    // carries its intermediate stops, so the cap is checked against that count before allocation.
    const outerStop = fill.stops.length - 1;
    const stopCount = fill.overflow === "repeat" ? periods * 2 : periods * outerStop + 1;
    if (periods < 1 || stopCount > MAX_EXPANDED_STOPS) {
        return undefined;
    }
    const stops: ExportGradientStop[] = [];
    if (fill.overflow === "repeat") {
        for (let periodIndex = first; periodIndex < last; periodIndex++) {
            const offset = periodIndex - first;
            stops.push({ ...fill.stops[0], position: (offset / periods) * 255 });
            stops.push({ ...fill.stops[1], position: ((offset + 1) / periods) * 255 });
        }
    } else {
        /**
         * Returns the outer stop a reflection boundary lands on.
         * @param boundary Absolute period boundary index.
         * @returns First stop on an even boundary, last stop on an odd one.
         */
        const boundaryStop = (boundary: number) => fill.stops[Math.abs(boundary % 2) === 0 ? 0 : outerStop];
        stops.push({ ...boundaryStop(first), position: 0 });
        for (let periodIndex = first; periodIndex < last; periodIndex++) {
            const reversed = Math.abs(periodIndex % 2) === 1;
            const offset = periodIndex - first;
            // A reflected period walks its intermediate stops backwards between the shared
            // boundaries, which themselves alternate between the two outer colours.
            for (let step = 1; step < outerStop; step++) {
                const source = fill.stops[reversed ? outerStop - step : step];
                const fraction = reversed ? 1 - source.position / 255 : source.position / 255;
                stops.push({ ...source, position: ((offset + fraction) / periods) * 255 });
            }
            stops.push({ ...boundaryStop(periodIndex + 1), position: ((offset + 1) / periods) * 255 });
        }
    }
    return {
        fill: { ...fill, stops },
        extent: {
            start: -GRADIENT_HALF_SPAN + first * period,
            end: -GRADIENT_HALF_SPAN + last * period,
        },
    };
}

/**
 * Returns one period boundary in gradient-local x.
 * @param index Period index.
 * @returns Boundary x.
 */
function periodBoundary(index: number): number {
    return -GRADIENT_HALF_SPAN + index * (GRADIENT_HALF_SPAN * 2);
}

/**
 * Splits a static 3-stop reflected gradient into native 3-stop groups, one per period.
 * The caller has already confirmed every frame's parent contour is exactly the same; this
 * function clips that convex four-vertex contour to each gradient-local x band. A positive-area
 * intersection is kept without a width epsilon, and adjacent bands share their boundary with zero
 * overlap. A gradient matrix that cannot be expressed as a Lottie group transform (shear, mirror
 * or degeneracy) is refused instead of throwing.
 * @param fill Parsed 3-stop reflected gradient.
 * @param shape First supported shape in gradient-local coordinates.
 * @param opacity Fill opacity property shared by every period group.
 * @returns Three-stop period groups, or undefined when the slot is outside the supported scope.
 */
export function gradientSliceGroups(
    fill: ExportGradient,
    shape: ExportShape,
    opacity: LottieGradientPaint["o"],
): LottieGroup[] | undefined {
    if (fill.type !== 1 || fill.overflow !== "reflect" || fill.stops.length !== 3) {
        return undefined;
    }
    if (!supportedReflectStops(fill)) {
        return undefined;
    }
    const vertices = convexQuad(shape);
    if (!vertices) {
        return undefined;
    }
    let transform: LottieStaticTransform;
    try {
        transform = gradientTransform(fill.matrix);
    } catch {
        // The JSFL rejects these matrices too; a hand-written wire row must be diagnosed, not throw.
        return undefined;
    }
    const firstStop = fill.stops[0];
    const middleStop = fill.stops[1];
    const lastStop = fill.stops[2];
    if (!firstStop || !middleStop || !lastStop) {
        return undefined;
    }
    const xs = vertices.map(([x]) => x);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const period = GRADIENT_HALF_SPAN * 2;
    let first = Math.floor((minX + GRADIENT_HALF_SPAN) / period);
    let last = Math.ceil((maxX + GRADIENT_HALF_SPAN) / period);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) {
        return undefined;
    }
    // Both adjacent bands must share one exact boundary. Above the safe-integer range the ulp is
    // wider than a local period, so the clip can leave a visible gap; refuse that slot instead.
    const firstBoundary = periodBoundary(first);
    const lastBoundary = periodBoundary(last);
    if (
        !Number.isFinite(firstBoundary) ||
        !Number.isFinite(lastBoundary) ||
        Math.abs(firstBoundary) > Number.MAX_SAFE_INTEGER ||
        Math.abs(lastBoundary) > Number.MAX_SAFE_INTEGER ||
        Math.abs(minX) > Number.MAX_SAFE_INTEGER ||
        Math.abs(maxX) > Number.MAX_SAFE_INTEGER
    ) {
        return undefined;
    }
    // Raw floor/ceil can add one zero-width band at an exact boundary. Trim those by the exact
    // band bounds; a positive sliver keeps its band, so no visible intersection is dropped.
    while (last > first && maxX <= periodBoundary(last - 1)) {
        last -= 1;
    }
    while (last > first && minX >= periodBoundary(first + 1)) {
        first += 1;
    }
    const periods = last - first;
    // Keep the expanded-gradient cap basis: a three-stop reflection accepts up to 127 periods.
    if (periods < 1 || periods * (fill.stops.length - 1) + 1 > MAX_EXPANDED_STOPS) {
        return undefined;
    }
    const groups: LottieGroup[] = [];
    for (let periodIndex = first; periodIndex < last; periodIndex += 1) {
        const start = periodBoundary(periodIndex);
        const end = periodBoundary(periodIndex + 1);
        const clipped = clipBand(vertices, start, end);
        // A finite contour can still overflow an intersection: subtracting two 1e308-scale y
        // values gives Infinity, which JSON serializes as a null vertex. Reject the slot instead.
        if (
            clipped.some(
                ([x, y]) =>
                    !Number.isFinite(x) ||
                    !Number.isFinite(y) ||
                    Math.abs(x) > Number.MAX_SAFE_INTEGER ||
                    Math.abs(y) > Number.MAX_SAFE_INTEGER,
            )
        ) {
            return undefined;
        }
        if (clipped.length < 3) {
            continue;
        }
        // A clipped line on a band boundary has no area; a positive-width sliver is kept.
        const firstX = clipped[0]?.[0];
        if (firstX !== undefined && clipped.every(([x]) => x === firstX)) {
            continue;
        }
        const reversed = Math.abs(periodIndex % 2) === 1;
        const stops: ExportGradientStop[] = reversed
            ? [
                  { ...lastStop, position: 0 },
                  { ...middleStop, position: 255 - middleStop.position },
                  { ...firstStop, position: 255 },
              ]
            : [
                  { ...firstStop, position: 0 },
                  { ...middleStop, position: middleStop.position },
                  { ...lastStop, position: 255 },
              ];
        const path: LottiePath = {
            c: true,
            v: clipped,
            i: clipped.map(() => [0, 0]),
            o: clipped.map(() => [0, 0]),
        };
        const contour: LottieItem = {
            ty: "sh",
            ks: { a: 0, k: path },
            nm: "Contour",
            mn: "ADBE Vector Shape - Group",
            hd: false,
        };
        groups.push({
            ty: "gr",
            it: [contour, gradientPaint({ ...fill, stops }, opacity, { start, end }), structuredClone(transform)],
            nm: `Gradient period ${periodIndex}`,
            np: 3,
            cix: 2,
            bm: 0,
            ix: groups.length + 1,
            mn: "ADBE Vector Group",
            hd: false,
        });
    }
    return groups.length ? groups : undefined;
}

/**
 * Builds the animated group transform shared by aligned G spans of one slot.
 * @param groupSpans Group spans of one slot, in frame order.
 * @param label Slot description used in errors.
 * @returns Animated Lottie transform for the slot.
 */
export function groupedTransform(groupSpans: GroupSpan[], label: string): LottieAnimatedTransform {
    // One group carries one pivot; the JSFL writes the same layer-wide fit to every span.
    const anchor = groupSpans[0].anchor;
    for (const span of groupSpans) {
        // shortcut: pivot equality within 1e-6 px covers the G row's decimal round-trip;
        // upgrade if the protocol ever rounds these numbers further.
        if (Math.abs(span.anchor.x - anchor.x) > 1e-6 || Math.abs(span.anchor.y - anchor.y) > 1e-6) {
            throw new Error(`Animate returned group spans with different pivots for Lottie slot ${label}.`);
        }
    }
    /**
     * Returns the allowed scale difference for one endpoint scale.
     * @param value Scale ratio at the shared frame.
     * @returns Absolute tolerance, matching the JSFL's 1% of at least 1.
     */
    const scaleTolerance = (value: number) => TWEEN_SCALE_TOLERANCE * Math.max(1, Math.abs(value));
    // A degenerate G row (start === end) is an explicit hold key: it carries one pose and no
    // segment. It must not sit inside another span or duplicate another hold. A baked end-swap
    // span writes one hold per frame, so real spans are indexed once instead of rescanned per hold.
    const holds = groupSpans.filter((span) => span.start === span.end);
    const realSpans = groupSpans
        .filter((span) => span.start !== span.end)
        .sort((left, right) => left.start - right.start);
    // The largest terminal of every real span starting at or before an index; a hold frame is
    // inside a span when that maximum reaches it.
    const realSpansEnding: number[] = [];
    let realSpanEnd = Number.NEGATIVE_INFINITY;
    for (const span of realSpans) {
        realSpanEnd = Math.max(realSpanEnd, span.end);
        realSpansEnding.push(realSpanEnd);
    }
    /**
     * Tells whether a real span covers one frame.
     * @param frame Hold frame.
     * @returns True when a span starts at or before the frame and ends at or after it.
     */
    const insideRealSpan = (frame: number) => {
        let low = 0;
        let high = realSpans.length - 1;
        let last = -1;
        while (low <= high) {
            const middle = (low + high) >> 1;
            if (realSpans[middle].start <= frame) {
                last = middle;
                low = middle + 1;
            } else {
                high = middle - 1;
            }
        }
        return last >= 0 && realSpansEnding[last] >= frame;
    };
    const holdFrames = new Map<number, number>();
    for (const hold of holds) {
        holdFrames.set(hold.start, (holdFrames.get(hold.start) ?? 0) + 1);
    }
    for (const hold of holds) {
        const { startTransform: start, endTransform: end } = hold;
        // The JSFL writes one pose into both endpoint fields, so a valid row is exactly equal; a
        // tolerance would let a malformed row pick one of two different poses silently.
        const samePose =
            start.x === end.x &&
            start.y === end.y &&
            start.scaleX === end.scaleX &&
            start.scaleY === end.scaleY &&
            start.rotation === end.rotation;
        if (!samePose) {
            throw new Error(`Animate returned a hold span with different endpoint poses for Lottie slot ${label}.`);
        }
        if (insideRealSpan(hold.start)) {
            throw new Error(`Animate returned a hold span inside a tween span for Lottie slot ${label}.`);
        }
        if ((holdFrames.get(hold.start) ?? 0) > 1) {
            throw new Error(`Animate returned duplicate hold spans for Lottie slot ${label}.`);
        }
    }
    // Unwrap once per span in frame order: each span continues the previous span's rotation
    // rather than jumping to the same pose 360 degrees away. An exact half-turn join has two
    // equally short representatives; both map to the same value here, and a whole turn shift
    // renders the same angles, so the choice cannot add a turn.
    const rotationBounds: { from: number[]; to: number[] }[] = [];
    let previousRotation: number | undefined;
    for (const span of groupSpans) {
        const total = span.endTransform.rotation - span.startTransform.rotation;
        const start =
            previousRotation === undefined
                ? span.startTransform.rotation
                : span.startTransform.rotation +
                  360 * Math.round((previousRotation - span.startTransform.rotation) / 360);
        previousRotation = start + total;
        rotationBounds.push({ from: [start], to: [start + total] });
    }
    for (let index = 1; index < groupSpans.length; index++) {
        const previous = groupSpans[index - 1];
        const next = groupSpans[index];
        // A hold cannot share a span endpoint or another hold's frame (validated above), so only
        // two real spans can meet at a shared key here.
        if (previous.end !== next.start) {
            continue;
        }
        // Adjacent spans share one keyframe, so the layer has exactly one pose there. Collapse
        // the endpoint key only when both source poses agree within the group tolerances;
        // otherwise one transform cannot represent both and the row set is inconsistent.
        // The JSFL normally rejects this with group=adjacent; this check guards malformed
        // or stale rows.
        const rotationEnd = rotationBounds[index - 1].to[0];
        const rotationStart = rotationBounds[index].from[0];
        const agrees =
            Math.abs(previous.endTransform.x - next.startTransform.x) <= TWEEN_POSITION_TOLERANCE &&
            Math.abs(previous.endTransform.y - next.startTransform.y) <= TWEEN_POSITION_TOLERANCE &&
            Math.abs(previous.endTransform.scaleX - next.startTransform.scaleX) <=
                scaleTolerance(next.startTransform.scaleX) &&
            Math.abs(previous.endTransform.scaleY - next.startTransform.scaleY) <=
                scaleTolerance(next.startTransform.scaleY) &&
            Math.abs(rotationEnd - rotationStart) <= TWEEN_ROTATION_TOLERANCE;
        if (!agrees) {
            throw new Error(
                `Animate returned group spans that disagree at shared frame ${next.start} of Lottie slot ${label}.`,
            );
        }
    }
    /**
     * Builds one transform property's keys across every G span of the slot.
     * Adjacent spans share their endpoint key; a gap holds the previous pose until the next
     * span's key, and an explicit hold key replaces that default where the hold run's pose differs.
     * @param channel Endpoint values of one transform channel, by span and span index.
     * @returns Lottie keyframes.
     */
    const transformKeys = (channel: (span: GroupSpan, index: number) => { from: number[]; to: number[] }) => {
        const keys: LottieKey<number[]>[] = [];
        for (const [index, span] of groupSpans.entries()) {
            const { from, to } = channel(span, index);
            const previous = keys.at(-1);
            if (span.start === span.end) {
                // The hold key carries only a value; the segment before it holds until this frame.
                // Holds cannot duplicate a frame (validated above), so a previous key at the same
                // time would already have been rejected.
                if (previous) {
                    previous.h = 1;
                }
                keys.push({ t: span.start, s: from });
                continue;
            }
            if (previous && previous.e === undefined) {
                if (previous.t === span.start) {
                    // Both spans key the same frame, so the layer has one pose there. The
                    // adjacency check accepted this span's start pose as its value.
                    previous.s = from;
                    previous.e = to;
                    previous.o = easeOut(span.ease);
                    previous.i = easeIn(span.ease);
                    keys.push({ t: span.end, s: to });
                    continue;
                }
                // A held gap needs an explicit hold key: lottie-web takes a segment's end value
                // from the next keyframe's `s` (its `e` is only a fallback), so only `h` holds.
                previous.h = 1;
            }
            keys.push({ t: span.start, s: from, e: to, o: easeOut(span.ease), i: easeIn(span.ease) });
            keys.push({ t: span.end, s: to });
        }
        const first = keys[0];
        if (first && first.t > 0) {
            // The JSFL verified the lead hold; an explicit key avoids relying on pre-first-key hold.
            keys.unshift({ t: 0, s: first.s, e: first.s, o: easeOut(0), i: easeIn(0) });
        }
        return keys;
    };
    return {
        ty: "tr" as const,
        p: {
            a: 1,
            k: transformKeys((span) => ({
                from: [span.startTransform.x, span.startTransform.y],
                to: [span.endTransform.x, span.endTransform.y],
            })),
        },
        a: { a: 0, k: [anchor.x, anchor.y] },
        s: {
            a: 1,
            k: transformKeys((span) => ({
                from: [span.startTransform.scaleX * 100, span.startTransform.scaleY * 100],
                to: [span.endTransform.scaleX * 100, span.endTransform.scaleY * 100],
            })),
        },
        r: { a: 1, k: transformKeys((_span, index) => rotationBounds[index]) },
        o: { a: 0, k: 100 },
        sk: { a: 0, k: 0 },
        sa: { a: 0, k: 0 },
        nm: "Transform",
    };
}

/**
 * Builds one Motion transform property's Lottie keys.
 * The JSFL writes either curve keys with handles or per-frame hold keys.
 * @param curve Position, rotation or scale curve.
 * @returns Lottie keyframes.
 */
export function motionTransformProperty(curve: MotionTransformCurve): LottieKey<number[]>[] {
    /**
     * Shapes one key's value array for its property.
     * @param x X ordinate (the only ordinate for rotation).
     * @param y Y ordinate.
     * @returns Lottie value array.
     */
    const values = (x: number, y: number) => {
        if (curve.property === "r") {
            return [x];
        }
        return curve.property === "p" ? [x, y, 0] : [x, y, 100];
    };
    return curve.keys.map((key, index) => {
        if (key.hold) {
            return { t: key.frame, s: values(key.x, key.y), h: 1 };
        }
        const next = curve.keys[index + 1];
        if (!next) {
            return { t: key.frame, s: values(key.x, key.y) };
        }
        const duration = next.frame - key.frame;
        const deltaX = next.x - key.x;
        const deltaY = curve.property === "r" ? 0 : next.y - key.y;
        const flatX = Math.abs(deltaX) < 1e-9;
        const flatY = Math.abs(deltaY) < 1e-9;
        // A zero-delta segment holds; a flat dimension borrows the moving one's easing.
        if (curve.property === "r" ? flatX : flatX && flatY) {
            return { t: key.frame, s: values(key.x, key.y), h: 1 };
        }
        const delta = flatX ? deltaY : deltaX;
        const nextHandle = flatX ? key.nextY : key.nextX;
        const previousHandle = flatX ? next.previousY : next.previousX;
        const value = flatX ? key.y : key.x;
        return {
            t: key.frame,
            s: values(key.x, key.y),
            e: values(next.x, next.y),
            o: { x: key.nextDelta / duration, y: (nextHandle - value) / delta },
            i: { x: 1 + next.previousDelta / duration, y: (previousHandle - value) / delta },
        };
    });
}
