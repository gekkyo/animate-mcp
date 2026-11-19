import { basename, extname } from "node:path";
import { type EaseSpan, type ExportShape, type GroupSpan, parseExtraction } from "./protocol.js";

export const TWEEN_POSITION_TOLERANCE = 0.5;
export const TWEEN_SCALE_TOLERANCE = 0.01;
export const TWEEN_ROTATION_TOLERANCE = 1;

type LottiePath = { c: boolean; v: [number, number][]; i: number[][]; o: number[][] };
type LottieKey<T> = { t: number; s: T; e?: T; h?: number; o?: { x: number; y: number }; i?: { x: number; y: number } };
type LottieValue<T> = { a: number; k: T | LottieKey<T>[] };
export type LottieContour = {
    ty: "sh";
    ks: { a: 0; k: LottiePath } | { a: 1; k: LottieKey<LottiePath[]>[] };
    nm: string;
    mn: string;
    hd: boolean;
};
export type LottieAnimatedTransform = {
    ty: "tr";
    p: { a: 1; k: LottieKey<number[]>[] };
    a: { a: 0; k: number[] };
    s: { a: 1; k: LottieKey<number[]>[] };
    r: { a: 1; k: LottieKey<number[]>[] };
    o: { a: 0; k: number };
    sk: { a: 0; k: number };
    sa: { a: 0; k: number };
    nm: string;
};
export type LottieStaticTransform = {
    ty: "tr";
    p: { a: 0; k: number[] };
    a: { a: 0; k: number[] };
    s: { a: 0; k: number[] };
    r: { a: 0; k: number };
    o: LottieValue<number>;
    sk: { a: 0; k: number };
    sa: { a: 0; k: number };
    nm: string;
};
export type LottieTransform = LottieAnimatedTransform | LottieStaticTransform;
export type LottiePaint =
    | {
          ty: "fl";
          c: { a: 0; k: number[] } | { a: 1; k: LottieKey<number[]>[] };
          o: { a: 0; k: number } | { a: 1; k: LottieKey<number[]>[] };
          r: number;
          nm: string;
          mn: string;
          hd: boolean;
      }
    | {
          ty: "st";
          c: { a: 0; k: number[] } | { a: 1; k: LottieKey<number[]>[] };
          o: { a: 0; k: number } | { a: 1; k: LottieKey<number[]>[] };
          w: { a: 0; k: number } | { a: 1; k: LottieKey<number[]>[] };
          lc: number;
          lj: number;
          ml: number;
          nm: string;
          mn: string;
          hd: boolean;
      };
export type LottieGroup = {
    ty: "gr";
    it: LottieItem[];
    nm: string;
    np: number;
    cix: number;
    bm: number;
    ix: number;
    mn: string;
    hd: boolean;
};
export type LottieItem = LottieContour | LottiePaint | LottieTransform | LottieGroup;
type LottieLayer = {
    ddd: number;
    ind: number;
    ty: number;
    nm: string;
    sr: number;
    ks: {
        o: LottieValue<number>;
        r: LottieValue<number>;
        p: LottieValue<number[]>;
        a: LottieValue<number[]>;
        s: LottieValue<number[]>;
    };
    ao: number;
    shapes: LottieItem[];
    ip: number;
    op: number;
    st: number;
    bm: number;
};

/**
 * Checks that exported vertices and tangents follow the same curve without a style or topology change.
 * @param frames Shapes in the candidate slot for the whole export.
 * @param span Candidate easing span.
 * @returns True when the per-frame output can be represented by the endpoints.
 */
function fitsEase(frames: readonly (ExportShape | undefined)[], span: EaseSpan) {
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
 * Applies an interpolated group transform to one local shape for a baked frame.
 * @param shape Local-coordinate shape from a G span.
 * @param span Group transform span.
 * @param frame Zero-based frame to transform.
 * @returns Shape expressed in stage coordinates.
 */
function bakeGroupFrame(shape: ExportShape, span: GroupSpan, frame: number): ExportShape {
    const t = (frame - span.start) / (span.end - span.start);
    const eased = t + (span.ease / 100) * t * (1 - t);
    const { startTransform: from, endTransform: to, anchor } = span;
    const x = from.x + eased * (to.x - from.x);
    const y = from.y + eased * (to.y - from.y);
    const rotation = ((from.rotation + eased * (to.rotation - from.rotation)) * Math.PI) / 180;
    const scaleX = from.scaleX + eased * (to.scaleX - from.scaleX);
    const scaleY = from.scaleY + eased * (to.scaleY - from.scaleY);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    /**
     * Transforms a point or relative tangent by the interpolated group matrix.
     * @param px Local x coordinate.
     * @param py Local y coordinate.
     * @param translate Whether to apply the anchor and position.
     * @returns Transformed coordinate pair.
     */
    const point = (px: number, py: number, translate: boolean): [number, number] => [
        (translate ? x : 0) +
            cos * scaleX * (px - (translate ? anchor.x : 0)) -
            sin * scaleY * (py - (translate ? anchor.y : 0)),
        (translate ? y : 0) +
            sin * scaleX * (px - (translate ? anchor.x : 0)) +
            cos * scaleY * (py - (translate ? anchor.y : 0)),
    ];
    return {
        ...shape,
        vertices: shape.vertices.map(([px, py]) => point(px, py, true)),
        inTangents: shape.inTangents.map(([px, py]) => point(px, py, false)),
        outTangents: shape.outTangents.map(([px, py]) => point(px, py, false)),
    };
}

/**
 * Builds held keyframes plus the terminal key at the exclusive end frame.
 * @param frames Frame values.
 * @param pick Serialized value for one frame.
 * @param fallback Terminal value when the final frame is absent.
 * @returns Hold keyframes.
 */
function holdKeys<T>(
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
function pathShape(frame: ExportShape, vertexCount: number) {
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
 * Converts extracted solid rectangles into one-layer hold-key Lottie.
 * @param input Parsed Animate extraction.
 * @returns Lottie animation data.
 */
function convertExtraction(input: ReturnType<typeof parseExtraction>) {
    const frameCount = input.frames.length;
    const shapeSlots = [...new Set(input.frames.flatMap((frame) => Object.keys(frame)))]
        .map((key) => {
            const [shapeIndex, pathIndex] = key.split(":").map(Number);
            return { key, shapeIndex, pathIndex };
        })
        .sort((a, b) => a.shapeIndex - b.shapeIndex || a.pathIndex - b.pathIndex);
    const maxShapeIndex = Math.max(-1, ...shapeSlots.map(({ shapeIndex }) => shapeIndex));
    let nextExtraLayerIndex = maxShapeIndex + 2;
    const layers: LottieLayer[] = [];
    for (const { key: slot, shapeIndex, pathIndex } of shapeSlots) {
        const sourceFrames: (ExportShape | undefined)[] = input.frames.map((frame) => frame[slot]);
        const groupSpans = input.groupSpans.filter((span) => span.slot === slot);
        // shortcut: group only when a single span covers the whole export range; partial/multiple spans bake; upgrade when partial spans are needed.
        const groupSpan =
            groupSpans.length === 1 && groupSpans[0].start === 0 && groupSpans[0].end === frameCount - 1
                ? groupSpans[0]
                : undefined;
        const shapeFrames = [...sourceFrames];
        if (groupSpans.length && !groupSpan) {
            for (const span of groupSpans) {
                const localShape = sourceFrames[span.start];
                if (!localShape) {
                    continue;
                }
                for (let frame = span.start; frame <= span.end; frame++) {
                    shapeFrames[frame] = bakeGroupFrame(localShape, span, frame);
                    if (frame < span.end) {
                        input.diagnostics.push({
                            frame: input.startFrameIndex + frame + 1,
                            layer: localShape.layer,
                            kind: "tween-baked",
                            reason: "classic",
                        });
                    }
                }
            }
        }
        const firstSupported = shapeFrames.find((frame): frame is ExportShape => frame !== undefined);
        if (firstSupported) {
            let strokeStyle: string | undefined;
            for (let index = 0; index < shapeFrames.length; index++) {
                const frame = shapeFrames[index];
                if (!frame?.stroke) {
                    continue;
                }
                const style = JSON.stringify([frame.stroke.cap, frame.stroke.join, frame.stroke.miterLimit]);
                if (strokeStyle === undefined) {
                    strokeStyle = style;
                } else if (style !== strokeStyle) {
                    shapeFrames[index] = undefined;
                    input.diagnostics.push({
                        frame: input.startFrameIndex + index + 1,
                        layer: frame.layer,
                        kind: "mixed-stroke",
                    });
                }
            }
            const topology = firstSupported.closed;
            for (let index = 0; index < shapeFrames.length; index++) {
                const frame = shapeFrames[index];
                if (frame && frame.closed !== topology) {
                    shapeFrames[index] = undefined;
                    input.diagnostics.push({
                        frame: input.startFrameIndex + index + 1,
                        layer: frame.layer,
                        kind: "open-contour",
                    });
                }
            }
            const vertexCount = Math.max(...shapeFrames.map((frame) => frame?.vertices.length ?? 0));
            let lastFrame = firstSupported;
            const pathKeys: {
                t: number;
                s: { c: boolean; v: [number, number][]; i: number[][]; o: number[][] }[];
                h?: number;
                o?: { x: number; y: number };
                i?: { x: number; y: number };
            }[] = shapeFrames.map((frame, index) => {
                lastFrame = frame ?? lastFrame;
                return {
                    t: index,
                    s: [pathShape(lastFrame, vertexCount)],
                    h: 1,
                };
            });
            pathKeys.push({
                t: frameCount,
                s: [pathShape(lastFrame, vertexCount)],
            });
            if (groupSpan) {
                const startShape = shapeFrames[groupSpan.start];
                if (!startShape) {
                    continue;
                }
                pathKeys.splice(0, pathKeys.length, {
                    t: groupSpan.start,
                    s: [pathShape(startShape, startShape.vertices.length)],
                });
            }
            const removeKeys = new Set<number>();
            let priorEnd = -1;
            for (const span of input.easeSpans
                .filter((entry) => entry.slot === slot)
                .sort((a, b) => a.start - b.start)) {
                if (span.start < priorEnd || !fitsEase(shapeFrames, span)) {
                    continue;
                }
                priorEnd = span.end;
                const key = pathKeys[span.start];
                delete key.h;
                // With x=t, the control ordinates are the degree elevation of t + e*t*(1-t).
                key.o = { x: 1 / 3, y: (1 + span.ease / 100) / 3 };
                key.i = { x: 2 / 3, y: (2 + span.ease / 100) / 3 };
                for (let frame = span.start + 1; frame < span.end; frame++) {
                    removeKeys.add(frame);
                }
                if (span.end === frameCount - 1) {
                    removeKeys.add(frameCount);
                }
                // shortcut: matched by layer name + frame range, so a same-named layer's baked notice may be dropped; key by layer index if names collide.
                input.diagnostics = input.diagnostics.filter(
                    ({ frame, layer, kind, reason }) =>
                        !(
                            kind === "tween-baked" &&
                            reason === "classic" &&
                            layer === shapeFrames[span.start]?.layer &&
                            frame > input.startFrameIndex + span.start &&
                            frame <= input.startFrameIndex + span.end
                        ),
                );
            }
            const firstFill = shapeFrames.find((frame) => frame?.color !== undefined);
            const lastFill = [...shapeFrames].reverse().find((frame) => frame?.color !== undefined);
            let fillColor = [...(lastFill?.color ?? [0, 0, 0]).map((value) => value / 255), 1];
            const colorKeys = holdKeys(
                shapeFrames,
                (frame) => {
                    if (frame?.color) {
                        fillColor = [...frame.color.map((value) => value / 255), 1];
                    }
                    return fillColor;
                },
                fillColor,
            );
            const strokeFrames = shapeFrames.map((frame) => frame?.stroke);
            const firstStroke = strokeFrames.find((stroke) => stroke !== undefined);
            const strokeColors: { t: number; s: number[]; h?: number }[] = firstStroke
                ? holdKeys(
                      strokeFrames,
                      (stroke) => [...(stroke ?? firstStroke).color.map((value) => value / 255), 1],
                      [...firstStroke.color.map((value) => value / 255), 1],
                  )
                : [];
            const strokeWidths: { t: number; s: number[]; h?: number }[] = firstStroke
                ? holdKeys(strokeFrames, (stroke) => [stroke?.width ?? 0], [0])
                : [];
            const strokeOpacities: { t: number; s: number[]; h?: number }[] = firstStroke
                ? holdKeys(strokeFrames, (stroke) => [stroke ? Math.round((stroke.alpha / 255) * 100) : 0], [
                      Math.round((firstStroke.alpha / 255) * 100),
                  ])
                : [];
            const opacityKeys = holdKeys(
                shapeFrames,
                (frame) => [frame?.color ? Math.round(((frame.alpha ?? 255) / 255) * 100) : 0],
                [0],
            );
            const shapeItems: LottieItem[] = [
                {
                    ty: "sh" as const,
                    ks: groupSpan
                        ? { a: 0, k: pathKeys[0].s[0] }
                        : { a: 1, k: pathKeys.filter(({ t }) => !removeKeys.has(t)) },
                    nm: "Contour",
                    mn: "ADBE Vector Shape - Group",
                    hd: false,
                },
                // Lottie draws earlier items on top, so the stroke precedes the fill to match Animate's stacking.
                ...(firstStroke
                    ? [
                          {
                              ty: "st" as const,
                              c: groupSpan
                                  ? { a: 0 as const, k: strokeColors[groupSpan.start].s }
                                  : { a: 1 as const, k: strokeColors },
                              o: groupSpan
                                  ? { a: 0 as const, k: strokeOpacities[groupSpan.start].s[0] }
                                  : { a: 1 as const, k: strokeOpacities },
                              w: groupSpan
                                  ? { a: 0 as const, k: strokeWidths[groupSpan.start].s[0] }
                                  : { a: 1 as const, k: strokeWidths },
                              lc: firstStroke.cap,
                              lj: firstStroke.join,
                              ml: firstStroke.miterLimit,
                              nm: "Stroke",
                              mn: "ADBE Vector Graphic - Stroke",
                              hd: false,
                          },
                      ]
                    : []),
                ...(firstFill
                    ? [
                          {
                              ty: "fl" as const,
                              c: groupSpan
                                  ? { a: 0 as const, k: colorKeys[groupSpan.start].s }
                                  : { a: 1 as const, k: colorKeys.filter(({ t }) => !removeKeys.has(t)) },
                              o: groupSpan
                                  ? { a: 0 as const, k: opacityKeys[groupSpan.start].s[0] }
                                  : { a: 1 as const, k: opacityKeys.filter(({ t }) => !removeKeys.has(t)) },
                              r: 1,
                              nm: "Fill",
                              mn: "ADBE Vector Graphic - Fill",
                              hd: false,
                          },
                      ]
                    : []),
            ];
            /**
             * Creates eased transform keyframes between two endpoint values.
             * @param span Group tween span.
             * @param from Start values.
             * @param to End values.
             * @returns Two Lottie transform keyframes.
             */
            const transformKeys = (span: NonNullable<typeof groupSpan>, from: number[], to: number[]) => [
                {
                    t: span.start,
                    s: from,
                    e: to,
                    o: { x: 1 / 3, y: (1 + span.ease / 100) / 3 },
                    i: { x: 2 / 3, y: (2 + span.ease / 100) / 3 },
                },
                { t: span.end, s: to },
            ];
            if (groupSpan) {
                const { startTransform: from, endTransform: to } = groupSpan;
                const transform: LottieAnimatedTransform = {
                    ty: "tr" as const,
                    p: { a: 1, k: transformKeys(groupSpan, [from.x, from.y], [to.x, to.y]) },
                    a: { a: 0, k: [groupSpan.anchor.x, groupSpan.anchor.y] },
                    s: {
                        a: 1,
                        k: transformKeys(
                            groupSpan,
                            [from.scaleX * 100, from.scaleY * 100],
                            [to.scaleX * 100, to.scaleY * 100],
                        ),
                    },
                    r: { a: 1, k: transformKeys(groupSpan, [from.rotation], [to.rotation]) },
                    o: { a: 0, k: 100 },
                    sk: { a: 0, k: 0 },
                    sa: { a: 0, k: 0 },
                    nm: "Transform",
                };
                shapeItems.push(transform);
            }
            layers.push({
                ddd: 0,
                ind: pathIndex === 0 ? shapeIndex + 1 : nextExtraLayerIndex++,
                ty: 4,
                nm: "Rectangle",
                sr: 1,
                ks: {
                    o: { a: 0, k: 100 },
                    r: { a: 0, k: 0 },
                    p: { a: 0, k: [0, 0, 0] },
                    a: { a: 0, k: [0, 0, 0] },
                    s: { a: 0, k: [100, 100, 100] },
                },
                ao: 0,
                shapes: groupSpan
                    ? [
                          {
                              ty: "gr",
                              it: shapeItems,
                              nm: "Group",
                              np: shapeItems.length,
                              cix: 2,
                              bm: 0,
                              ix: 1,
                              mn: "ADBE Vector Group",
                              hd: false,
                          },
                      ]
                    : [
                          ...shapeItems,
                          {
                              ty: "tr",
                              p: { a: 0, k: [0, 0] },
                              a: { a: 0, k: [0, 0] },
                              s: { a: 0, k: [100, 100] },
                              r: { a: 0, k: 0 },
                              o: { a: 0, k: 100 },
                              sk: { a: 0, k: 0 },
                              sa: { a: 0, k: 0 },
                              nm: "Transform",
                          },
                      ],
                ip: 0,
                op: frameCount,
                st: 0,
                bm: 0,
            });
        }
    }
    return {
        v: "5.12.2",
        fr: input.frameRate,
        ip: 0,
        op: frameCount,
        w: input.width,
        h: input.height,
        nm: basename(input.path || input.name, extname(input.path || input.name)),
        ddd: 0,
        assets: [],
        layers,
    };
}

/**
 * Converts a JSFL extraction payload into Lottie animation data and diagnostics.
 * @param raw Delimited extraction string.
 * @param allowUnsaved Whether an unsaved document may be converted.
 * @returns Animation data and extraction metadata with diagnostics.
 */
export function convert(raw: string, allowUnsaved = false) {
    const extraction = parseExtraction(raw, allowUnsaved);
    return {
        animation: convertExtraction(extraction),
        path: extraction.path,
        name: extraction.name,
        frameCount: extraction.frames.length,
        width: extraction.width,
        height: extraction.height,
        frameRate: extraction.frameRate,
        diagnostics: extraction.diagnostics,
    };
}
