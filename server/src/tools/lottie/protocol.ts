/** META: path, name, frameRate, width, height, totalFrameCount, startFrameIndex, endFrameIndex; D: frame, encoded layer, kind, reason (an unencoded token, empty when the kind has none); S: frame, shapeIndex, encoded layer, fill, orientation, points, strokeColor, strokeWidth, cap, join, miterLimit, pathIndex. Encoded text uses encodeURIComponent. */
const MAX_FRAMES = 240;

export type ExportShape = {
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
export type ExportFrame = Record<string, ExportShape | undefined>;
export type EaseSpan = { start: number; end: number; slot: string; ease: number };
export type GroupSpan = {
    start: number;
    end: number;
    slot: string;
    ease: number;
    anchor: { x: number; y: number };
    startTransform: { x: number; y: number; rotation: number; scaleX: number; scaleY: number };
    endTransform: { x: number; y: number; rotation: number; scaleX: number; scaleY: number };
};
export type LottieDiagnostic = { frame: number; layer: string; kind: string; reason?: string };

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
export function parseExtraction(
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
    easeSpans: EaseSpan[];
    groupSpans: GroupSpan[];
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
    const easeSpans: EaseSpan[] = [];
    const groupSpans: GroupSpan[] = [];
    for (const row of rows) {
        const fields = row.split("|");
        const rowType = fields[0];
        const frameText = fields[1];
        const absoluteFrame = Number(frameText);
        if (!Number.isInteger(absoluteFrame) || absoluteFrame < startFrameIndex || absoluteFrame > endFrameIndex) {
            throw new Error("Animate returned a row outside the requested frame range.");
        }
        if (rowType === "E") {
            // E: absolute start frame, absolute terminal frame, shape index (path 0), numeric Classic ease.
            // Compact output replaces the shape with exactly two keys, so both endpoints must lie inside
            // the exported range; its terminal frame is the last exported frame or earlier.
            const [, start, end, index, ease] = fields;
            const terminal = Number(end);
            const shape = Number(index);
            const amount = Number(ease);
            if (
                fields.length !== 5 ||
                !start ||
                !end ||
                !index ||
                !ease ||
                !Number.isInteger(terminal) ||
                terminal <= absoluteFrame + 1 ||
                terminal > endFrameIndex ||
                !Number.isInteger(shape) ||
                shape < 0 ||
                !Number.isFinite(amount) ||
                Math.abs(amount) > 100
            ) {
                throw new Error("Animate returned an invalid Lottie ease span.");
            }
            easeSpans.push({
                start: absoluteFrame - startFrameIndex,
                end: terminal - startFrameIndex,
                slot: `${shape}:0`,
                ease: amount,
            });
        } else if (rowType === "G") {
            // G: absolute start frame, absolute terminal frame, shape index (path 0), numeric ease,
            // pivot x/y, then start and end x/y/rotation/scaleX/scaleY.
            // Unlike E, a span may end after the exported range: its terminal transform still drives the
            // visible frames and must extend past endFrameIndex. It must stay inside the timeline, so the
            // largest allowed terminal is the last timeline frame, totalFrameCount - 1.
            const [, , end, shapeText, easeText, ...transformText] = fields;
            const terminal = Number(end);
            const shape = Number(shapeText);
            const amount = Number(easeText);
            const transform = transformText.map(Number);
            if (
                fields.length !== 17 ||
                !end ||
                !shapeText ||
                !easeText ||
                !Number.isInteger(terminal) ||
                terminal <= absoluteFrame + 1 ||
                // A span may end after the exported range: its keys still drive the visible part.
                terminal >= totalFrameCount ||
                !Number.isInteger(shape) ||
                shape < 0 ||
                !Number.isFinite(amount) ||
                Math.abs(amount) > 100 ||
                transform.length !== 12 ||
                transform.some((value) => !Number.isFinite(value))
            ) {
                throw new Error(`Animate returned an invalid Lottie group span at frame ${absoluteFrame + 1}.`);
            }
            /**
             * Reads one transform endpoint from the validated G-row values.
             * @param offset First value index.
             * @returns Transform values.
             */
            const key = (offset: number) => ({
                x: transform[offset],
                y: transform[offset + 1],
                rotation: transform[offset + 2],
                scaleX: transform[offset + 3],
                scaleY: transform[offset + 4],
            });
            groupSpans.push({
                start: absoluteFrame - startFrameIndex,
                end: terminal - startFrameIndex,
                slot: `${shape}:0`,
                ease: amount,
                anchor: { x: transform[0], y: transform[1] },
                startTransform: key(2),
                endTransform: key(7),
            });
        } else if (rowType === "D") {
            const [, , rawLayer, kind, reason] = fields;
            if (fields.length !== 5 || !kind || (kind === "tween-baked" && !reason)) {
                throw new Error(`Animate returned an invalid diagnostic at frame ${absoluteFrame + 1}.`);
            }
            let layer: string;
            try {
                layer = decodeURIComponent(rawLayer ?? "");
            } catch {
                throw new Error("Animate returned invalid encoded layer metadata.");
            }
            diagnostics.push({ frame: absoluteFrame + 1, layer, kind, ...(reason ? { reason } : {}) });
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
        easeSpans,
        groupSpans,
        diagnostics: uniqueDiagnostics,
    };
}
