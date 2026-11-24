import { createContext, runInContext } from "node:vm";
import { bundle } from "../../src/runtime/jsfl-bundle.js";

/** Position/rotation/scale-only Motion object XML; every other channel stays at its default. */
const DEFAULT_MOTION_XML =
    '<AnimationCore TimeScale="24000" Version="1" duration="10000"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Motion_Y"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Rotation_Z"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Transformation"><Property id="Scale_X"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property><Property id="Scale_Y"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property></PropertyContainer></AnimationCore>';

/**
 * Reads the inner frame a Graphic shows after the given elapsed frames.
 * @param first Authored firstFrame.
 * @param loop Graphic loop mode.
 * @param elapsed Frames since the span start.
 * @param count Symbol frame count.
 * @returns Displayed inner frame.
 */
function displayedInnerFrame(first: number, loop: string, elapsed: number, count: number) {
    if (loop === "play once") {
        return Math.min(first + elapsed, count - 1);
    }
    if (loop === "single frame") {
        return Math.min(first, count - 1);
    }
    return (first + elapsed) % count;
}

/** One Animate tween matrix. */
export type StageMatrix = { a: number; b: number; c: number; d: number; tx: number; ty: number };

/**
 * Models the pose Animate reads from a live Motion frame.
 * A mirrored pose (negative determinant) reads rotation NaN with the two axis angles carrying the
 * flip (a -1 Scale_X reads skewX 0 / skewY 180, a -1 Scale_Y reads skewX 180 / skewY 0, and a
 * rotated mirror reads e.g. 29.86 / -150.14), while the scale magnitudes stay positive.
 * @param matrix Frame matrix.
 * @returns Pose values as the live element properties read.
 */
function motionPose(matrix: StageMatrix) {
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    const scaleX = Math.hypot(matrix.a, matrix.b);
    const scaleY = Math.hypot(matrix.c, matrix.d);
    if (determinant < 0) {
        const skewY = (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI;
        const skewX = (Math.atan2(-matrix.c, matrix.d) * 180) / Math.PI;
        return { rotation: Number.NaN, skewX, skewY, scaleX, scaleY };
    }
    const rotation = (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI;
    return { rotation, skewX: rotation, skewY: rotation, scaleX, scaleY };
}

/**
 * Defines the live Motion property reads on a stubbed instance element.
 * @param element Element stub that receives the getters.
 * @param matrixFor Reads the matrix of the frame being displayed.
 * @returns Nothing.
 */
function defineMotionPose(element: Record<string, unknown>, matrixFor: () => StageMatrix) {
    Object.defineProperties(element, {
        x: { enumerable: true, get: () => matrixFor().tx },
        y: { enumerable: true, get: () => matrixFor().ty },
        rotation: { enumerable: true, get: () => motionPose(matrixFor()).rotation },
        scaleX: { enumerable: true, get: () => motionPose(matrixFor()).scaleX },
        scaleY: { enumerable: true, get: () => motionPose(matrixFor()).scaleY },
        skewX: { enumerable: true, get: () => motionPose(matrixFor()).skewX },
        skewY: { enumerable: true, get: () => motionPose(matrixFor()).skewY },
    });
}

type TweenSpanFixture = {
    layer?: number;
    start: number;
    end: number;
    matrices: StageMatrix[];
    startColorMode?: string;
    /** Instance alpha percent on the span start keyframe (used with startColorMode alpha). */
    startColorAlphaPercent?: number;
    /** Optional color effect on the span's end keyframe. */
    endColorMode?: string;
    /** Instance alpha percent on the span end keyframe (used with endColorMode alpha). */
    endColorAlphaPercent?: number;
    /** Per-frame alpha the copy's `convertToKeyframes` writes, start..end inclusive. */
    convertedAlphaPercents?: number[];
    /** Models an unreadable alpha readback after conversion: stale keeps the start value; missing reads NaN. */
    convertAlpha?: "stale" | "missing" | "advanced";
    ease?: number;
    customEase?: boolean;
    motionObject?: boolean;
    /** Motion object XML returned for the span (defaults to a position/rotation/scale-only graph). */
    motionXML?: string;
    /** Whether the Motion XML read throws (keeps the failure visible instead of unsupported). */
    motionXMLFailure?: boolean;
    motionTweenRotate?: string;
    motionTweenRotateTimes?: number;
    libraryItem?: string;
    endLibraryItem?: string;
    symbolType?: string;
};

/**
 * Runs the production JSFL entry against minimal DOM stubs.
 * @param options Contour and timeline fixture settings.
 * @param options.edgeOverrides Per-edge Animate Edge values.
 * @param options.throwAtFrame Optional frame index whose elements getter throws.
 * @param options.fillColor Optional solid fill color.
 * @param options.interiorNoFill Whether to add an interior noFill contour.
 * @param options.duplicateSolid Whether to duplicate the solid contour.
 * @param options.multipleShapes Whether to add a second overlapping raw shape.
 * @param options.symbols Symbol instance fixtures with local timelines and transforms.
 * @param options.symbols[].frameCount Library item frame count override; `null` models an unreadable readback.
 * @param options.mainScripts Optional scripts on the first two main-timeline keyframes.
 * @param options.parentFrameCount Optional parent timeline length for symbol progression cases.
 * @param options.symbolStartFrame Parent timeline frame where the symbol exposure begins.
 * @param options.sameLayerSymbolShape Whether to combine a raw shape and symbol on one layer.
 * @param options.shapePoints Optional contour vertices for geometric fixtures.
 * @param options.contourOpen Whether contour traversal ends rather than closing.
 * @param options.openPaths Optional open contour edge graphs.
 * @param options.reverseOpenWalk Whether to reverse open graph walk order.
 * @param options.noFill Whether the contour has no fill.
 * @param options.tweenFrames Zero-based stage frames whose span is a tween.
 * @param options.elementColorMode Optional color effect on the shape element.
 * @param options.isModified Whether the document has unsaved edits.
 * @param options.noIsModified Whether the document lacks the dirty-state API.
 * @param options.openDocumentError Error raised while opening the disposable copy.
 * @param options.cleanupError Whether copy cleanup raises an error.
 * @param options.pathURI Document path override.
 * @param options.allowUnsaved Whether a no-path document is permitted.
 * @param options.startFrame First exported frame, 1-based.
 * @param options.endFrame Last exported frame, 1-based.
 * @param options.tweenSpan Tween on a stage symbol layer: frames start..end-1 read the start matrix
 *   until Animate converts them; the copy's convertToKeyframes then yields one matrix per frame, like real Animate.
 * @param options.tweenSpan.start First zero-based span frame.
 * @param options.tweenSpan.layer Zero-based stage layer index (defaults to zero).
 * @param options.tweenSpan.end Zero-based end keyframe.
 * @param options.tweenSpan.matrices Matrix per frame from start to end, inclusive.
 * @param options.tweenSpan.startColorMode Optional color effect on the start keyframe's instance.
 * @param options.tweenSpan.ease Optional numeric Classic ease.
 * @param options.tweenSpan.customEase Whether Animate reports a custom curve.
 * @param options.tweenSpan.motionObject Whether to model a Motion span through the end of its layer.
 * @param options.tweenSpan.motionTweenRotate Animate Classic rotation mode.
 * @param options.tweenSpan.motionTweenRotateTimes Animate Classic rotation turn count.
 * @param options.tweenSpan.libraryItem Library item name for this span's stage element.
 * @param options.tweenSpan.endLibraryItem Library item name for the span's terminal keyframe, when
 *   the fixture swaps the item at the end.
 * @param options.tweenSpan.symbolType Instance behavior (`symbolType`) for this span's stage element.
 * @param options.tweenSpans Several spans over the same stage layers; defaults to `[tweenSpan]`.
 * @param options.stageMatrices Per-frame element matrices for non-span frames on the first
 *   span's `layer` (default 0); the harness applies them to that one stage layer only.
 * @param options.stageColorModes Per-frame color modes for the same layer and frames as
 *   `stageMatrices` (same single-layer assumption).
 * @param options.stageAlphaPercents Per-frame instance alpha percents for the same layer and
 *   frames as `stageColorModes`.
 * @param options.convertedFrameMatrices Per-frame matrix the copy's `convertToKeyframes` writes
 *   instead of the span matrix; models a shared keyframe that reads differently per span.
 * @param options.symbols[].innerSpan Whether all but the last inner frame form one convertible tween.
 * @param options.symbols[].innerSpanStart First inner frame of that tween span (defaults to zero).
 * @param options.symbols[].innerEase Numeric Classic ease for the inner span.
 * @param options.symbols[].innerCustomEase Whether the inner span uses a custom ease.
 * @param options.symbols[].childSymbolTypes Per inner frame instance behavior override, keyed by frame.
 * @param options.symbols[].symbolTypes Per stage frame instance behavior override, keyed by frame.
 * @param options.symbols[].stageStartFrame First zero-based stage exposure frame for this symbol.
 * @param options.symbols[].stageEndFrame Last zero-based stage exposure frame for this symbol.
 * @param options.symbols[].stageLayer Zero-based stage layer shared with other symbols (defaults to one layer per symbol).
 * @param options.symbols[].shapeFrames Frames where that stage slot holds a raw shape instead of the instance.
 * @param options.symbols[].keyframes Frames that start a new keyframe on that symbol's stage layer.
 * @param options.convertFails How the copy's convertToKeyframes fails.
 * @param options.copyDir Platform path the tool passes for the disposable copy.
 * @param options.docClass AS3 document class.
 * @param options.as3SourcePath AS3 source path.
 * @param options.documentType Animate document type (`htmlcanvas` for Canvas; absent reads as AS3).
 * @param options.bakedFirstFrames Override for the converted keyframes' Graphic firstFrame values; the
 *   default is the inner frame Animate was showing at that frame.
 * @returns Raw JSFL result, runtime context, or thrown error.
 */
export async function runExportLottieJsfl(options: {
    edgeOverrides?: {
        isLine?: number;
        stroke?: unknown;
        control?: [number, number];
        controlStart?: [number, number];
        controlEnd?: [number, number];
        controlFailure?: "throw" | "non-finite";
    }[];
    throwAtFrame?: number;
    fillColor?: string;
    interiorNoFill?: boolean;
    duplicateSolid?: boolean;
    multipleShapes?: boolean;
    mainScripts?: Record<number, string>;
    parentFrameCount?: number;
    symbolStartFrame?: number;
    sameLayerSymbolShape?: boolean;
    shapePoints?: [number, number][];
    contourOpen?: boolean;
    openPaths?: {
        from: [number, number];
        to: [number, number];
        control?: [number, number];
        controlStart?: [number, number];
        controlEnd?: [number, number];
    }[][];
    reverseOpenWalk?: boolean;
    noFill?: boolean;
    tweenFrames?: number[];
    elementColorMode?: string;
    isModified?: boolean;
    noIsModified?: boolean;
    openDocumentError?: string;
    cleanupError?: boolean;
    pathURI?: string;
    allowUnsaved?: boolean;
    startFrame?: number;
    endFrame?: number;
    tweenSpan?: TweenSpanFixture;
    tweenSpans?: TweenSpanFixture[];
    stageMatrices?: Record<string, StageMatrix>;
    stageColorModes?: Record<string, string>;
    stageAlphaPercents?: Record<string, number>;
    convertedFrameMatrices?: Record<string, StageMatrix>;
    convertFails?: "throw" | "noop";
    copyDir?: string;
    docClass?: string;
    as3SourcePath?: string;
    documentType?: string;
    bakedFirstFrames?: number[];
    symbols?: {
        name: string;
        itemType?: string;
        symbolType?: string;
        firstFrame?: number;
        loop?: string;
        colorMode?: string;
        colorAlphaPercent?: number;
        childColorMode?: string;
        childColorAlphaPercent?: number;
        matrix?: { a: number; b: number; c: number; d: number; tx: number; ty: number } | null;
        onStage?: boolean;
        childMatrix?: { a: number; b: number; c: number; d: number; tx: number; ty: number };
        childStartFrame?: number;
        childFirstFrame?: number;
        childLoop?: string;
        childSymbolType?: string;
        /** Per inner frame instance behavior (`symbolType`) override, keyed by inner frame. */
        childSymbolTypes?: Record<number, string>;
        /** Per stage frame instance behavior (`symbolType`) override, keyed by stage frame. */
        symbolTypes?: Record<number, string>;
        contents?: string[][];
        /** Overrides the Library item's frameCount; `null` models an unreadable readback. */
        frameCount?: number | null;
        scripts?: Record<number, string>;
        labels?: Record<number, string>;
        labelTypes?: Record<number, string>;
        innerLayerType?: string;
        innerTween?: boolean;
        innerSpan?: boolean | "shape";
        innerSpanStart?: number;
        /** Instance color mode on the inner span's start keyframe (Classic alpha fixture). */
        innerStartColorMode?: string;
        /** Instance alpha percent on the inner span's start keyframe. */
        innerStartColorAlphaPercent?: number;
        /** Instance color mode on the inner span's end keyframe (Classic alpha fixture). */
        innerEndColorMode?: string;
        /** Instance alpha percent on the inner span's end keyframe. */
        innerEndColorAlphaPercent?: number;
        /** Converted inner alpha frames read "advanced" like real Animate, or "alpha" for the VM default. */
        innerConvertAlpha?: "advanced" | "alpha";
        /** Per inner-frame alpha the converted copy writes (start..end inclusive). */
        innerAlphaPercents?: number[];
        innerEase?: number;
        innerCustomEase?: boolean;
        /** Models one Motion span over every inner frame (terminal frame included). */
        innerMotion?: boolean;
        /** Per inner-frame matrices for an inner Motion span. */
        innerMatrices?: { a: number; b: number; c: number; d: number; tx: number; ty: number }[];
        /** Motion XML returned by an inner Motion span. */
        motionXML?: string;
        stageStartFrame?: number;
        stageEndFrame?: number;
        stageLayer?: number;
        /** Frames where this symbol's stage slot holds a raw shape instead of the instance. */
        shapeFrames?: number[];
        /** Zero-based frames that start a new keyframe on this symbol's stage layer. */
        keyframes?: number[];
        /** Matrix each stage keyframe's exposure holds, keyed by its zero-based start frame. */
        keyframeMatrices?: Record<number, { a: number; b: number; c: number; d: number; tx: number; ty: number }>;
        edgeOverrides?: {
            isLine?: number;
            stroke?: unknown;
            control?: [number, number];
            controlFailure?: "throw" | "non-finite";
        }[];
    }[];
}) {
    const source = bundle("lottie/export-lottie");
    // [layer index (-1 for a symbol timeline), from, to] for every convertToKeyframes call.
    const convertCalls: number[][] = [];
    const points =
        options.shapePoints ??
        ([
            [10, 20],
            [70, 20],
            [70, 80],
            [10, 80],
        ] as [number, number][]);
    const halfEdges = points.map((point, index) => ({
        id: index + 1,
        getVertex: () => ({ x: point[0], y: point[1] }),
        getNext: () => halfEdges[(index + 1) % halfEdges.length],
        getEdge: () => {
            const edgeOverride = options.edgeOverrides?.[index];
            const previous = points[(index + points.length - 1) % points.length];
            /**
             * Produces a stable undirected fixture ID for both half-edges.
             * @param value Endpoint coordinates.
             * @returns Coordinate key.
             */
            const endpointKey = (value: [number, number]) => `${value[0]},${value[1]}`;
            const currentKey = endpointKey(point);
            const previousKey = endpointKey(previous);
            const curveOverride = options.edgeOverrides?.some((entry) => entry.isLine === 0);
            return {
                id: currentKey < previousKey ? `${currentKey}|${previousKey}` : `${previousKey}|${currentKey}`,
                isLine: edgeOverride?.isLine ?? (curveOverride ? 0 : 1),
                stroke: null,
                ...edgeOverride,
                getControl: (point: number) => {
                    if (point === 1 && edgeOverride?.controlFailure === "throw") {
                        throw new Error("fixture control read failed");
                    }
                    if (point === 1 && edgeOverride?.controlFailure === "non-finite") {
                        return { x: Number.NaN, y: Number.NaN };
                    }
                    if (point === 0) {
                        return {
                            x: edgeOverride?.controlStart?.[0] ?? points[index][0],
                            y: edgeOverride?.controlStart?.[1] ?? points[index][1],
                        };
                    }
                    if (point === 1) {
                        return {
                            x:
                                edgeOverride?.control?.[0] ??
                                options.edgeOverrides?.find((entry) => entry.control)?.control?.[0] ??
                                points[index][0],
                            y:
                                edgeOverride?.control?.[1] ??
                                options.edgeOverrides?.find((entry) => entry.control)?.control?.[1] ??
                                points[index][1],
                        };
                    }
                    return {
                        x: edgeOverride?.controlEnd?.[0] ?? previous[0],
                        y: edgeOverride?.controlEnd?.[1] ?? previous[1],
                    };
                },
            };
        },
    }));
    const openContours = options.openPaths?.map((path, pathIndex) => {
        const segments = options.reverseOpenWalk ? [...path].reverse() : path;
        const directed = [
            ...segments.map((segment, index) => ({ segment, reverse: false, index })),
            ...segments.map((segment, index) => ({ segment, reverse: true, index })).reverse(),
        ];
        const contourEdges = directed.map(({ segment, reverse, index }, edgeIndex) => ({
            id: `${pathIndex}-${edgeIndex}`,
            getVertex: () => {
                const point = reverse ? segment.from : segment.to;
                return { x: point[0], y: point[1] };
            },
            getNext: () => contourEdges[(edgeIndex + 1) % contourEdges.length],
            getEdge: () => {
                const edgeOverride = options.edgeOverrides?.[index] ?? {};
                const controlStart = segment.controlStart ?? segment.from;
                const controlEnd = segment.controlEnd ?? segment.to;
                const start = reverse ? controlEnd : controlStart;
                const end = reverse ? controlStart : controlEnd;
                return {
                    id: `${pathIndex}-${index}`,
                    isLine: segment.control ? 0 : 1,
                    stroke: null,
                    ...edgeOverride,
                    getControl: (controlIndex: number) => {
                        let value = end;
                        if (controlIndex === 0) {
                            value = start;
                        } else if (controlIndex === 1) {
                            value = segment.control ?? start;
                        }
                        return { x: value[0], y: value[1] };
                    },
                };
            },
        }));
        return {
            interior: false,
            orientation: 0,
            fill: { style: "noFill" },
            getHalfEdge: () => contourEdges[0],
        };
    });
    const solidContour = {
        interior: !options.contourOpen,
        orientation: options.contourOpen ? 0 : 1,
        fill: options.noFill ? { style: "noFill" } : { style: "solid", color: options.fillColor ?? "#123456" },
        getHalfEdge: () => halfEdges[0],
    };
    let contours = [
        { interior: false, fill: { style: "noFill" } },
        ...(options.interiorNoFill ? [{ interior: true, fill: { style: "noFill" } }] : []),
        solidContour,
        ...(options.duplicateSolid ? [solidContour] : []),
    ];
    if (options.contourOpen) {
        contours = [solidContour];
    }
    if (options.openPaths) {
        contours = openContours ?? [];
    }
    const shape = {
        elementType: "shape",
        contours,
    };
    const secondShape = {
        ...shape,
        contours: shape.contours.map((contour) =>
            contour === solidContour ? { ...solidContour, fill: { style: "solid", color: "#abcdef" } } : contour,
        ),
    };
    const elements = options.multipleShapes ? [shape, secondShape] : [shape];
    const frames = Array.from({ length: options.parentFrameCount ?? 2 }, (_, frameIndex) => ({
        elements: options.elementColorMode ? [{ ...elements[0], colorMode: options.elementColorMode }] : elements,
        startFrame: frameIndex,
        actionScript: options.mainScripts?.[frameIndex] ?? "",
        tweenType: options.tweenFrames?.includes(frameIndex) ? "motion" : "none",
    }));
    if (options.throwAtFrame !== undefined) {
        Object.defineProperty(frames, options.throwAtFrame, {
            get() {
                throw new Error("fixture frame access failed");
            },
        });
    }
    let currentFrame = 7;
    const symbolTimelines = new Map(
        (options.symbols ?? []).map((symbol) => {
            const contents = symbol.contents ?? [["shape"]];
            let symbolCurrentFrame = 0;
            const frames = contents.map((frameContents, frameIndex) => ({
                startFrame:
                    symbol.scripts?.[frameIndex] !== undefined || symbol.labels?.[frameIndex] !== undefined
                        ? frameIndex
                        : Math.min(frameIndex, symbol.childStartFrame ?? 0),
                actionScript: symbol.scripts?.[frameIndex] ?? "",
                name: symbol.labels?.[frameIndex] ?? "",
                labelType: symbol.labelTypes?.[frameIndex] ?? (symbol.labels?.[frameIndex] ? "name" : "none"),
                tweenType: symbol.innerTween ? "motion" : "none",
                elements: frameContents.map((kind, childIndex) => {
                    if (kind.startsWith("nested:")) {
                        return {
                            elementType: "instance",
                            instanceType: "symbol",
                            nestedName: kind.slice(7),
                            symbolType: symbol.childSymbolTypes?.[frameIndex] ?? symbol.childSymbolType,
                            firstFrame: symbol.childFirstFrame ?? 0,
                            loop: symbol.childLoop ?? "loop",
                            colorMode: symbol.childColorMode,
                            colorAlphaPercent: symbol.childColorAlphaPercent,
                            matrix: symbol.childMatrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                        };
                    }
                    if (kind === "button") {
                        return { elementType: "instance", instanceType: "symbol", libraryItem: { itemType: "button" } };
                    }
                    if (kind === "text") {
                        return { elementType: "text" };
                    }
                    if (kind === "bitmap") {
                        return {
                            elementType: "instance",
                            instanceType: "bitmap",
                            libraryItem: { itemType: "bitmap" },
                        };
                    }
                    const symbolPoints = points.map(([x, y]) => [x + frameIndex * 10, y] as [number, number]);
                    const symbolHalfEdges = symbolPoints.map((point, index) => ({
                        id: index + 1,
                        getVertex: () => ({ x: point[0], y: point[1] }),
                        getNext: () => symbolHalfEdges[(index + 1) % symbolHalfEdges.length],
                        getEdge: () => ({
                            isLine: 1,
                            stroke: null,
                            ...symbol.edgeOverrides?.[index],
                            getControl: (point: number) => {
                                const edgeOverride = symbol.edgeOverrides?.[index];
                                if (point === 1 && edgeOverride?.controlFailure === "throw") {
                                    throw new Error("fixture control read failed");
                                }
                                if (point === 1 && edgeOverride?.controlFailure === "non-finite") {
                                    return { x: Number.NaN, y: Number.NaN };
                                }
                                if (point === 0) {
                                    return { x: symbolPoints[index][0], y: symbolPoints[index][1] };
                                }
                                if (point === 1) {
                                    return {
                                        x: symbol.edgeOverrides?.[index]?.control?.[0] ?? symbolPoints[index][0],
                                        y: symbol.edgeOverrides?.[index]?.control?.[1] ?? symbolPoints[index][1],
                                    };
                                }
                                const previous = symbolPoints[(index + symbolPoints.length - 1) % symbolPoints.length];
                                return { x: previous[0], y: previous[1] };
                            },
                        }),
                    }));
                    const contour = {
                        ...solidContour,
                        fill: { style: "solid", color: childIndex === 0 ? "#123456" : "#abcdef" },
                        getHalfEdge: () => symbolHalfEdges[0],
                    };
                    return { elementType: "shape", contours: [{ interior: false }, contour] };
                }),
            }));
            if (symbol.innerSpan) {
                const tweenType = symbol.innerSpan === "shape" ? "shape" : "motion";
                const spanStart = symbol.innerSpanStart ?? 0;
                const spanEnd = frames.length - 1;
                frames.forEach((frame, frameIndex) => {
                    const inSpan = frameIndex >= spanStart && frameIndex < frames.length - 1;
                    Object.assign(frame, {
                        startFrame: inSpan ? spanStart : frameIndex,
                        duration: inSpan ? frames.length - 1 - spanStart : 1,
                        tweenType: inSpan ? tweenType : "none",
                        tweenEasing: inSpan ? symbol.innerEase : undefined,
                        hasCustomEase: inSpan && symbol.innerCustomEase,
                    });
                    const element = frame.elements[0] as Record<string, unknown> | undefined;
                    if (element && frameIndex === spanStart && symbol.innerStartColorMode !== undefined) {
                        element.colorMode = symbol.innerStartColorMode;
                        element.colorAlphaPercent = symbol.innerStartColorAlphaPercent;
                    } else if (element && frameIndex === spanEnd && symbol.innerEndColorMode !== undefined) {
                        element.colorMode = symbol.innerEndColorMode;
                        element.colorAlphaPercent = symbol.innerEndColorAlphaPercent;
                    }
                });
            }
            if (symbol.innerMotion) {
                // A Motion span covers every inner frame, including its terminal keyframe.
                const matrices =
                    symbol.innerMatrices ??
                    frames.map((_, frameIndex) => ({ a: 1, b: 0, c: 0, d: 1, tx: frameIndex * 20, ty: 0 }));
                /** Reads one inner Motion frame's matrix, clamped to the span.
                 * @param index Inner frame offset from 0.
                 * @returns Matrix at that offset.
                 */
                const matrixAt = (index: number) => matrices[Math.max(0, Math.min(matrices.length - 1, index))];
                frames.forEach((frame) => {
                    Object.assign(frame, {
                        startFrame: 0,
                        duration: frames.length - 1,
                        tweenType: "motion object",
                        getMotionObjectXML: () => symbol.motionXML ?? DEFAULT_MOTION_XML,
                    });
                    for (const element of frame.elements as Record<string, unknown>[]) {
                        if ("nestedName" in element) {
                            defineMotionPose(element, () => matrixAt(symbolCurrentFrame));
                        }
                    }
                });
            }
            const item = {
                name: symbol.name,
                itemType: symbol.itemType ?? "graphic",
                timeline: {
                    frameCount: symbol.frameCount === null ? undefined : (symbol.frameCount ?? frames.length),
                    currentLayer: 0,
                    layers: [{ name: "Inner", layerType: symbol.innerLayerType ?? "normal", frames }],
                    /** Inner-timeline selection used by the Motion XML probe. */
                    selectedFrames: null as number[] | null,
                    /** Records an inner-timeline frame selection. */
                    setSelectedFrames(start: number, end: number) {
                        this.selectedFrames = [this.currentLayer, start, end];
                    },
                    /** Reads the inner-timeline frame selection. */
                    getSelectedFrames() {
                        return this.selectedFrames ?? [];
                    },
                    get currentFrame() {
                        return symbolCurrentFrame;
                    },
                    set currentFrame(value: number) {
                        symbolCurrentFrame = value;
                    },
                    // Like real Animate (probe): converted frames become keyframes that still read "motion".
                    convertToKeyframes: (from: number, to: number) => {
                        convertCalls.push([-1, from, to]);
                        for (let frameIndex = from; frameIndex < to; frameIndex++) {
                            Object.assign(frames[frameIndex], { startFrame: frameIndex, duration: 1 });
                            if (symbol.innerSpan && symbol.innerStartColorMode === "alpha") {
                                const element = frames[frameIndex].elements[0] as Record<string, unknown> | undefined;
                                if (element) {
                                    const startAlpha = Number(symbol.innerStartColorAlphaPercent ?? 100);
                                    const endAlpha = Number(symbol.innerEndColorAlphaPercent ?? 25);
                                    const alpha =
                                        symbol.innerAlphaPercents?.[frameIndex] ??
                                        startAlpha + ((endAlpha - startAlpha) * (frameIndex - from)) / (to - from);
                                    element.colorMode = symbol.innerConvertAlpha === "alpha" ? "alpha" : "advanced";
                                    element.colorAlphaPercent = alpha;
                                }
                            }
                        }
                    },
                },
            };
            return [symbol.name, item] as const;
        }),
    );
    for (const item of symbolTimelines.values()) {
        for (const [frameIndex, frame] of item.timeline.layers[0].frames.entries()) {
            for (const element of frame.elements) {
                if ("nestedName" in element) {
                    element.libraryItem = symbolTimelines.get(String(element.nestedName));
                    // Animate returns undefined for a MovieClip's firstFrame; this mock reports a changing
                    // inner frame (stricter) to prove sameInstance ignores it. A Graphic keeps its authored setting.
                    const symbolType = String(element.symbolType || element.libraryItem?.itemType);
                    if (symbolType === "movie clip") {
                        element.firstFrame = frameIndex - Number(frame.startFrame || 0);
                    }
                }
            }
        }
    }
    let editingSymbol = false;
    const stageSymbols = (options.symbols ?? []).filter((symbol) => symbol.onStage !== false);
    const symbolInstances = stageSymbols.map((symbol) => ({
        elementType: "instance",
        instanceType: "symbol",
        symbolType: symbol.symbolType,
        libraryItem: symbolTimelines.get(symbol.name),
        matrix: symbol.matrix === undefined ? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } : symbol.matrix,
        firstFrame: symbol.firstFrame ?? 0,
        loop: symbol.loop ?? "loop",
        colorMode: symbol.colorMode,
        colorAlphaPercent: symbol.colorAlphaPercent,
    }));
    const symbolFrameCount =
        options.parentFrameCount ??
        Math.max(
            2,
            ...stageSymbols.map((symbol) => Math.max(symbol.contents?.length ?? 1, (symbol.stageEndFrame ?? 0) + 1)),
        );
    let layers: {
        name: string;
        layerType: string;
        frames: {
            startFrame?: number;
            duration?: number;
            tweenType?: string;
            tweenEasing?: number;
            hasCustomEase?: boolean;
            motionTweenRotate?: string;
            motionTweenRotateTimes?: number;
            elements: object[];
        }[];
    }[];
    if (options.sameLayerSymbolShape) {
        layers = [
            {
                name: "Mixed",
                layerType: "normal",
                frames: Array.from({ length: symbolFrameCount }, () => ({
                    startFrame: 0,
                    elements: [shape, ...symbolInstances],
                })),
            },
        ];
    } else if (options.symbols) {
        // Symbols may share a stage layer (default: one layer each); a swap is two exposures over
        // disjoint frames on the same layer.
        const layerGroups = new Map<number, number[]>();
        /**
         * Reads a symbol's first exposed frame: its own start, else the shared symbol start, else 0.
         * @param symbol Stage symbol fixture.
         * @param symbol.stageStartFrame Fixture's first exposed frame, when it sets one.
         * @returns Zero-based first exposed frame.
         */
        const exposureStart = (symbol: { stageStartFrame?: number }) =>
            symbol.stageStartFrame ?? options.symbolStartFrame ?? 0;
        /**
         * Reads the keyframe that holds one frame: the exposure start, advanced by fixture keyframes.
         * @param symbol Stage symbol fixture.
         * @param symbol.stageStartFrame Fixture's first exposed frame, when it sets one.
         * @param symbol.keyframes Zero-based frames that start a new keyframe, when the fixture sets them.
         * @param frameIndex Zero-based frame being read.
         * @returns Zero-based start frame of the keyframe that holds the frame.
         */
        const keyframeStart = (symbol: { stageStartFrame?: number; keyframes?: number[] }, frameIndex: number) => {
            let start = exposureStart(symbol);
            for (const keyframe of symbol.keyframes ?? []) {
                if (keyframe > start && keyframe <= frameIndex) {
                    start = keyframe;
                }
            }
            return start;
        };
        stageSymbols.forEach((symbol, index) => {
            const layerIndex = symbol.stageLayer ?? index;
            layerGroups.set(layerIndex, [...(layerGroups.get(layerIndex) ?? []), index]);
        });
        layers = [...layerGroups.entries()]
            .sort(([left], [right]) => left - right)
            .map(([, indices]) => ({
                name: stageSymbols[indices[0]].name,
                layerType: "normal",
                frames: Array.from({ length: symbolFrameCount }, (_, frameIndex) => {
                    const present = indices.filter((index) => {
                        const symbol = stageSymbols[index];
                        const end = symbol.stageEndFrame ?? symbolFrameCount - 1;
                        return frameIndex >= exposureStart(symbol) && frameIndex <= end;
                    });
                    const holding = present[0] === undefined ? undefined : stageSymbols[present[0]];
                    return {
                        startFrame: holding ? keyframeStart(holding, frameIndex) : 0,
                        elements: present.map((index) => {
                            const symbol = stageSymbols[index];
                            // A fixture can swap the layer slot to a raw shape on chosen frames.
                            if (symbol.shapeFrames?.includes(frameIndex)) {
                                return shape;
                            }
                            const instance = symbolInstances[index];
                            // A keyframe whose exposure starts on an earlier frame holds its own matrix.
                            const keyframeMatrix = Object.entries(symbol.keyframeMatrices ?? {})
                                .filter(([keyframe]) => Number(keyframe) <= frameIndex)
                                .sort(([left], [right]) => Number(left) - Number(right))
                                .at(-1)?.[1];
                            const positioned = keyframeMatrix ? { ...instance, matrix: keyframeMatrix } : instance;
                            // A behavior switch on an unchanged placement: the item keeps its type,
                            // while this frame's instance plays as the override (e.g. Graphic lead).
                            const frameType = symbol.symbolTypes?.[frameIndex];
                            const typed = frameType ? { ...positioned, symbolType: frameType } : positioned;
                            // Animate returns undefined for a MovieClip's firstFrame; this mock reports a changing
                            // inner frame (stricter) to prove sameInstance ignores it. A Graphic keeps its authored setting.
                            const symbolType = String(symbol.symbolType || symbolTimelines.get(symbol.name)?.itemType);
                            if (symbolType !== "movie clip") {
                                return typed;
                            }
                            return { ...typed, firstFrame: frameIndex - exposureStart(symbol) };
                        }),
                    };
                }),
            }));
    } else if (options.multipleShapes) {
        layers = [
            {
                name: "Front",
                layerType: "normal",
                frames: [{ elements: [secondShape] }, { elements: [secondShape] }],
            },
            { name: "Back", layerType: "normal", frames: [{ elements: [shape] }, { elements: [shape] }] },
        ];
    } else {
        layers = [{ name: "Shapes", layerType: "normal", frames }];
    }
    const spans = options.tweenSpans ?? (options.tweenSpan ? [options.tweenSpan] : []);
    // Animate keeps the start matrix on every in-span frame until the span is converted to keyframes.
    for (const span of spans) {
        const tweenType = span.motionObject ? "motion object" : "motion";
        const spanLayer = span.layer ?? 0;
        const instance = symbolInstances[spanLayer];
        const spanItem = span.libraryItem ? symbolTimelines.get(span.libraryItem) : undefined;
        const endItem = span.endLibraryItem ? symbolTimelines.get(span.endLibraryItem) : undefined;
        if (span.libraryItem && !spanItem) {
            throw new Error(`fixture span names an unknown library item: ${span.libraryItem}`);
        }
        if (span.matrices.length !== span.end - span.start + 1) {
            throw new Error(
                `fixture span ${span.start}-${span.end} needs ${span.end - span.start + 1} matrices, got ${span.matrices.length}`,
            );
        }
        for (let frameIndex = span.start; frameIndex <= span.end; frameIndex++) {
            // A Motion object's span runs through its terminal keyframe; Classic's end keyframe is plain.
            const inSpan = span.motionObject || frameIndex < span.end;
            const spanFrameItem = frameIndex === span.end && endItem ? endItem : spanItem;
            // The start and end keyframes carry their own color effect; in-span Classic frames keep
            // the placement's (usually none) until conversion writes the interpolated alpha. A
            // Motion color effect is one instance property, so every frame of its span reads it.
            let spanColorMode = instance.colorMode;
            let spanColorAlphaPercent = instance.colorAlphaPercent;
            if (frameIndex === span.start || (span.motionObject && frameIndex <= span.end)) {
                spanColorMode = span.startColorMode;
                spanColorAlphaPercent = span.startColorAlphaPercent;
            } else if (frameIndex === span.end && span.endColorMode !== undefined) {
                spanColorMode = span.endColorMode;
                spanColorAlphaPercent = span.endColorAlphaPercent;
            }
            const element: Record<string, unknown> = {
                ...instance,
                ...(spanFrameItem ? { libraryItem: spanFrameItem } : {}),
                ...(span.symbolType ? { symbolType: span.symbolType } : {}),
                matrix: span.matrices[inSpan ? 0 : span.end - span.start],
                colorMode: spanColorMode,
                colorAlphaPercent: spanColorAlphaPercent,
            };
            if (span.motionObject) {
                // Motion frames interpolate only through live property reads; the matrix stays stale.
                /** Reads one frame's span matrix, clamped to the span.
                 * @param index Frame offset from the span start.
                 * @returns Matrix at that offset.
                 */
                const frameAt = (index: number) =>
                    span.matrices[Math.max(0, Math.min(span.matrices.length - 1, index))];
                defineMotionPose(element, () => frameAt(currentFrame - span.start));
            }
            layers[spanLayer].frames[frameIndex] = {
                startFrame: inSpan ? span.start : span.end,
                duration: inSpan ? span.end - span.start : 1,
                tweenType: inSpan ? tweenType : "none",
                tweenEasing: span.ease,
                hasCustomEase: span.customEase,
                motionTweenRotate: span.motionTweenRotate ?? "auto",
                motionTweenRotateTimes: span.motionTweenRotateTimes,
                ...(span.motionObject
                    ? {
                          getMotionObjectXML: () => {
                              if (span.motionXMLFailure) {
                                  throw new Error("fixture motion XML read failed");
                              }
                              return span.motionXML ?? DEFAULT_MOTION_XML;
                          },
                      }
                    : {}),
                elements: [element],
            };
        }
    }
    // Non-span stage frames normally repeat the placed instance; override them for held-pose fixtures.
    // Both maps target the first span's stage layer (the harness models one tween layer).
    const stageLayer = spans[0]?.layer ?? 0;
    const stageOverrides: Array<{
        frame: number;
        patch: { matrix?: StageMatrix; colorMode?: string; colorAlphaPercent?: number };
    }> = [];
    for (const [frameText, matrix] of Object.entries(options.stageMatrices ?? {})) {
        stageOverrides.push({ frame: Number(frameText), patch: { matrix } });
    }
    for (const [frameText, colorMode] of Object.entries(options.stageColorModes ?? {})) {
        stageOverrides.push({ frame: Number(frameText), patch: { colorMode } });
    }
    for (const [frameText, colorAlphaPercent] of Object.entries(options.stageAlphaPercents ?? {})) {
        stageOverrides.push({ frame: Number(frameText), patch: { colorAlphaPercent } });
    }
    for (const { frame: frameIndex, patch } of stageOverrides) {
        const frame = layers[stageLayer].frames[frameIndex];
        if (!frame?.elements.length) {
            throw new Error(`fixture stage override frame ${frameIndex} has no element`);
        }
        layers[stageLayer].frames[frameIndex] = {
            ...frame,
            elements: [{ ...frame.elements[0], ...patch }],
        };
    }
    const timeline = {
        currentLayer: 0,
        layers,
        /** Frame selection used by the Motion XML probe; Animate always has one selected frame. */
        selectedFrames: [0, 0, 1] as number[] | null,
        /** Records the selected frame range for a Motion XML read. */
        setSelectedFrames(start: number, end: number) {
            timeline.selectedFrames = [timeline.currentLayer, start, end];
        },
        /** Reads the selected frame range. */
        getSelectedFrames() {
            return timeline.selectedFrames ?? [];
        },
        get currentFrame() {
            return currentFrame;
        },
        set currentFrame(value: number) {
            currentFrame = value;
        },
    };
    const editedItems: string[] = [];
    let modifiedCallCount = 0;
    let originalDirty = options.isModified ?? false;
    let copyDirty = false;
    const doc = {
        saveAsCopy,
        pathURI: options.pathURI ?? "file:///movie.fla",
        docClass: options.docClass,
        as3SourcePath: options.as3SourcePath,
        type: options.documentType,
        name: "movie.fla",
        frameRate: 24,
        width: 100,
        height: 100,
        isModified: options.noIsModified
            ? undefined
            : () => {
                  modifiedCallCount++;
                  return originalDirty;
              },
        getTimeline: () => (editingSymbol ? [...symbolTimelines.values()][0]?.timeline : timeline),
        exitEditMode: () => {
            editingSymbol = false;
        },
        library: {
            editItem: (name: string) => {
                editedItems.push(name);
                // Like real Animate: entering a Library timeline marks the active document modified.
                if (activeDoc === copyDoc) {
                    copyDirty = true;
                } else {
                    originalDirty = true;
                }
                editingSymbol = true;
            },
        },
    };
    let activeDoc: Record<string, unknown> = doc;
    let copyDoc: Record<string, unknown> = {};
    let copyPathURI = "";
    let copyExists = false;
    const copyEvents: string[] = [];
    /** Creates the disposable fixture copy.
     * @param pathURI Copy destination.
     * @returns Whether the copy was saved.
     */
    function saveAsCopy(pathURI: string) {
        copyEvents.push(`saveAsCopy:${pathURI}`);
        copyPathURI = pathURI;
        copyExists = true;
        const copyLayers = timeline.layers.map((layer) => ({
            ...layer,
            frames: layer.frames.map((frame) => ({ ...frame })),
        }));
        let copyFrame = timeline.currentFrame;
        const copyTimeline = {
            currentLayer: timeline.currentLayer,
            layers: copyLayers,
            get currentFrame() {
                return copyFrame;
            },
            set currentFrame(value: number) {
                copyFrame = value;
            },
            // Like real Animate (probe): every converted frame becomes a keyframe that still reads "motion".
            convertToKeyframes: (from: number, to: number) => {
                convertCalls.push([copyTimeline.currentLayer, from, to]);
                if (options.convertFails === "throw") {
                    throw new Error("fixture conversion failed");
                }
                if (options.convertFails === "noop") {
                    return;
                }
                const copyFrames = copyLayers[copyTimeline.currentLayer].frames;
                for (let frameIndex = from; frameIndex < to; frameIndex++) {
                    const activeSpan = spans.find(
                        (entry) =>
                            (entry.layer ?? 0) === copyTimeline.currentLayer &&
                            frameIndex >= entry.start &&
                            frameIndex <= entry.end,
                    );
                    if (!activeSpan) {
                        continue;
                    }
                    const spanMatrix =
                        options.convertedFrameMatrices?.[frameIndex] ??
                        activeSpan.matrices[frameIndex - activeSpan.start];
                    if (!spanMatrix) {
                        throw new Error(
                            `fixture span ${activeSpan.start}-${activeSpan.end} has no matrix for frame ${frameIndex}`,
                        );
                    }
                    // Animate stores the inner frame it was showing on each converted keyframe (probe:
                    // docs/animate-quirks.md "insertKeyframe stores the displayed inner frame"). A
                    // Graphic advances that playhead from its authored firstFrame; a MovieClip's
                    // authoring preview holds frame 0, so its converted firstFrame stays unmodeled.
                    const spanStartElement = copyFrames[activeSpan.start].elements[0] as {
                        libraryItem?: { itemType?: string; timeline?: { frameCount?: number } };
                        symbolType?: string;
                        firstFrame?: number;
                        loop?: string;
                    };
                    const spanItem = spanStartElement.libraryItem;
                    const spanType = String(spanStartElement.symbolType || spanItem?.itemType);
                    const spanFrameCount = spanItem?.timeline?.frameCount || 1;
                    const spanFirst = Number(spanStartElement.firstFrame) || 0;
                    const spanLoop = String(spanStartElement.loop || "loop");
                    const elapsedInSpan = frameIndex - activeSpan.start;
                    const displayedFrame =
                        spanType === "graphic"
                            ? displayedInnerFrame(spanFirst, spanLoop, elapsedInSpan, spanFrameCount)
                            : undefined;
                    const bakedFirst =
                        options.bakedFirstFrames !== undefined
                            ? options.bakedFirstFrames[elapsedInSpan]
                            : displayedFrame;
                    // Real Animate re-reads interpolated instance alpha on each converted keyframe;
                    // the fixture passes explicit per-frame values or falls back to a linear ramp.
                    const startAlpha =
                        activeSpan.startColorMode === "alpha" ? Number(activeSpan.startColorAlphaPercent ?? 100) : 100;
                    const endAlpha =
                        activeSpan.endColorMode === "alpha" ? Number(activeSpan.endColorAlphaPercent ?? 100) : 100;
                    const alphaSpan = activeSpan.startColorMode === "alpha" || activeSpan.endColorMode === "alpha";
                    let convertedAlpha: number;
                    if (activeSpan.convertAlpha === "stale") {
                        convertedAlpha = startAlpha;
                    } else if (activeSpan.convertAlpha === "missing") {
                        convertedAlpha = Number.NaN;
                    } else {
                        convertedAlpha =
                            activeSpan.convertedAlphaPercents?.[elapsedInSpan] ??
                            startAlpha +
                                ((endAlpha - startAlpha) * elapsedInSpan) /
                                    Math.max(1, activeSpan.end - activeSpan.start);
                    }
                    copyFrames[frameIndex] = {
                        ...copyFrames[frameIndex],
                        startFrame: frameIndex,
                        duration: 1,
                        tweenType: "motion",
                        elements: [
                            {
                                ...copyFrames[frameIndex].elements[0],
                                matrix: spanMatrix,
                                ...(bakedFirst !== undefined ? { firstFrame: bakedFirst } : {}),
                                ...(alphaSpan
                                    ? {
                                          // Real Animate writes interpolated Classic alpha as "advanced".
                                          colorMode: activeSpan.convertAlpha === "advanced" ? "advanced" : "alpha",
                                          colorAlphaPercent: convertedAlpha,
                                      }
                                    : {}),
                            },
                        ],
                    };
                }
            },
        };
        copyDoc = {
            ...doc,
            pathURI,
            isModified: () => copyDirty,
            getTimeline: () => (editingSymbol ? [...symbolTimelines.values()][0]?.timeline : copyTimeline),
            close: (save: boolean) => {
                copyEvents.push(`close:${save}`);
                activeDoc = doc;
            },
        };
        return true;
    }
    const context = createContext({
        fl: {
            getDocumentDOM: () => activeDoc,
            openDocument: (pathURI: string) => {
                copyEvents.push(`open:${pathURI}`);
                if (options.openDocumentError) {
                    throw new Error(options.openDocumentError);
                }
                activeDoc = copyDoc;
            },
        },
        FLfile: {
            uriToPlatformPath: (pathURI: string) => (pathURI ? `/tmp/${pathURI.split("/").at(-1)}` : ""),
            platformPathToURI: (platformPath: string) => `file://${platformPath}`,
            exists: (pathURI: string) => {
                if (options.cleanupError && copyEvents.includes(`open:${copyPathURI}`)) {
                    throw new Error("cleanup failure");
                }
                return pathURI === copyPathURI && copyExists;
            },
            remove: (pathURI: string) => {
                copyEvents.push(`remove:${pathURI}`);
                if (pathURI === copyPathURI) {
                    copyExists = false;
                }
                return true;
            },
        },
        __allowUnsaved: options.allowUnsaved ?? false,
        __startFrame: options.startFrame ?? null,
        __endFrame: options.endFrame ?? null,
        __copyDir: options.copyDir ?? "/var/tmp",
    });
    let result: unknown;
    let error: unknown;
    try {
        result = JSON.parse(String(runInContext(source, context)));
    } catch (caught) {
        error = caught;
    }
    return {
        result,
        error,
        context,
        timeline,
        editedItems,
        originalDoc: doc,
        copyEvents,
        convertCalls,
        activeDoc: () => activeDoc,
        modifiedCallCount: () => modifiedCallCount,
    };
}
