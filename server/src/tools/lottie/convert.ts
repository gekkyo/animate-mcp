import { basename, extname } from "node:path";
import { type EaseSpan, type ExportShape, parseExtraction } from "./protocol.js";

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
                        ) > 0.5,
                )
            ) {
                return false;
            }
        }
    }
    return true;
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
    const layers = [];
    for (const { key: slot, shapeIndex, pathIndex } of shapeSlots) {
        const shapeFrames: (ExportShape | undefined)[] = input.frames.map((frame) => frame[slot]);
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
                shapes: [
                    {
                        ty: "sh",
                        ks: { a: 1, k: pathKeys.filter(({ t }) => !removeKeys.has(t)) },
                        nm: "Contour",
                        mn: "ADBE Vector Shape - Group",
                        hd: false,
                    },
                    // Lottie draws earlier items on top, so the stroke precedes the fill to match Animate's stacking.
                    ...(firstStroke
                        ? [
                              {
                                  ty: "st",
                                  c: { a: 1, k: strokeColors },
                                  o: { a: 1, k: strokeOpacities },
                                  w: { a: 1, k: strokeWidths },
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
                                  ty: "fl",
                                  c: { a: 1, k: colorKeys.filter(({ t }) => !removeKeys.has(t)) },
                                  o: { a: 1, k: opacityKeys.filter(({ t }) => !removeKeys.has(t)) },
                                  r: 1,
                                  nm: "Fill",
                                  mn: "ADBE Vector Graphic - Fill",
                                  hd: false,
                              },
                          ]
                        : []),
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
