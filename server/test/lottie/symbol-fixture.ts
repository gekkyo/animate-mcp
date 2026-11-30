/** Fixture spec and per-document Library item builder for the Lottie JSFL harness. */

/** One Animate tween matrix. */
type Matrix = { a: number; b: number; c: number; d: number; tx: number; ty: number };

/**
 * Fixture spec for one Library symbol. The stage fields describe how the symbol is placed; the
 * inner fields describe its own timeline.
 */
export type SymbolFixture = {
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
    /** Animate DOMShape matrix on each inner raw shape (the exporter must compose it). */
    shapeMatrix?: Matrix;
    scripts?: Record<number, string>;
    labels?: Record<number, string>;
    labelTypes?: Record<number, string>;
    innerLayerType?: string;
    /** Adds a second normal layer, so an instance-mask definition has more than one layer. */
    extraNormalLayer?: boolean;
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
    /** Inner frames carrying the Motion span; defaults to every frame when `innerMotion` is set. */
    motionFrames?: number[];
    /** Per inner-frame matrices for an inner Motion span. */
    innerMatrices?: { a: number; b: number; c: number; d: number; tx: number; ty: number }[];
    /** Motion XML returned by an inner Motion span. */
    motionXML?: string;
    /** Whether reading the inner Motion XML throws, like a broken Animate readback. */
    motionXMLFailure?: boolean;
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
    /** Adds an interior gradient contour beside the solid one, like a mixed-filled raw shape. */
    innerGradientFill?: boolean;
    /** Adds an interior no-fill contour beside the solid one (a hole). */
    innerNoFill?: boolean;
    /** Duplicates the solid contour (multiple-contours). */
    innerDuplicateSolid?: boolean;
    /**
     * Explicit interior contour set for the symbol's one raw shape, replacing the default solid
     * contour. Used for a mask instance whose definition holds several contours and/or a hole.
     */
    innerContours?: { points: [number, number][]; fill: "solid" | "noFill" }[];
    /** Replaces the symbol's solid fill with a supported static gradient. */
    gradientContent?: boolean;
    /** Gradient matrix for `gradientContent` (defaults to identity, so a parent transform composes). */
    innerGradientMatrix?: Matrix;
    /** Gradient overflow for `gradientContent` (defaults to `Extend`). */
    innerGradientOverflow?: string;
    /** Gradient stop colors for `gradientContent` (defaults to the two-color fixture). */
    innerGradientColorArray?: string[];
    /** Gradient stop positions for `gradientContent` (defaults to [0, 255]). */
    innerGradientPosArray?: number[];
    /**
     * Builds a two-layer mask pair inside the definition instead of the single content layer: an
     * unstroked static raw-shape mask over one raw-shape masked layer, in symbol-local coordinates.
     * Out-of-slice variants (stroked mask, tween, instance content, per-frame differing contours)
     * exercise the omission.
     */
    innerMask?: {
        /** Per-frame mask rectangle polygons; the last entry is held on later frames. */
        points: [number, number][][];
        /** Extra solid interior mask contours held on every frame. */
        fills?: [number, number][][];
        /** Interior no-fill hole contours held on every frame. */
        holes?: [number, number][][];
        /** Give the mask contour a solid stroke (outside the mask slice). */
        stroke?: boolean;
        /** Put the mask layer inside a layer folder. */
        folder?: boolean;
        /** Mask layer frames read as a Shape-tween span starting at frame 0 (outside the slice). */
        shapeTween?: boolean;
        /** Masked layer frames read as a tween type; a converted Classic span is supported on a Graphic. */
        maskedTween?: "shape" | "motion" | "motion object";
        /** Mask layer holds a single-frame Graphic or MovieClip instance of this item. */
        maskInstance?: string;
        /** Instance matrix for the inner mask symbol (symbol-local coordinates). */
        maskInstanceMatrix?: { a: number; b: number; c: number; d: number; tx: number; ty: number };
        /** Per-frame inner mask instance matrices (the last entry is held); a change outside a tween omits the pair. */
        maskInstanceMatrices?: { a: number; b: number; c: number; d: number; tx: number; ty: number }[];
        /** Add one filter entry to the inner mask instance (a MovieClip mask is then outside the slice). */
        maskInstanceFilters?: boolean;
        /** Visibility write for the inner mask instance (`false` omits a MovieClip mask). */
        maskInstanceVisible?: boolean;
        /** Blend mode for the inner mask instance (a MovieClip mask accepts only `normal`). */
        maskInstanceBlendMode?: string;
        /**
         * Mask layer frames read as a tween type: `motion` models a Classic span the copy converts,
         * `motion object` a Motion span the mask slice omits.
         */
        maskInstanceTween?: "motion" | "motion object";
        /**
         * Mask layer Classic span: frames `start`..`end-1` hold the span's start pose and report
         * `tweenType` `motion`; the terminal keyframe at `end` reads `none`. `matrices` holds one
         * pose per frame from `start` to `end`, which the copy's `convertToKeyframes` writes, like
         * real Animate (verification-runs/mask-tween-probe-rerun7-20261130T034003Z). Requires
         * `maskInstance`.
         */
        maskInstanceSpan?: { start: number; end: number; matrices: Matrix[] };
        /** Masked layer Classic span, shaped like `maskInstanceSpan`; requires `maskedInstance`. */
        maskedInstanceSpan?: { start: number; end: number; matrices: Matrix[] };
        /**
         * Mask layer Motion span: frames `start`..`end` report `motion object`, keep the span-start
         * matrix and expose per-frame x/y poses; the terminal keyframe is part of the span and later
         * frames hold it (probe verification-runs/mask-tween-probe-rerun7-20261130T034003Z).
         * Requires `maskInstance`.
         */
        maskInstanceMotion?: { start: number; end: number; matrices: Matrix[]; xml?: string };
        /** Masked layer Motion span, shaped like `maskInstanceMotion`; requires `maskedInstance`. */
        maskedInstanceMotion?: { start: number; end: number; matrices: Matrix[]; xml?: string };
        /** A plain (non-tween) keyframe after the mask layer's span; a pose jump must stay omitted. */
        maskInstanceLaterKeyframe?: { frame: number; matrix: Matrix };
        /**
         * A plain (non-tween) keyframe after the masked content's span: models a frame-by-frame pose
         * change the mask slice must reject unless it holds the previous pose.
         */
        maskedInstanceLaterKeyframe?: { frame: number; matrix: Matrix };
        /** The masked layer holds this item as an instance (a Classic span makes it supported). */
        maskedInstance?: string;
        /** Mask element DOMShape matrix, applied to the mask contour in symbol-local coordinates. */
        maskMatrix?: { a: number; b: number; c: number; d: number; tx: number; ty: number };
        /** Per-frame mask element matrices (the last entry is held); a changing matrix is outside the static slice. */
        maskMatrices?: { a: number; b: number; c: number; d: number; tx: number; ty: number }[];
        /** Masked raw shape DOMShape matrix (outside the slice unless it is a pure translation). */
        maskedMatrix?: { a: number; b: number; c: number; d: number; tx: number; ty: number };
        /** Masked raw-rectangle vertices in symbol-local coordinates (defaults to the fixture rectangle). */
        maskedRect?: [number, number][];
        /** Add a second independent mask stack below the first with these per-frame polygons. */
        secondPoints?: [number, number][][];
    };
};

/** Position/rotation/scale-only Motion object XML; every other channel stays at its default. */
export const DEFAULT_MOTION_XML =
    '<AnimationCore TimeScale="24000" Version="1" duration="10000"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Motion_Y"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Rotation_Z"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Transformation"><Property id="Scale_X"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property><Property id="Scale_Y"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property></PropertyContainer></AnimationCore>';

/**
 * Models the pose Animate reads from a live Motion frame.
 * A mirrored pose (negative determinant) reads rotation NaN with the two axis angles carrying the
 * flip (a -1 Scale_X reads skewX 0 / skewY 180, a -1 Scale_Y reads skewX 180 / skewY 0, and a
 * rotated mirror reads e.g. 29.86 / -150.14), while the scale magnitudes stay positive.
 * @param matrix Frame matrix.
 * @returns Pose values as the live element properties read.
 */
export function motionPose(matrix: Matrix) {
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
export function defineMotionPose(element: Record<string, unknown>, matrixFor: () => Matrix) {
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

/** Fixture pieces the item builder reads, injected by the harness that owns the stage fixture. */
export type SymbolBuildDeps = {
    points: [number, number][];
    solidContour: Record<string, unknown>;
    convertCalls: number[][];
};

export type SymbolItem = ReturnType<typeof buildSymbolItem>;

/**
 * Resolves nested instance elements against one document's Library items.
 * @param items Items of the document that owns the timelines.
 * @returns Nothing.
 */
export function bindNestedItems(items: Map<string, SymbolItem>) {
    for (const item of items.values()) {
        for (const layer of item.timeline.layers) {
            for (const [frameIndex, frame] of layer.frames.entries()) {
                for (const element of frame.elements as (Record<string, unknown> & { nestedName?: string })[]) {
                    if (element.nestedName === undefined) {
                        continue;
                    }
                    element.libraryItem = items.get(element.nestedName);
                    // Animate returns undefined for a MovieClip's firstFrame; this mock reports a changing
                    // inner frame (stricter) to prove sameInstance ignores it. A Graphic keeps its authored setting.
                    const libraryItem = element.libraryItem as SymbolItem | undefined;
                    const symbolType = String(element.symbolType || libraryItem?.itemType);
                    if (symbolType === "movie clip") {
                        element.firstFrame = frameIndex - Number(frame.startFrame || 0);
                    }
                }
            }
        }
    }
}

/**
 * Builds one document's Library item from the fixture spec. Each document owns its frames,
 * playhead and selection, like the independent Library timelines an opened copy has.
 * @param symbol Fixture spec for the item.
 * @param markDirty Marks the owning document modified when its selection is written.
 * @param deps Fixture pieces the item builder reads from the stage fixture.
 * @returns The item with its own timeline.
 */
export function buildSymbolItem(symbol: SymbolFixture, markDirty: () => void, deps: SymbolBuildDeps) {
    const { points, solidContour, convertCalls } = deps;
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
            /**
             * Builds half-edge stubs for one extra interior contour. Extra contours have no edge
             * overrides; their edges are straight lines, so the control callback is never read.
             * @param shapePoints Contour vertices in symbol-local coordinates.
             * @returns Half-edge stubs read by the JSFL contour reader.
             */
            const extraHalfEdges = (shapePoints: [number, number][]) => {
                const edges: {
                    id: number;
                    getVertex: () => { x: number; y: number };
                    getNext: () => unknown;
                    getEdge: () => { isLine: number; stroke: null; getControl: () => { x: number; y: number } };
                }[] = [];
                shapePoints.forEach((point, index) => {
                    edges.push({
                        id: index + 1,
                        getVertex: () => ({ x: point[0], y: point[1] }),
                        getNext: () => edges[(index + 1) % edges.length],
                        getEdge: () => ({ isLine: 1, stroke: null, getControl: () => ({ x: 0, y: 0 }) }),
                    });
                });
                return edges;
            };
            const contour = {
                ...solidContour,
                fill: symbol.gradientContent
                    ? {
                          style: "linearGradient",
                          linearRGB: false,
                          overflow: symbol.innerGradientOverflow ?? "Extend",
                          focalPoint: 0,
                          colorArray: symbol.innerGradientColorArray ?? ["#FF0000FF", "#0000FF"],
                          posArray: symbol.innerGradientPosArray ?? [0, 255],
                          matrix: symbol.innerGradientMatrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                      }
                    : { style: "solid", color: childIndex === 0 ? "#123456" : "#abcdef" },
                getHalfEdge: () => symbolHalfEdges[0],
            };
            return {
                elementType: "shape",
                ...(symbol.shapeMatrix ? { matrix: symbol.shapeMatrix } : {}),
                contours: [
                    { interior: false },
                    ...(symbol.innerNoFill && !symbol.innerContours
                        ? [{ interior: true, fill: { style: "noFill" } }]
                        : []),
                    ...(symbol.innerGradientFill && !symbol.innerContours
                        ? [{ interior: true, fill: { style: "linearGradient", color: "#00000000" } }]
                        : []),
                    ...(symbol.innerContours
                        ? symbol.innerContours.map((entry) => {
                              const edges = extraHalfEdges(entry.points);
                              return {
                                  interior: true,
                                  orientation: entry.fill === "noFill" ? -1 : 1,
                                  fill: { style: entry.fill, color: "#123456" },
                                  getHalfEdge: () => edges[0],
                              };
                          })
                        : [contour, ...(symbol.innerDuplicateSolid ? [contour] : [])]),
                ],
            };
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
        // A Motion span covers every inner frame by default, including its terminal keyframe.
        const motionFrames = symbol.motionFrames ?? frames.map((_, frameIndex) => frameIndex);
        const matrices =
            symbol.innerMatrices ??
            frames.map((_, frameIndex) => ({ a: 1, b: 0, c: 0, d: 1, tx: frameIndex * 20, ty: 0 }));
        /** Reads one inner Motion frame's matrix, clamped to the span.
         * @param index Inner frame offset from 0.
         * @returns Matrix at that offset.
         */
        const matrixAt = (index: number) => matrices[Math.max(0, Math.min(matrices.length - 1, index))];
        frames.forEach((frame, frameIndex) => {
            if (motionFrames.indexOf(frameIndex) < 0) {
                return;
            }
            Object.assign(frame, {
                startFrame: 0,
                duration: frames.length - 1,
                tweenType: "motion object",
                getMotionObjectXML: () => {
                    if (symbol.motionXMLFailure) {
                        throw new Error("fixture inner motion XML read failed");
                    }
                    return symbol.motionXML ?? DEFAULT_MOTION_XML;
                },
            });
            for (const element of frame.elements as Record<string, unknown>[]) {
                if ("nestedName" in element) {
                    defineMotionPose(element, () => matrixAt(symbolCurrentFrame));
                }
            }
        });
    }
    /**
     * Builds one straight-edged raw shape element for a symbol mask fixture.
     * @param vertices Polygon vertices.
     * @param fillStyle Interior fill style (`solid` or `noFill`).
     * @param stroked Whether every edge carries a solid stroke.
     * @returns Raw shape element the extraction reads.
     */
    const maskRawShape = (vertices: [number, number][], fillStyle: string, stroked = false) => {
        const edges = vertices.map((vertex, index) => ({
            id: index + 1,
            getVertex: () => ({ x: vertex[0], y: vertex[1] }),
            getNext: () => edges[(index + 1) % edges.length],
            getEdge: () => ({
                id: index + 1,
                isLine: 1,
                stroke: stroked
                    ? {
                          style: "solid",
                          color: "#000000",
                          alpha: 255,
                          thickness: 1,
                          capType: "none",
                          joinType: "miter",
                          miterLimit: 3,
                      }
                    : null,
                getControl: () => ({ x: vertex[0], y: vertex[1] }),
            }),
        }));
        return {
            elementType: "shape",
            contours: [
                { interior: false, fill: { style: "noFill" } },
                {
                    interior: true,
                    orientation: fillStyle === "noFill" ? -1 : 1,
                    fill: { style: fillStyle, color: "#123456" },
                    getHalfEdge: () => edges[0],
                },
            ],
        };
    };
    /**
     * Builds one nested instance element for a symbol mask fixture.
     * @param itemName Library item name, bound by bindNestedItems.
     * @param options Pose and visual attributes to write on the element.
     * @param options.matrix Instance matrix.
     * @param options.filters Add one filter entry.
     * @param options.visible Visibility write.
     * @param options.blendMode Blend mode write.
     * @returns Symbol instance element.
     */
    const maskInstanceElement = (
        itemName: string,
        options: {
            matrix?: Matrix;
            filters?: boolean;
            visible?: boolean;
            blendMode?: string;
        } = {},
    ) => ({
        elementType: "instance",
        instanceType: "symbol",
        nestedName: itemName,
        firstFrame: 0,
        loop: "loop",
        matrix: options.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
        ...(options.filters ? { filters: [{ name: "blur" }] } : {}),
        ...(options.visible !== undefined ? { visible: options.visible } : {}),
        ...(options.blendMode !== undefined ? { blendMode: options.blendMode } : {}),
    });
    let layers: {
        name: string;
        layerType: string;
        parentLayer?: object;
        frames: { startFrame?: number; duration?: number; tweenType?: string; elements: object[] }[];
        /** Classic mask span the copy's `convertToKeyframes` writes per frame. */
        maskClassicSpan?: { start: number; end: number; matrices: Matrix[] };
        /** Classic masked-content span the copy's `convertToKeyframes` writes per frame. */
        maskedClassicSpan?: { start: number; end: number; matrices: Matrix[] };
    }[] = [{ name: "Inner", layerType: symbol.innerLayerType ?? "normal", frames }];
    if (symbol.extraNormalLayer) {
        layers.push({
            name: "Extra",
            layerType: "normal",
            frames: frames.map((_, frameIndex) => ({
                startFrame: frameIndex,
                duration: 1,
                tweenType: "none",
                elements: [],
            })),
        });
    }
    if (symbol.innerMask) {
        const mask = symbol.innerMask;
        const frameCount = Math.max(
            1,
            mask.points.length,
            mask.secondPoints?.length ?? 0,
            (mask.maskInstanceSpan?.end ?? 0) + 1,
            (mask.maskedInstanceSpan?.end ?? 0) + 1,
        );
        /**
         * Reads the per-frame polygon, holding the last entry on later frames.
         * @param list Per-frame polygons.
         * @param frameIndex Zero-based inner frame.
         * @returns The frame's polygon.
         */
        const held = (list: [number, number][][], frameIndex: number) =>
            list[Math.min(frameIndex, list.length - 1)] ?? [];
        /**
         * Builds one layer's static frames.
         * @param count Frame count.
         * @param make Builds the frame's elements.
         * @param tweenType Tween type every frame reports.
         * @returns Layer frames.
         */
        const staticFrames = (count: number, make: (frameIndex: number) => object[], tweenType = "none") =>
            Array.from({ length: count }, (_, frameIndex) => ({
                startFrame: frameIndex,
                duration: 1,
                tweenType,
                elements: make(frameIndex),
            }));
        /**
         * Applies an optional DOMShape matrix to one raw shape fixture.
         * @param element Raw shape element.
         * @param matrix Matrix to write, or undefined for none.
         * @returns The element.
         */
        const withMatrix = (element: object, matrix: Matrix | undefined) => {
            if (matrix) {
                (element as Record<string, unknown>).matrix = matrix;
            }
            return element;
        };
        /**
         * Reads one frame's mask element matrix, holding the last per-frame entry.
         * @param frameIndex Zero-based inner frame.
         * @returns The frame's matrix, or undefined for none.
         */
        const maskMatrixAt = (frameIndex: number) =>
            mask.maskMatrices?.[Math.min(frameIndex, mask.maskMatrices.length - 1)] ?? mask.maskMatrix;
        /**
         * Builds one mask shape element: the per-frame primary contour plus every held fill and hole.
         * @param frameIndex Zero-based inner frame.
         * @returns Raw mask shape, or an instance element for the out-of-slice case.
         */
        const maskElement = (frameIndex: number) => {
            if (mask.maskInstance) {
                return maskInstanceElement(mask.maskInstance, {
                    matrix:
                        mask.maskInstanceMatrices?.[Math.min(frameIndex, mask.maskInstanceMatrices.length - 1)] ??
                        mask.maskInstanceMatrix,
                    filters: mask.maskInstanceFilters,
                    visible: mask.maskInstanceVisible,
                    blendMode: mask.maskInstanceBlendMode,
                });
            }
            const contours: unknown[] = [{ interior: false, fill: { style: "noFill" } }];
            contours.push(maskRawShape(held(mask.points, frameIndex), "solid", mask.stroke).contours[1]);
            for (const fill of mask.fills ?? []) {
                contours.push(maskRawShape(fill, "solid", mask.stroke).contours[1]);
            }
            for (const hole of mask.holes ?? []) {
                contours.push(maskRawShape(hole, "noFill").contours[1]);
            }
            return withMatrix({ elementType: "shape", contours }, maskMatrixAt(frameIndex));
        };
        /**
         * Builds the masked layer's element: one raw rectangle, or an instance in the out-of-slice case.
         * @returns Masked content element.
         */
        const maskedElement = () =>
            mask.maskedInstance
                ? maskInstanceElement(mask.maskedInstance)
                : withMatrix(maskRawShape(mask.maskedRect ?? points, "solid"), mask.maskedMatrix);
        /**
         * Builds one second-stack mask element from its per-frame polygon.
         * @param frameIndex Zero-based inner frame.
         * @returns Raw mask shape.
         */
        const secondMaskElement = (frameIndex: number) =>
            withMatrix(maskRawShape(held(mask.secondPoints ?? [], frameIndex), "solid"), maskMatrixAt(frameIndex));

        /**
         * Builds one layer's frames for a Classic span: the span frames share their start pose and
         * read `motion`, and the terminal keyframe plus later frames read `none` at the end pose.
         * @param count Frame count.
         * @param span Span start/end and one matrix per frame.
         * @param span.start First span frame.
         * @param span.end Terminal keyframe.
         * @param span.matrices One matrix per frame from `start` to `end`.
         * @param makeElement Builds the frame's elements from a matrix index.
         * @returns Layer frames.
         */
        const spanFrames = (
            count: number,
            span: { start: number; end: number; matrices: Matrix[] },
            makeElement: (matrixIndex: number) => object[],
        ) => {
            const frames: { startFrame: number; duration: number; tweenType: string; elements: object[] }[] = [];
            for (let frameIndex = 0; frameIndex < count; frameIndex++) {
                let startFrame = span.end,
                    duration = 1,
                    tweenType = "none",
                    matrixIndex = span.end;
                if (frameIndex < span.start) {
                    // The lead is one keyframe at frame 0 holding until the span starts.
                    startFrame = 0;
                    duration = span.start;
                    matrixIndex = span.start;
                } else if (frameIndex < span.end) {
                    startFrame = span.start;
                    duration = span.end - span.start;
                    tweenType = "motion";
                    matrixIndex = span.start;
                }
                frames.push({ startFrame, duration, tweenType, elements: makeElement(matrixIndex) });
            }
            return frames;
        };
        /**
         * Builds the frames of a mask or masked layer whose Classic span the copy converts.
         * @param itemName Library item name.
         * @param span Span start/end and one matrix per frame.
         * @param span.start First span frame.
         * @param span.end Terminal keyframe.
         * @param span.matrices One matrix per frame from `start` to `end`.
         * @returns Layer frames.
         */
        const classicSpanFrames = (itemName: string, span: { start: number; end: number; matrices: Matrix[] }) =>
            spanFrames(frameCount, span, (matrixIndex) => [
                maskInstanceElement(itemName, { matrix: span.matrices[matrixIndex - span.start] }),
            ]);

        /**
         * Builds one layer's frames for a Motion span: frames start..end report `motion object` and
         * expose per-frame poses through live x/y reads; the terminal keyframe is part of the span
         * and later frames hold it.
         * @param count Frame count.
         * @param span Span start/end, one pose per frame and optional Motion XML.
         * @param span.start First span frame.
         * @param span.end Terminal keyframe.
         * @param span.matrices One pose per frame from `start` to `end`.
         * @param span.xml Motion object XML for the span.
         * @param itemName Library item name for the instance element.
         * @returns Layer frames.
         */
        const motionSpanFrames = (
            count: number,
            span: { start: number; end: number; matrices: Matrix[]; xml?: string },
            itemName: string,
        ) =>
            Array.from({ length: count }, (_, frameIndex) => {
                const lead = frameIndex < span.start;
                const terminal = frameIndex >= span.end;
                const element = maskInstanceElement(itemName, { matrix: span.matrices[0] }) as Record<string, unknown>;
                /** Reads one frame's span pose, clamped to the span.
                 * @param index Frame offset from the span start.
                 * @returns Pose at that offset.
                 */
                const poseAt = (index: number) => span.matrices[Math.max(0, Math.min(span.matrices.length - 1, index))];
                defineMotionPose(element, () => poseAt(symbolCurrentFrame - span.start));
                let startFrame = span.start,
                    duration = span.end - span.start;
                if (lead) {
                    startFrame = 0;
                    duration = span.start;
                } else if (terminal) {
                    // Animate's terminal keyframe record covers the frames it holds, and every held
                    // frame shares that startFrame and duration.
                    startFrame = span.end;
                    duration = count - span.end;
                }
                return {
                    startFrame,
                    duration,
                    tweenType: lead ? "none" : "motion object",
                    elements: [element],
                    // Animate reads the Motion XML from the span's frame record.
                    getMotionObjectXML: () => span.xml ?? DEFAULT_MOTION_XML,
                };
            });

        /**
         * Builds the mask layer's frames: a converted Classic instance span, a sampled Motion span,
         * or the static mask.
         * @param fixture Mask fixture spec.
         * @returns Layer frames.
         */
        const maskLayerFrames = (fixture: NonNullable<SymbolFixture["innerMask"]>) => {
            if (fixture.maskInstanceMotion) {
                return motionSpanFrames(frameCount, fixture.maskInstanceMotion, fixture.maskInstance ?? "");
            }
            if (fixture.maskInstanceSpan) {
                return classicSpanFrames(fixture.maskInstance ?? "", fixture.maskInstanceSpan);
            }
            return staticFrames(
                frameCount,
                (frameIndex) => [maskElement(frameIndex)],
                fixture.maskInstanceTween ?? "none",
            );
        };
        const maskFrames = mask.shapeTween
            ? Array.from({ length: frameCount }, (_, frameIndex) => ({
                  startFrame: 0,
                  duration: frameCount - 1,
                  tweenType: "shape",
                  elements: [maskElement(frameIndex)],
              }))
            : maskLayerFrames(mask);
        const maskedInstanceSpan = mask.maskedInstanceSpan;
        const maskedInstanceMotion = mask.maskedInstanceMotion;
        let maskedFrames: { startFrame: number; duration: number; tweenType: string; elements: object[] }[];
        if (maskedInstanceMotion) {
            maskedFrames = motionSpanFrames(frameCount, maskedInstanceMotion, mask.maskedInstance ?? "");
        } else if (maskedInstanceSpan) {
            maskedFrames = classicSpanFrames(mask.maskedInstance ?? "", maskedInstanceSpan);
        } else {
            maskedFrames = staticFrames(frameCount, () => [maskedElement()], mask.maskedTween ?? "none");
        }
        if (mask.maskInstanceLaterKeyframe && mask.maskInstance) {
            const later = mask.maskInstanceLaterKeyframe;
            for (let frameIndex = later.frame; frameIndex < maskFrames.length; frameIndex++) {
                maskFrames[frameIndex] = {
                    startFrame: later.frame,
                    duration: 1,
                    tweenType: "none",
                    elements: [maskInstanceElement(mask.maskInstance, { matrix: later.matrix })],
                };
            }
        }
        if (mask.maskedInstanceLaterKeyframe && mask.maskedInstance) {
            const later = mask.maskedInstanceLaterKeyframe;
            for (let frameIndex = later.frame; frameIndex < maskedFrames.length; frameIndex++) {
                maskedFrames[frameIndex] = {
                    startFrame: later.frame,
                    duration: 1,
                    tweenType: "none",
                    elements: [maskInstanceElement(mask.maskedInstance, { matrix: later.matrix })],
                };
            }
        }
        const maskLayer = {
            name: "mask_shape",
            layerType: "mask",
            frames: maskFrames,
            maskClassicSpan: mask.maskInstanceSpan,
        };
        const maskedLayer = {
            name: "masked_shape",
            layerType: "masked",
            frames: maskedFrames,
            parentLayer: maskLayer,
            maskedClassicSpan: mask.maskedInstanceSpan,
        };
        layers = [];
        if (mask.folder) {
            layers.push({
                name: "MaskFolder",
                layerType: "folder",
                frames: staticFrames(frameCount, () => []),
            });
        }
        layers.push(maskLayer, maskedLayer);
        if (mask.secondPoints) {
            const secondMaskLayer = {
                name: "mask_shape_2",
                layerType: "mask",
                frames: staticFrames(frameCount, (frameIndex) => [secondMaskElement(frameIndex)]),
            };
            layers.push(secondMaskLayer, {
                name: "masked_shape_2",
                layerType: "masked",
                frames: maskedFrames,
                parentLayer: secondMaskLayer,
            });
        }
    }
    const fixtureFrameCount = symbol.innerMask
        ? Math.max(
              1,
              symbol.innerMask.points.length,
              symbol.innerMask.secondPoints?.length ?? 0,
              (symbol.innerMask.maskInstanceSpan?.end ?? 0) + 1,
              (symbol.innerMask.maskedInstanceSpan?.end ?? 0) + 1,
          )
        : frames.length;
    const item = {
        name: symbol.name,
        itemType: symbol.itemType ?? "graphic",
        timeline: {
            frameCount: symbol.frameCount === null ? undefined : (symbol.frameCount ?? fixtureFrameCount),
            currentLayer: 0,
            // Animate reports the Library item for a timeline opened with editItem; the
            // exporter's edit-context check distinguishes it from a scene timeline.
            libraryItem: { name: symbol.name, itemType: symbol.itemType ?? "graphic" },
            layers,
            /** Inner-timeline selection used by the Motion XML probe. */
            selectedFrames: null as number[] | null,
            /** Records an inner-timeline frame selection; Animate marks the document modified. */
            setSelectedFrames(start: number, end: number) {
                this.selectedFrames = [this.currentLayer, start, end];
                markDirty();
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
            convertToKeyframes(from: number, to: number) {
                convertCalls.push([-1, from, to]);
                // A mask pair's Classic span writes each converted frame's own instance pose; the
                // terminal keyframe keeps reading `none` (verification-runs/mask-tween-probe-rerun7-20261130T034003Z).
                const activeLayer = layers[this.currentLayer];
                let classicSpan: { start: number; end: number; matrices: Matrix[] } | undefined;
                if (activeLayer?.layerType === "mask") {
                    classicSpan = activeLayer.maskClassicSpan;
                } else if (activeLayer?.layerType === "masked") {
                    classicSpan = activeLayer.maskedClassicSpan;
                }
                if (classicSpan && activeLayer) {
                    for (let frameIndex = from; frameIndex < to; frameIndex++) {
                        Object.assign(activeLayer.frames[frameIndex], {
                            startFrame: frameIndex,
                            duration: 1,
                            tweenType: "motion",
                            elements: [
                                {
                                    ...activeLayer.frames[frameIndex].elements[0],
                                    matrix: classicSpan.matrices[frameIndex - classicSpan.start],
                                },
                            ],
                        });
                    }
                    return;
                }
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
    return item;
}
