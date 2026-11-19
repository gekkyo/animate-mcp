import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerToolDefinition, type ToolDefinition, type ToolDeps } from "../core/shared.js";

// The JSFL entry repeats this limit (`lastFrame - firstFrame + 1 > 240`) so it can refuse before reading frames.
const MAX_FRAMES = 240;
const EXPORT_LOTTIE_RESULT = z.string();
const EXPORT_LOTTIE_INPUT = {
    outputDir: z
        .string()
        .min(1)
        .optional()
        .describe("Absolute output folder; defaults to a lottie folder beside the saved FLA"),
    onConflict: z
        .enum(["rename", "overwrite"])
        .default("rename")
        .describe("Rename existing files or explicitly overwrite"),
    startFrame: z.number().int().positive().optional().describe("First frame to export, 1-based and inclusive"),
    endFrame: z.number().int().positive().optional().describe("Last frame to export, 1-based and inclusive"),
};

type ExportShape = {
    layer: string;
    color?: [number, number, number];
    alpha?: number;
    closed: boolean;
    stroke?: {
        color: [number, number, number];
        alpha: number;
        width: number;
        cap: number;
        join: number;
        miterLimit: number;
    };
    vertices: [number, number][];
    inTangents: [number, number][];
    outTangents: [number, number][];
};
type ExportFrame = Record<string, ExportShape | undefined>;
type LottieDiagnostic = { frame: number; layer: string; kind: string };

/**
 * Returns the relative Lottie tangent from a vertex toward a quadratic control point.
 * @param from Source vertex.
 * @param control Point carrying the quadratic control coordinates.
 * @returns Relative tangent vector.
 */
const toward = (from: number[], control: number[]): [number, number] => [
    ((control[2] - from[0]) * 2) / 3,
    ((control[3] - from[1]) * 2) / 3,
];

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
// See docs/lottie-diagnostics.md for diagnostic kinds and precedence.

/**
 * Parses a decimal or hexadecimal Animate fill color and optional alpha.
 * @param value Fill color read from Animate.
 * @returns RGB byte values.
 */
function parseFillColor(value: string): { color: [number, number, number]; alpha: number } {
    const text = value.trim();
    const hex = /^(?:#|0x)([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text) ?? /^([0-9a-f]{6})$/i.exec(text);
    let number = Number.NaN;
    if (hex) {
        number = Number.parseInt(hex[1], 16);
    } else if (/^\d+$/.test(text)) {
        number = Number(text);
    }
    if (!Number.isInteger(number) || number < 0 || number > 0xffffff) {
        throw new Error(`Unsupported fill color: ${value}`);
    }
    return {
        color: [(number >> 16) & 255, (number >> 8) & 255, number & 255],
        alpha: hex?.[2] ? Number.parseInt(hex[2], 16) : 255,
    };
}

/**
 * Parses an Animate stroke color including optional trailing alpha.
 * @param value Stroke color read from Animate.
 * @returns RGB bytes and alpha byte.
 */
function parseStrokeColor(value: string): { color: [number, number, number]; alpha: number } {
    const text = value.trim();
    const hex = /^(?:#|0x)?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text);
    const color = parseFillColor(hex ? hex[1] : text).color;
    return { color, alpha: hex?.[2] ? Number.parseInt(hex[2], 16) : 255 };
}

/**
 * Parses the delimiter payload returned by the JSFL contour extraction.
 * @param raw Raw extraction string.
 * @param allowUnsaved Whether a custom output directory permits an unsaved document.
 * @returns Document metadata and per-frame rectangle data.
 */
function parseExtraction(
    raw: string,
    allowUnsaved: boolean,
): {
    path: string;
    name: string;
    frameRate: number;
    width: number;
    height: number;
    totalFrameCount: number;
    startFrameIndex: number;
    endFrameIndex: number;
    frames: ExportFrame[];
    diagnostics: LottieDiagnostic[];
} {
    const [meta, ...rows] = raw.trim().split(/\r?\n/);
    const [
        tag,
        rawPath,
        rawName,
        frameRateText,
        widthText,
        heightText,
        totalFrameCountText,
        startFrameIndexText,
        endFrameIndexText,
    ] = meta?.split("|") ?? [];
    let path: string;
    let name: string;
    try {
        path = decodeURIComponent(rawPath ?? "");
        name = decodeURIComponent(rawName ?? "");
    } catch {
        throw new Error("Animate returned invalid encoded document metadata.");
    }
    const frameRate = Number(frameRateText);
    const width = Number(widthText);
    const height = Number(heightText);
    const totalFrameCount = Number(totalFrameCountText);
    const startFrameIndex = Number(startFrameIndexText);
    const endFrameIndex = Number(endFrameIndexText);
    if (tag !== "META" || (!path && !allowUnsaved) || (!path && !name)) {
        throw new Error("Lottie export requires a saved document with a valid path.");
    }
    if (
        !Number.isFinite(frameRate) ||
        frameRate <= 0 ||
        !Number.isInteger(width) ||
        width <= 0 ||
        !Number.isInteger(height) ||
        height <= 0 ||
        !Number.isInteger(totalFrameCount) ||
        totalFrameCount <= 0 ||
        !Number.isInteger(startFrameIndex) ||
        !Number.isInteger(endFrameIndex) ||
        startFrameIndex < 0 ||
        endFrameIndex < startFrameIndex ||
        endFrameIndex >= totalFrameCount
    ) {
        throw new Error("Animate returned invalid Lottie document or frame metadata.");
    }
    if (endFrameIndex - startFrameIndex + 1 > MAX_FRAMES) {
        throw new Error(`Lottie export is limited to ${MAX_FRAMES} frames per call.`);
    }
    const frames: ExportFrame[] = Array.from({ length: endFrameIndex - startFrameIndex + 1 }, () => ({}));
    const diagnostics: LottieDiagnostic[] = [];
    for (const row of rows) {
        const fields = row.split("|");
        const rowType = fields[0];
        const frameText = fields[1];
        const absoluteFrame = Number(frameText);
        if (!Number.isInteger(absoluteFrame) || absoluteFrame < startFrameIndex || absoluteFrame > endFrameIndex) {
            throw new Error("Animate returned a row outside the requested frame range.");
        }
        if (rowType === "D") {
            const [, , rawLayer, kind] = fields;
            if (!kind) {
                throw new Error(`Animate returned an invalid diagnostic at frame ${absoluteFrame + 1}.`);
            }
            let layer: string;
            try {
                layer = decodeURIComponent(rawLayer ?? "");
            } catch {
                throw new Error("Animate returned invalid encoded layer metadata.");
            }
            diagnostics.push({ frame: absoluteFrame + 1, layer, kind });
        } else if (rowType === "S") {
            const [
                ,
                ,
                shapeIndexText,
                rawLayer,
                fill,
                orientation,
                rawPoints,
                strokeColor,
                strokeWidthText,
                capText,
                joinText,
                miterText,
            ] = fields;
            const pathIndexText = fields[12];
            let layer: string;
            try {
                layer = decodeURIComponent(rawLayer ?? "");
            } catch {
                throw new Error("Animate returned invalid encoded layer metadata.");
            }
            const shapeIndex = Number(shapeIndexText);
            const pathIndex = pathIndexText === undefined ? 0 : Number(pathIndexText);
            if (
                !Number.isInteger(shapeIndex) ||
                shapeIndex < 0 ||
                !Number.isInteger(pathIndex) ||
                pathIndex < 0 ||
                fill === undefined ||
                orientation === undefined ||
                rawPoints === undefined
            ) {
                throw new Error(`Incomplete rectangle record at frame ${absoluteFrame + 1}.`);
            }
            if (!["-1", "1", "open"].includes(orientation)) {
                throw new Error(`Invalid rectangle contour metadata at frame ${absoluteFrame + 1}.`);
            }
            const closed = orientation !== "open";
            const points = rawPoints.split(";").map((point) => point.split(",").map(Number));
            const curved = points.some((point) => point.length === 4);
            let invalidPointCount = points.length < 2;
            if (closed && !curved) {
                invalidPointCount = points.length !== 4;
            }
            if (
                invalidPointCount ||
                points.some(
                    (point) =>
                        (closed ? point.length !== 2 && point.length !== 4 : point.length !== 6) ||
                        point.some((coordinate) => !Number.isFinite(coordinate)),
                )
            ) {
                throw new Error(`Invalid contour vertices at frame ${absoluteFrame + 1}.`);
            }
            const vertices = points.map(([x, y]) => [x, y] as [number, number]);
            const inTangents = points.map((point): [number, number] => {
                if (!closed) {
                    return toward(point, [point[0], point[1], point[2], point[3]]);
                }
                return point.length === 4 ? toward(point, point) : [0, 0];
            });
            const outTangents = points.map((point, index): [number, number] => {
                if (!closed) {
                    return toward(point, [point[0], point[1], point[4], point[5]]);
                }
                const next = points[(index + 1) % points.length];
                return next.length === 4 ? toward(point, next) : [0, 0];
            });
            const localFrame = absoluteFrame - startFrameIndex;
            const slot = `${shapeIndex}:${pathIndex}`;
            if (frames[localFrame][slot]) {
                throw new Error(`Animate returned duplicate shape slot ${slot} at frame ${absoluteFrame + 1}.`);
            }
            const shape: ExportShape = {
                layer,
                ...(fill ? parseFillColor(fill) : {}),
                closed,
                vertices,
                inTangents,
                outTangents,
            };
            if (strokeColor) {
                const width = Number(strokeWidthText);
                // unverified: The numeric cap/join enum appearance is not pixel-rendered against Animate.
                const cap = ({ none: 1, round: 2, square: 3 } as Record<string, number>)[capText ?? ""];
                const join = ({ miter: 1, round: 2, bevel: 3 } as Record<string, number>)[joinText ?? ""];
                const miterLimit = Number(miterText);
                if (
                    !Number.isFinite(width) ||
                    width <= 0 ||
                    cap === undefined ||
                    join === undefined ||
                    !Number.isFinite(miterLimit) ||
                    miterLimit <= 0
                ) {
                    throw new Error(`Animate returned unsupported stroke metadata at frame ${absoluteFrame + 1}.`);
                }
                shape.stroke = {
                    ...parseStrokeColor(strokeColor),
                    width,
                    cap,
                    join,
                    miterLimit,
                };
            }
            frames[localFrame][slot] = shape;
        } else {
            throw new Error("Animate returned an unknown Lottie extraction record.");
        }
    }
    const uniqueDiagnostics = [...new Map(diagnostics.map((item) => [JSON.stringify(item), item])).values()];
    return {
        path,
        name,
        frameRate,
        width,
        height,
        totalFrameCount,
        startFrameIndex,
        endFrameIndex,
        frames,
        diagnostics: uniqueDiagnostics,
    };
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
                        ks: { a: 1, k: pathKeys },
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
                                  c: { a: 1, k: colorKeys },
                                  o: { a: 1, k: opacityKeys },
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

export const exportLottieTool: ToolDefinition<typeof EXPORT_LOTTIE_INPUT> = {
    name: "export_lottie",
    description:
        "Exports the active document's current timeline, or an inclusive 1-based startFrame/endFrame range, as Lottie JSON (maximum 240 frames). By default it writes to a lottie folder beside the saved FLA; absolute outputDir can choose another folder and allows an unsaved document. Existing files are renamed with a number unless onConflict is explicitly overwrite. Single-contour paths with optional solid fills and uniform solid strokes (including alpha) are exported; open chains, branches and disjoint subpaths are split into capped open paths, and closed curved paths use exact quadratic-to-cubic conversion. Graphic/MovieClip symbols are recursively flattened with composed matrices; MovieClip frame-script playback is limited and runtime-unverified (see docs/lottie-diagnostics.md; VM evidence: server/test/timeline/export-lottie.test.ts). Unsupported elements are skipped and returned as frame/layer/kind diagnostics. Holes, cycles within open paths, unsupported symbol types and non-similarity composed transforms on stroked paths remain unsupported. It restores the current frame and does not change selection or layer locks.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    guidance: {
        basic: "- Use export_lottie to write the active document's current timeline or frame range to Lottie JSON; review diagnostics for skipped content.",
        notes: "Real-Animate verification confirmed contour reads without beginEdit, Edge stroke fields (color, thickness, capType, joinType, miterLimit), Edge.getControl(1) quadratic controls, and symbol-local contour coordinates transformed by the instance matrix. Strokes require one matching solid stroke on every edge; widths on similarity-transformed symbols are scaled uniformly. Unsupported symbol contents are returned as diagnostics.",
    },
    inputSchema: EXPORT_LOTTIE_INPUT,
    run: async ({ outputDir, onConflict, startFrame, endFrame }, deps: ToolDeps) => {
        if (outputDir && !isAbsolute(outputDir)) {
            throw new Error("outputDir must be an absolute path.");
        }
        if (startFrame !== undefined && endFrame !== undefined) {
            if (endFrame < startFrame) {
                throw new Error("startFrame must be less than or equal to endFrame.");
            }
            if (endFrame - startFrame + 1 > MAX_FRAMES) {
                throw new Error(`Lottie export is limited to ${MAX_FRAMES} frames per call.`);
            }
        }
        const raw = await deps.jsfl.run(
            "timeline/export-lottie",
            {
                __allowUnsaved: Boolean(outputDir),
                __startFrame: startFrame ?? null,
                __endFrame: endFrame ?? null,
            },
            EXPORT_LOTTIE_RESULT,
        );
        const extraction = parseExtraction(raw, Boolean(outputDir));
        const outputFolder = outputDir ?? join(dirname(extraction.path), "lottie");
        const outputName = `${basename(extraction.path ? extraction.path : extraction.name, extname(extraction.path || extraction.name))}.json`;
        const outputPath = join(outputFolder, outputName);
        await mkdir(dirname(outputPath), { recursive: true });
        const content = `${JSON.stringify(convertExtraction(extraction), null, 2)}\n`;
        let writtenPath = outputPath;
        if (onConflict === "overwrite") {
            // Write beside the target, then rename, so a failed write never truncates the existing file.
            const temporaryPath = `${writtenPath}.${process.pid}.tmp`;
            try {
                await writeFile(temporaryPath, content);
                await rename(temporaryPath, writtenPath);
            } catch (error) {
                await rm(temporaryPath, { force: true });
                throw error;
            }
        } else {
            let suffix = 1;
            while (true) {
                writtenPath =
                    suffix === 1 ? outputPath : join(outputFolder, `${basename(outputName, ".json")}-${suffix}.json`);
                try {
                    await writeFile(writtenPath, content, { flag: "wx" });
                    break;
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                        throw error;
                    }
                    suffix++;
                }
            }
        }
        return {
            data: {
                path: writtenPath,
                frameCount: extraction.frames.length,
                width: extraction.width,
                height: extraction.height,
                frameRate: extraction.frameRate,
                diagnostics: extraction.diagnostics,
            },
        };
    },
};

/**
 * Registers the export_lottie tool with the MCP server.
 * @param server MCP server to register against.
 * @param deps Tool dependencies used by the tool.
 */
export function registerExportLottie(server: McpServer, deps: ToolDeps): void {
    registerToolDefinition(server, exportLottieTool, deps);
}
