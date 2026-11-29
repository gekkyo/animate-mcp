/** META: path, name, frameRate, width, height, totalFrameCount, startFrameIndex, endFrameIndex; D: frame, encoded layer, kind, reason (an unencoded token, empty when the kind has none); S: frame, shapeIndex, encoded layer, fill, orientation, points, strokeColor, strokeWidth, cap, join, miterLimit, pathIndex; a fill is a solid color, empty, or `gf,<1|2>,<colors>,<positions>,<a>;<b>;<c>;<d>;<tx>;<ty>,<extend|repeat|reflect>` (a static gradient over the 819.2 gradient space); K: frame, shapeIndex, mask orientation (1 or -1), points (one closed contour attached as that shape layer's mask in the stage or a symbol section; one row per exported frame, and a straight contour may have any vertex count from 3 up because a Shape-tweened mask changes it per frame; identical rows are a static mask, differing rows are those per-frame contours); O: frame, sibling slot, layer opacity 0-100 (a flattened layer's alpha, or an instance slot's keyed opacity); C: start frame, end frame, sibling slot, then `frame,value,nextDelta,nextValue,previousDelta,previousValue` keys separated by `;` (a Motion alpha curve with frame-relative handle times); E: start frame, end frame, shape index, ease; G: start frame, end frame, shape index, ease, pivot x/y, start and end x/y/rotation/scaleX/scaleY, encoded item; A: encoded symbol id, encoded symbol name, symbol frame count, viewport offset x/y; I: sibling index, encoded symbol id, encoded instance name, playback, first frame, visible start, visible end (exclusive), matrix a/b/c/d/tx/ty, instance alpha 0-100, and for movieclip only the simulated playhead per visible frame (comma-separated). An A row starts a symbol section whose S/K/O/E/G/D rows use the stage grammar in symbol-local frames; its K contours are symbol-local and its I rows are nested instances. Stage rows precede the A sections. Playback is loop, once, single or movieclip. An instance's visible range is scope-local and must lie inside the parent scope. The viewport offset is non-negative and moves the definition's content into a non-negative precomp viewport. Encoded text uses encodeURIComponent. */
/** Animate playback modes carried by an I row; a MovieClip follows its runtime playhead. */
export type SymbolPlayback = "loop" | "once" | "single" | "movieclip";
const PLAYBACKS: SymbolPlayback[] = ["loop", "once", "single", "movieclip"];

/** One gradient stop read from Animate: a 0-255 position, RGB bytes and an alpha byte. */
export type ExportGradientStop = { position: number; color: [number, number, number]; alpha: number };
/**
 * A static Animate gradient fill. The matrix is in the scope's coordinates and maps the fixed
 * Animate gradient space to that scope.
 */
export type ExportGradient = {
    type: 1 | 2;
    stops: ExportGradientStop[];
    matrix: InstanceMatrix;
    overflow: "extend" | "repeat" | "reflect";
};
export type ExportShape = {
    layer: string;
    color?: [number, number, number];
    alpha?: number;
    gradient?: ExportGradient;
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
    /** Item the span belongs to: a span only animates the run of that item. */
    item: string;
    anchor: { x: number; y: number };
    startTransform: { x: number; y: number; rotation: number; scaleX: number; scaleY: number };
    endTransform: { x: number; y: number; rotation: number; scaleX: number; scaleY: number };
};
/** One Animate element matrix in the order the I row carries it. */
export type InstanceMatrix = { a: number; b: number; c: number; d: number; tx: number; ty: number };
export type ExportInstance = {
    index: number;
    symbol: string;
    name: string;
    playback: SymbolPlayback;
    firstFrame: number;
    /** First scope-local frame the instance is visible, inclusive. */
    visibleStart: number;
    /** Last scope-local frame the instance is visible, exclusive. */
    visibleEnd: number;
    matrix: InstanceMatrix;
    /** Instance alpha (Animate's Color effect alpha) as a 0-100 layer opacity. */
    alpha: number;
    /** A MovieClip's runtime playhead at each visible frame, in visible-range order. */
    playheads?: number[];
};
/** One flattened layer's alpha at one scope-local frame. */
export type LayerOpacity = { frame: number; slot: number; alpha: number };
/** One mask row: the mask contour at one exported frame, attached to that scope's shape slot. */
export type ExportMask = {
    frame: number;
    slot: number;
    /** Entry position on that frame; adds first, then subtracts. */
    index: number;
    /** Lottie mask mode: additive union or subtractive hole. */
    mode: "a" | "s";
    shape: ExportShape;
};
/** One Motion alpha curve key: frame, value and its outgoing/incoming handles in frames. */
export type LayerOpacityCurveKey = {
    frame: number;
    value: number;
    nextDelta: number;
    nextValue: number;
    previousDelta: number;
    previousValue: number;
};
/** A Motion alpha curve over one flattened layer slot. */
export type LayerOpacityCurve = { start: number; end: number; slot: number; keys: LayerOpacityCurveKey[] };
/** One Motion transform curve key: frame, x/y values, hold flag and outgoing/incoming handles. */
export type MotionTransformCurveKey = {
    frame: number;
    x: number;
    y: number;
    /** True for a baked hold key (handles are ignored). */
    hold: boolean;
    nextDelta: number;
    nextX: number;
    nextY: number;
    previousDelta: number;
    previousX: number;
    previousY: number;
};
/** A Motion transform curve over one instance slot: position, rotation or scale. */
export type MotionTransformCurve = {
    start: number;
    end: number;
    slot: number;
    property: "p" | "r" | "s";
    keys: MotionTransformCurveKey[];
};
/** A Motion transform point (the pivot rotation and scale act about) in asset space. */
export type MotionTransformAnchor = { start: number; slot: number; x: number; y: number };
/** A symbol definition: its own timeline of contours, spans and nested instances in symbol-local time. */
export type ExportSymbol = {
    id: string;
    name: string;
    frames: ExportFrame[];
    easeSpans: EaseSpan[];
    groupSpans: GroupSpan[];
    instances: ExportInstance[];
    masks: ExportMask[];
    opacities: LayerOpacity[];
    opacityCurves: LayerOpacityCurve[];
    transformCurves: MotionTransformCurve[];
    transformAnchors: MotionTransformAnchor[];
    diagnostics: LottieDiagnostic[];
    /** Non-negative shift that moves the definition's content into a precomp viewport. */
    offsetX: number;
    offsetY: number;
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
 * Parses one static gradient fill from an S row.
 * @param text Gradient descriptor: `gf,<1|2>,<colors>,<positions>,<matrix>,<extend|reflect>`.
 * @param where Scope description used in errors.
 * @returns Parsed gradient.
 */
function parseGradientFill(text: string, where: string): ExportGradient {
    const segments = text.split(",");
    if (segments.length !== 6) {
        throw new Error(`Animate returned an invalid Lottie gradient fill ${where}.`);
    }
    const [, rawType, rawColors, rawPositions, rawMatrix, rawOverflow] = segments;
    const type = Number(rawType);
    if (type !== 1 && type !== 2) {
        throw new Error(`Animate returned an unsupported Lottie gradient type ${where}.`);
    }
    const colorTexts = rawColors.split(";");
    const positionTexts = rawPositions.split(";");
    if (colorTexts.length !== positionTexts.length || colorTexts.length < 2 || colorTexts.length > 15) {
        throw new Error(`Animate returned an invalid Lottie gradient stop count ${where}.`);
    }
    let previous = -1;
    const stops = colorTexts.map((colorText, index) => {
        let parsed: { color: [number, number, number]; alpha: number };
        try {
            parsed = parseFillColor(colorText);
        } catch {
            throw new Error(`Animate returned an unsupported Lottie gradient stop ${where}.`);
        }
        const position = Number(positionTexts[index]);
        if (
            !positionTexts[index].trim() ||
            !Number.isFinite(position) ||
            position < 0 ||
            position > 255 ||
            position < previous
        ) {
            throw new Error(`Animate returned an invalid Lottie gradient stop position ${where}.`);
        }
        previous = position;
        return { position, color: parsed.color, alpha: parsed.alpha };
    });
    const matrixTexts = rawMatrix.split(";");
    const matrix = matrixTexts.map(Number);
    if (
        matrix.length !== 6 ||
        matrixTexts.some((value) => !value.trim()) ||
        matrix.some((value) => !Number.isFinite(value))
    ) {
        throw new Error(`Animate returned an invalid Lottie gradient matrix ${where}.`);
    }
    const [a, b, c, d, tx, ty] = matrix;
    if (rawOverflow !== "extend" && rawOverflow !== "repeat" && rawOverflow !== "reflect") {
        throw new Error(`Animate returned an unsupported Lottie gradient overflow ${where}.`);
    }
    return { type, stops, matrix: { a, b, c, d, tx, ty }, overflow: rawOverflow };
}

/**
 * Parses one contour point list into Lottie vertices and relative tangents.
 * Shared by shape and mask rows so both accept exactly the same point grammar.
 * @param rawPoints Semicolon-separated points with optional quadratic controls.
 * @param closed Whether the contour is closed.
 * @param where Scope description used in errors.
 * @param allowPolygon Whether a straight closed contour may have any vertex count from 3 up (a
 *     Shape-tweened mask's per-frame contour) instead of the four-corner rectangle.
 * @returns Vertices and incoming/outgoing relative tangents.
 */
function parseContourGeometry(
    rawPoints: string,
    closed: boolean,
    where: string,
    allowPolygon = false,
): { vertices: [number, number][]; inTangents: [number, number][]; outTangents: [number, number][] } {
    const points = rawPoints.split(";").map((point) => point.split(",").map(Number));
    const curved = points.some((point) => point.length === 4);
    let invalidPointCount = points.length < 2;
    if (closed && !curved) {
        invalidPointCount = allowPolygon ? points.length < 3 : points.length !== 4;
    }
    if (
        invalidPointCount ||
        points.some(
            (point) =>
                (closed ? point.length !== 2 && point.length !== 4 : point.length !== 6) ||
                point.some((coordinate) => !Number.isFinite(coordinate)),
        )
    ) {
        throw new Error(`Invalid contour vertices ${where}.`);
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
    return { vertices, inTangents, outTangents };
}

/**
 * Parses one contour record shared by the stage and symbol scopes.
 * @param fields Row fields.
 * @param start Index of the shape-index field: frames precede it in both scopes.
 * @param where Scope description used in errors.
 * @returns Shape index, path index and parsed contour.
 */
function parseShapeRow(
    fields: string[],
    start: number,
    where: string,
): { shapeIndex: number; pathIndex: number; shape: ExportShape } {
    // 13 columns is the full row (12 is the legacy one without a path index); extras are not this grammar.
    if (fields.length > start + 11) {
        throw new Error(`Incomplete rectangle record ${where}.`);
    }
    const rawLayer = fields[start + 1];
    const fill = fields[start + 2];
    const orientation = fields[start + 3];
    const rawPoints = fields[start + 4];
    const strokeColor = fields[start + 5];
    const strokeWidthText = fields[start + 6];
    const capText = fields[start + 7];
    const joinText = fields[start + 8];
    const miterText = fields[start + 9];
    const pathIndexText = fields[start + 10];
    let layer: string;
    try {
        layer = decodeURIComponent(rawLayer ?? "");
    } catch {
        throw new Error("Animate returned invalid encoded layer metadata.");
    }
    const shapeIndex = Number(fields[start]);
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
        throw new Error(`Incomplete rectangle record ${where}.`);
    }
    if (!["-1", "1", "open"].includes(orientation)) {
        throw new Error(`Invalid rectangle contour metadata ${where}.`);
    }
    const closed = orientation !== "open";
    const geometry = parseContourGeometry(rawPoints, closed, where);
    const shape: ExportShape = {
        layer,
        closed,
        ...geometry,
    };
    if (fill.startsWith("gf,")) {
        shape.gradient = parseGradientFill(fill, where);
    } else if (fill) {
        const parsedFill = parseFillColor(fill);
        shape.color = parsedFill.color;
        shape.alpha = parsedFill.alpha;
    }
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
            throw new Error(`Animate returned unsupported stroke metadata ${where}.`);
        }
        shape.stroke = {
            ...parseStrokeColor(strokeColor),
            width,
            cap,
            join,
            miterLimit,
        };
    }
    // The JSFL reports a gradient contour with a stroke as unsupported; refuse a hand-written row
    // instead of dropping the stroke or distorting it through the gradient transform.
    if (shape.gradient && shape.stroke) {
        throw new Error(`Animate returned a gradient fill with a stroke ${where}.`);
    }
    return { shapeIndex, pathIndex, shape };
}

/**
 * Parses one mask entry row for one exported frame.
 * Each masked layer gets its own rows for one frame, adds first and then subtracts; the index
 * orders them.
 * @param fields Row fields.
 * @param localFrame Zero-based scope frame.
 * @param where Scope description used in errors.
 * @returns Masked sibling slot, entry index, mode and the closed mask contour.
 */
function parseMaskRow(fields: string[], localFrame: number, where: string): ExportMask {
    // K: frame, masked shape index, entry index, mode, orientation, points.
    const [, , slotText, indexText, mode, orientation, rawPoints] = fields;
    const slot = Number(slotText);
    const index = Number(indexText);
    if (
        fields.length !== 7 ||
        !slotText ||
        !Number.isInteger(slot) ||
        slot < 0 ||
        !indexText ||
        !Number.isInteger(index) ||
        index < 0 ||
        (mode !== "a" && mode !== "s") ||
        (orientation !== "1" && orientation !== "-1") ||
        rawPoints === undefined
    ) {
        throw new Error(`Animate returned an invalid Lottie mask${where}.`);
    }
    return {
        frame: localFrame,
        slot,
        index,
        mode,
        shape: {
            layer: "",
            closed: true,
            ...parseContourGeometry(rawPoints, true, `${where} in a mask`, true),
        },
    };
}

/**
 * Parses one Classic ease span in local frames.
 * @param fields Row fields.
 * @param frame Local start frame.
 * @param frameBase Offset from the wire frame to the local frame.
 * @param lastFrame Last local frame whose terminal key can be exported.
 * @param where Scope description used in errors.
 * @returns Local ease span.
 */
function parseEaseSpanRow(
    fields: string[],
    frame: number,
    frameBase: number,
    lastFrame: number,
    where: string,
): EaseSpan {
    // E: absolute start frame, absolute terminal frame, shape index (path 0), numeric Classic ease.
    // Compact output replaces the shape with exactly two keys, so both endpoints must lie inside
    // the scope's exported frames; its terminal frame is the last exported frame or earlier.
    const [, , rawEnd, rawIndex, rawEase] = fields;
    const terminal = Number(rawEnd) - frameBase;
    const shape = Number(rawIndex);
    const amount = Number(rawEase);
    if (
        fields.length !== 5 ||
        !rawEnd ||
        !rawIndex ||
        !rawEase ||
        !fields[1] ||
        !Number.isInteger(terminal) ||
        terminal <= frame + 1 ||
        terminal > lastFrame ||
        !Number.isInteger(shape) ||
        shape < 0 ||
        !Number.isFinite(amount) ||
        Math.abs(amount) > 100
    ) {
        throw new Error(`Animate returned an invalid Lottie ease span${where}.`);
    }
    return { start: frame, end: terminal, slot: `${shape}:0`, ease: amount };
}

/**
 * Parses one group-transform span in local frames.
 * @param fields Row fields.
 * @param frame Local start frame.
 * @param frameBase Offset from the wire frame to the local frame.
 * @param timelineEnd Exclusive local end of the scope's timeline.
 * @param where Scope description used in errors.
 * @returns Local group span.
 */
function parseGroupSpanRow(
    fields: string[],
    frame: number,
    frameBase: number,
    timelineEnd: number,
    where: string,
): GroupSpan {
    // G: absolute start frame, absolute terminal frame, shape index (path 0), numeric ease,
    // pivot x/y, start and end x/y/rotation/scaleX/scaleY, then the encoded item the span belongs
    // to (18 fields; one row format, no legacy shape).
    // Unlike E, a span may end after the exported range: its terminal transform still drives the
    // visible frames and must extend past the scope's last exported frame. It must stay inside the
    // timeline, so the largest allowed terminal is the last timeline frame.
    const [, , rawEnd, rawShape, rawEase, ...rowRest] = fields;
    const transformText = rowRest.slice(0, 12);
    const rawItem = rowRest[12];
    const terminal = Number(rawEnd) - frameBase;
    const shape = Number(rawShape);
    const amount = Number(rawEase);
    const transform = transformText.map(Number);
    // A degenerate row (terminal === start) is an explicit hold key at that frame. A span itself
    // still needs at least two frames.
    const isHold = terminal === frame;
    if (
        fields.length !== 18 ||
        !rawEnd ||
        !rawShape ||
        !rawEase ||
        !fields[1] ||
        !Number.isInteger(terminal) ||
        (!isHold && terminal <= frame + 1) ||
        terminal >= timelineEnd ||
        !Number.isInteger(shape) ||
        shape < 0 ||
        !Number.isFinite(amount) ||
        Math.abs(amount) > 100 ||
        transform.length !== 12 ||
        transform.some((value) => !Number.isFinite(value)) ||
        !rawItem
    ) {
        throw new Error(`Animate returned an invalid Lottie group span ${where}.`);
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
    return {
        start: frame,
        end: terminal,
        slot: `${shape}:0`,
        ease: amount,
        item: decodeURIComponent(rawItem),
        anchor: { x: transform[0], y: transform[1] },
        startTransform: key(2),
        endTransform: key(7),
    };
}

/**
 * Parses one diagnostic row in local frames.
 * @param fields Row fields.
 * @param frame Local frame.
 * @returns Diagnostic with a 1-based frame number.
 */
function parseDiagnosticRow(fields: string[], frame: number): LottieDiagnostic {
    const [, , rawLayer, kind, reason] = fields;
    if (fields.length !== 5 || !kind || (kind === "tween-baked" && !reason)) {
        throw new Error(`Animate returned an invalid diagnostic at frame ${frame + 1}.`);
    }
    let layer: string;
    try {
        layer = decodeURIComponent(rawLayer ?? "");
    } catch {
        throw new Error("Animate returned invalid encoded layer metadata.");
    }
    return { frame: frame + 1, layer, kind, ...(reason ? { reason } : {}) };
}

/**
 * Parses one flattened layer's opacity row in local frames.
 * @param fields Row fields.
 * @param localFrame Scope-local frame.
 * @returns Layer opacity entry.
 */
function parseOpacityRow(fields: string[], localFrame: number): LayerOpacity {
    const [, , slotText, alphaText] = fields;
    const slot = Number(slotText);
    const alpha = Number(alphaText);
    if (
        fields.length !== 4 ||
        !slotText ||
        !Number.isInteger(slot) ||
        slot < 0 ||
        !alphaText ||
        !Number.isFinite(alpha) ||
        alpha < 0 ||
        alpha > 100
    ) {
        throw new Error(`Animate returned an invalid Lottie layer opacity at frame ${localFrame + 1}.`);
    }
    return { frame: localFrame, slot, alpha };
}

/**
 * Parses one Motion alpha curve row in local frames.
 * @param fields Row fields.
 * @param frameBase Offset from the wire frame to the local frame.
 * @returns Parsed layer opacity curve.
 */
function parseOpacityCurveRow(fields: string[], frameBase: number): LayerOpacityCurve {
    const [, startText, endText, slotText, keyText] = fields;
    const start = Number(startText) - frameBase;
    const end = Number(endText) - frameBase;
    const slot = Number(slotText);
    if (
        fields.length !== 5 ||
        !startText ||
        !endText ||
        !slotText ||
        !keyText ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        !Number.isInteger(slot) ||
        slot < 0 ||
        end <= start
    ) {
        throw new Error(`Animate returned an invalid Lottie layer opacity curve at frame ${startText ?? "?"}.`);
    }
    const keys = keyText.split(";").map((part) => {
        const values = part.split(",").map(Number);
        if (values.length !== 6 || values.some((value) => !Number.isFinite(value))) {
            throw new Error(`Animate returned invalid Lottie layer opacity curve keys at frame ${startText}.`);
        }
        return {
            frame: values[0] - frameBase,
            value: values[1],
            nextDelta: values[2],
            nextValue: values[3],
            previousDelta: values[4],
            previousValue: values[5],
        };
    });
    const invalid =
        keys.length < 2 ||
        Math.abs(keys[0].frame - start) > 1e-6 ||
        Math.abs(keys[keys.length - 1].frame - end) > 1e-6 ||
        keys.some(
            (key, index) =>
                key.frame < start - 1e-6 ||
                key.frame > end + 1e-6 ||
                key.value < 0 ||
                key.value > 100 ||
                key.nextDelta < 0 ||
                key.previousDelta > 0 ||
                (index > 0 && key.frame <= keys[index - 1].frame),
        );
    if (invalid) {
        throw new Error(`Animate returned invalid Lottie layer opacity curve keys at frame ${startText}.`);
    }
    return { start, end, slot, keys };
}

/**
 * Parses one Motion transform anchor row.
 * @param fields Row fields.
 * @param frameBase Offset from the wire frame to the local frame.
 * @returns Parsed transform point in asset space.
 */
function parseTransformAnchorRow(fields: string[], frameBase: number): MotionTransformAnchor {
    const [, startText, slotText, xText, yText] = fields;
    const start = Number(startText) - frameBase;
    const slot = Number(slotText);
    const x = Number(xText);
    const y = Number(yText);
    if (
        fields.length !== 5 ||
        !startText ||
        !slotText ||
        !xText ||
        !yText ||
        !Number.isFinite(start) ||
        !Number.isInteger(slot) ||
        slot < 0 ||
        !Number.isFinite(x) ||
        !Number.isFinite(y)
    ) {
        throw new Error(`Animate returned an invalid Lottie Motion transform point at slot ${slotText ?? "?"}.`);
    }
    return { start, slot, x, y };
}

/**
 * Parses one Motion transform curve row in local frames.
 * @param fields Row fields.
 * @param frameBase Offset from the wire frame to the local frame.
 * @returns Parsed position, rotation or scale curve.
 */
function parseTransformCurveRow(fields: string[], frameBase: number): MotionTransformCurve {
    const [, startText, endText, slotText, propertyText, keyText] = fields;
    const start = Number(startText) - frameBase;
    const end = Number(endText) - frameBase;
    const slot = Number(slotText);
    const property = propertyText as MotionTransformCurve["property"];
    if (
        fields.length !== 6 ||
        !startText ||
        !endText ||
        !slotText ||
        !keyText ||
        (property !== "p" && property !== "r" && property !== "s") ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        !Number.isInteger(slot) ||
        slot < 0 ||
        end <= start
    ) {
        throw new Error(`Animate returned an invalid Lottie Motion transform curve at frame ${startText ?? "?"}.`);
    }
    const keys = keyText.split(";").map((part) => {
        const values = part.split(",").map(Number);
        if (values.length !== 10 || values.some((value) => !Number.isFinite(value))) {
            throw new Error(`Animate returned invalid Lottie Motion transform keys at frame ${startText}.`);
        }
        if (values[3] !== 0 && values[3] !== 1) {
            throw new Error(`Animate returned invalid Lottie Motion transform keys at frame ${startText}.`);
        }
        return {
            frame: values[0] - frameBase,
            x: values[1],
            y: values[2],
            hold: values[3] === 1,
            nextDelta: values[4],
            nextX: values[5],
            nextY: values[6],
            previousDelta: values[7],
            previousX: values[8],
            previousY: values[9],
        };
    });
    /**
     * Tells whether one curve segment can be written as one Lottie easing.
     * @param key Segment start key.
     * @param next Segment end key.
     * @returns True when the handles and the shared X/Y easing are valid.
     */
    const validSegment = (key: MotionTransformCurveKey, next: MotionTransformCurveKey) => {
        const duration = next.frame - key.frame;
        if (!(duration > 0) || key.nextDelta < -1e-6 || key.nextDelta > duration + 1e-6) {
            return false;
        }
        if (next.previousDelta > 1e-6 || next.previousDelta < -duration - 1e-6) {
            return false;
        }
        if (property === "r") {
            return true;
        }
        const deltaX = next.x - key.x;
        const deltaY = next.y - key.y;
        const flatX = Math.abs(deltaX) < 1e-9;
        const flatY = Math.abs(deltaY) < 1e-9;
        // Both flat holds; one flat dimension borrows the moving dimension's easing.
        if (flatX || flatY) {
            return true;
        }
        const outYx = (key.nextX - key.x) / deltaX;
        const outYy = (key.nextY - key.y) / deltaY;
        const inYx = (next.previousX - key.x) / deltaX;
        const inYy = (next.previousY - key.y) / deltaY;
        return Math.abs(outYx - outYy) <= 1e-4 && Math.abs(inYx - inYy) <= 1e-4;
    };
    const invalid =
        keys.length < 2 ||
        Math.abs(keys[0].frame - start) > 1e-6 ||
        Math.abs(keys[keys.length - 1].frame - end) > 1e-6 ||
        keys.some((key, index) => index > 0 && key.frame <= keys[index - 1].frame) ||
        keys.some((key, index) => index < keys.length - 1 && !key.hold && !validSegment(key, keys[index + 1]));
    if (invalid) {
        throw new Error(`Animate returned invalid Lottie Motion transform keys at frame ${startText}.`);
    }
    return { start, end, slot, property, keys };
}

/**
 * Adds one Motion transform point row to a scope, refusing a duplicate slot/start.
 * @param anchors Scope transform points.
 * @param fields Row fields.
 * @param frameBase Offset from the wire frame to the local frame.
 * @param where Scope description used in errors.
 */
function pushTransformAnchor(
    anchors: MotionTransformAnchor[],
    fields: string[],
    frameBase: number,
    where: string,
): void {
    const anchor = parseTransformAnchorRow(fields, frameBase);
    if (anchors.some((entry) => entry.start === anchor.start && entry.slot === anchor.slot)) {
        throw new Error(`Animate returned duplicate Lottie Motion transform point ${anchor.slot}${where}.`);
    }
    anchors.push(anchor);
}

/**
 * Adds one Motion transform curve row to a scope, refusing a duplicate start/slot/property.
 * @param curves Scope transform curves.
 * @param fields Row fields.
 * @param frameBase Offset from the wire frame to the local frame.
 * @param where Scope description used in errors.
 */
function pushTransformCurve(curves: MotionTransformCurve[], fields: string[], frameBase: number, where: string): void {
    const curve = parseTransformCurveRow(fields, frameBase);
    if (
        curves.some(
            (entry) => entry.start === curve.start && entry.slot === curve.slot && entry.property === curve.property,
        )
    ) {
        throw new Error(`Animate returned duplicate Lottie Motion transform curve ${curve.slot}${where}.`);
    }
    curves.push(curve);
}

/**
 * Parses one instance row of the current scope.
 * @param fields Row fields.
 * @param frameCount Parent scope length that the visible range must fit.
 * @returns Parsed instance.
 */
function parseInstanceRow(fields: string[], frameCount: number): ExportInstance {
    const [, indexText, rawId, rawName, playback, firstFrameText, visibleStartText, visibleEndText] = fields;
    const matrixText = fields.slice(8, 14);
    const alphaText = fields[14];
    const playheadText = fields[15];
    const index = Number(indexText);
    const firstFrame = Number(firstFrameText);
    const visibleStart = Number(visibleStartText);
    const visibleEnd = Number(visibleEndText);
    const matrix = matrixText.map(Number);
    const alpha = Number(alphaText);
    let symbol: string;
    let name: string;
    try {
        symbol = decodeURIComponent(rawId ?? "");
        name = decodeURIComponent(rawName ?? "");
    } catch {
        throw new Error("Animate returned invalid encoded Lottie symbol metadata.");
    }
    /**
     * Builds the error for a malformed instance row.
     * @returns The wire error naming this instance.
     */
    const invalidInstance = () => new Error(`Animate returned an invalid Lottie symbol instance ${name || symbol}.`);
    if (
        (fields.length !== 15 && fields.length !== 16) ||
        !indexText ||
        !Number.isInteger(index) ||
        index < 0 ||
        !symbol ||
        !name ||
        !PLAYBACKS.includes(playback as SymbolPlayback) ||
        !Number.isInteger(firstFrame) ||
        firstFrame < 0 ||
        !visibleStartText ||
        !visibleEndText ||
        !Number.isInteger(visibleStart) ||
        visibleStart < 0 ||
        !Number.isInteger(visibleEnd) ||
        visibleEnd <= visibleStart ||
        visibleEnd > frameCount ||
        matrix.length !== 6 ||
        matrixText.some((value) => !value || !Number.isFinite(Number(value))) ||
        !alphaText ||
        !Number.isFinite(alpha) ||
        alpha < 0 ||
        alpha > 100
    ) {
        throw invalidInstance();
    }
    // A MovieClip cannot be replayed without its simulated playhead per visible frame.
    let playheads: number[] | undefined;
    if (playback === "movieclip") {
        playheads = (playheadText ?? "").split(",").map(Number);
        if (
            !playheadText ||
            playheads.length !== visibleEnd - visibleStart ||
            playheads.some((value) => !Number.isInteger(value) || value < 0)
        ) {
            throw invalidInstance();
        }
    } else if (playheadText !== undefined) {
        throw invalidInstance();
    }
    const [a, b, c, d, tx, ty] = matrix;
    return {
        index,
        symbol,
        name,
        playback: playback as SymbolPlayback,
        firstFrame,
        visibleStart,
        visibleEnd,
        matrix: { a, b, c, d, tx, ty },
        alpha,
        ...(playheads ? { playheads } : {}),
    };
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
    instances: ExportInstance[];
    masks: ExportMask[];
    opacities: LayerOpacity[];
    opacityCurves: LayerOpacityCurve[];
    transformCurves: MotionTransformCurve[];
    transformAnchors: MotionTransformAnchor[];
    symbols: ExportSymbol[];
    diagnostics: LottieDiagnostic[];
} {
    const [meta, ...rows] = raw.trim().split(/\r?\n/);
    const metaFields = meta?.split("|") ?? [];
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
    ] = metaFields;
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
    if (tag !== "META" || metaFields.length !== 9 || (!path && !allowUnsaved) || (!path && !name)) {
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
    const frames: ExportFrame[] = Array.from({ length: endFrameIndex - startFrameIndex + 1 }, () => ({}));
    const diagnostics: LottieDiagnostic[] = [];
    const easeSpans: EaseSpan[] = [];
    const groupSpans: GroupSpan[] = [];
    const instances: ExportInstance[] = [];
    const masks: ExportMask[] = [];
    const opacities: LayerOpacity[] = [];
    const opacityCurves: LayerOpacityCurve[] = [];
    const transformCurves: MotionTransformCurve[] = [];
    const transformAnchors: MotionTransformAnchor[] = [];
    const symbols: ExportSymbol[] = [];
    // A section is one symbol's timeline; stage rows precede every section.
    let scope: ExportSymbol | undefined;
    for (const row of rows) {
        const fields = row.split("|");
        const rowType = fields[0];
        if (rowType === "A") {
            const [, rawId, rawName, rawFrameCount, rawOffsetX, rawOffsetY] = fields;
            let id: string;
            let name: string;
            try {
                id = decodeURIComponent(rawId ?? "");
                name = decodeURIComponent(rawName ?? "");
            } catch {
                throw new Error("Animate returned invalid encoded Lottie symbol metadata.");
            }
            const frameCount = Number(rawFrameCount);
            const offsetX = Number(rawOffsetX);
            const offsetY = Number(rawOffsetY);
            if (
                fields.length !== 6 ||
                !rawFrameCount ||
                !rawOffsetX ||
                !rawOffsetY ||
                !id ||
                !name ||
                !Number.isInteger(frameCount) ||
                frameCount < 1 ||
                !Number.isFinite(offsetX) ||
                !Number.isFinite(offsetY) ||
                offsetX < 0 ||
                offsetY < 0 ||
                symbols.some((symbol) => symbol.id === id)
            ) {
                throw new Error(`Animate returned an invalid Lottie symbol definition ${id}.`);
            }
            scope = {
                id,
                name,
                frames: Array.from({ length: frameCount }, () => ({})),
                easeSpans: [],
                groupSpans: [],
                instances: [],
                masks: [],
                opacities: [],
                opacityCurves: [],
                transformCurves: [],
                transformAnchors: [],
                diagnostics: [],
                offsetX,
                offsetY,
            };
            symbols.push(scope);
            continue;
        }
        if (rowType === "I") {
            const instance = parseInstanceRow(fields, scope ? scope.frames.length : frames.length);
            (scope ? scope.instances : instances).push(instance);
            continue;
        }
        if (scope) {
            // Symbol rows mirror stage rows in symbol-local frames; T rows carry no frame.
            if (rowType === "T") {
                pushTransformAnchor(scope.transformAnchors, fields, 0, ` in Lottie symbol ${scope.id}`);
                continue;
            }
            const localFrame = Number(fields[1]);
            if (!Number.isInteger(localFrame) || localFrame < 0 || localFrame >= scope.frames.length) {
                throw new Error(`Animate returned a row outside the timeline of Lottie symbol ${scope.id}.`);
            }
            const where = `in Lottie symbol ${scope.id}`;
            if (rowType === "S") {
                const { shapeIndex, pathIndex, shape } = parseShapeRow(
                    fields,
                    2,
                    `${where} at frame ${localFrame + 1}`,
                );
                const slot = `${shapeIndex}:${pathIndex}`;
                if (scope.frames[localFrame][slot]) {
                    throw new Error(
                        `Animate returned duplicate shape slot ${slot} ${where} at frame ${localFrame + 1}.`,
                    );
                }
                scope.frames[localFrame][slot] = shape;
            } else if (rowType === "K") {
                scope.masks.push(parseMaskRow(fields, localFrame, ` ${where} at frame ${localFrame + 1}`));
            } else if (rowType === "E") {
                scope.easeSpans.push(
                    parseEaseSpanRow(
                        fields,
                        localFrame,
                        0,
                        scope.frames.length - 1,
                        ` ${where} at frame ${localFrame + 1}`,
                    ),
                );
            } else if (rowType === "G") {
                scope.groupSpans.push(
                    parseGroupSpanRow(
                        fields,
                        localFrame,
                        0,
                        scope.frames.length,
                        `at frame ${localFrame + 1} ${where}`,
                    ),
                );
            } else if (rowType === "D") {
                scope.diagnostics.push(parseDiagnosticRow(fields, localFrame));
            } else if (rowType === "O") {
                const opacity = parseOpacityRow(fields, localFrame);
                if (scope.opacities.some((entry) => entry.frame === opacity.frame && entry.slot === opacity.slot)) {
                    throw new Error(
                        `Animate returned duplicate Lottie layer opacity ${opacity.slot}:${localFrame + 1} ${where}.`,
                    );
                }
                scope.opacities.push(opacity);
            } else if (rowType === "C") {
                const curve = parseOpacityCurveRow(fields, 0);
                if (scope.opacityCurves.some((entry) => entry.start === curve.start && entry.slot === curve.slot)) {
                    throw new Error(`Animate returned duplicate Lottie layer opacity curve ${curve.slot} ${where}.`);
                }
                scope.opacityCurves.push(curve);
            } else if (rowType === "M") {
                pushTransformCurve(scope.transformCurves, fields, 0, ` ${where}`);
            } else {
                throw new Error(`Animate returned an unknown Lottie symbol record ${rowType}.`);
            }
            continue;
        }
        if (rowType === "T") {
            pushTransformAnchor(transformAnchors, fields, startFrameIndex, "");
            continue;
        }
        const frameText = fields[1];
        const absoluteFrame = Number(frameText);
        // A group span may start before the requested range: its full-span key pair keeps every
        // exported frame on the full-export curve, so only its terminal must reach past the range start.
        const groupStartBeforeRange =
            rowType === "G" &&
            Number.isInteger(absoluteFrame) &&
            absoluteFrame >= 0 &&
            absoluteFrame < startFrameIndex &&
            Number(fields[2]) > startFrameIndex;
        if (
            !groupStartBeforeRange &&
            (!Number.isInteger(absoluteFrame) || absoluteFrame < startFrameIndex || absoluteFrame > endFrameIndex)
        ) {
            throw new Error("Animate returned a row outside the requested frame range.");
        }
        if (rowType === "D") {
            diagnostics.push(parseDiagnosticRow(fields, absoluteFrame));
        } else if (rowType === "E") {
            easeSpans.push(
                parseEaseSpanRow(fields, absoluteFrame - startFrameIndex, startFrameIndex, frames.length - 1, ""),
            );
        } else if (rowType === "G") {
            groupSpans.push(
                parseGroupSpanRow(
                    fields,
                    absoluteFrame - startFrameIndex,
                    startFrameIndex,
                    totalFrameCount - startFrameIndex,
                    `at frame ${absoluteFrame + 1}`,
                ),
            );
        } else if (rowType === "S") {
            const { shapeIndex, pathIndex, shape } = parseShapeRow(fields, 2, `at frame ${absoluteFrame + 1}`);
            const localFrame = absoluteFrame - startFrameIndex;
            const slot = `${shapeIndex}:${pathIndex}`;
            if (frames[localFrame][slot]) {
                throw new Error(`Animate returned duplicate shape slot ${slot} at frame ${absoluteFrame + 1}.`);
            }
            frames[localFrame][slot] = shape;
        } else if (rowType === "K") {
            masks.push(parseMaskRow(fields, absoluteFrame - startFrameIndex, ` at frame ${absoluteFrame + 1}`));
        } else if (rowType === "O") {
            const opacity = parseOpacityRow(fields, absoluteFrame - startFrameIndex);
            if (opacities.some((entry) => entry.frame === opacity.frame && entry.slot === opacity.slot)) {
                throw new Error(
                    `Animate returned duplicate Lottie layer opacity ${opacity.slot}:${absoluteFrame + 1}.`,
                );
            }
            opacities.push(opacity);
        } else if (rowType === "C") {
            const curve = parseOpacityCurveRow(fields, startFrameIndex);
            if (opacityCurves.some((entry) => entry.start === curve.start && entry.slot === curve.slot)) {
                throw new Error(`Animate returned duplicate Lottie layer opacity curve ${curve.slot}.`);
            }
            opacityCurves.push(curve);
        } else if (rowType === "M") {
            pushTransformCurve(transformCurves, fields, startFrameIndex, "");
        } else {
            throw new Error("Animate returned an unknown Lottie extraction record.");
        }
    }
    const definedSymbols = new Map(symbols.map((symbol) => [symbol.id, symbol.frames.length]));
    for (const instance of [...instances, ...symbols.flatMap((symbol) => symbol.instances)]) {
        const symbolFrames = definedSymbols.get(instance.symbol);
        if (symbolFrames === undefined) {
            throw new Error(`Animate returned an instance of undefined Lottie symbol ${instance.symbol}.`);
        }
        if (instance.playheads?.some((frame) => frame >= symbolFrames)) {
            throw new Error(
                `Animate returned a Lottie symbol instance ${instance.name} outside the timeline of ${instance.symbol}.`,
            );
        }
    }
    // Symbol diagnostics stay with their definition; convert() merges them after conversion.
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
        instances,
        masks,
        opacities,
        opacityCurves,
        transformCurves,
        transformAnchors,
        symbols,
        diagnostics: uniqueDiagnostics,
    };
}
