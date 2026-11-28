export type TweenRegion = {
    layer: string;
    top: number;
    bottom: number;
    type: string;
    reason: string;
    /** Expected ";detail" suffix, exactly, or a RegExp for details with per-run fitted values. */
    detail?: string | RegExp;
    /**
     * Explicit per-frame diagnostics (zero-based frames), for layers that mix reasons or kinds.
     * Overrides the reason/detail/diagnosticFrames derivation.
     */
    expectedDiagnostics?: Array<{
        frame: number;
        kind?: string;
        reason: string;
        detail?: string | RegExp;
    }>;
    /** Zero-based frames whose instance a color effect omits from Lottie. */
    omittedFrames?: number[];
    /**
     * Zero-based frames that render as a sub-pixel sliver in both (a near-zero Motion scale): only
     * presence and area agreement are asserted, because centroid and scale follow anti-aliasing.
     */
    sliverFrames?: number[];
    /** Zero-based frames outside the instance's exposure, where neither render shows it. */
    absentFrames?: number[];
    checkRotation?: boolean;
    /** Opacity tolerance override for a band whose Animate render is known to offset (Motion alpha). */
    alphaTolerance?: number;
    /** The band's layer opacity must export as a Bézier curve, not per-frame hold keys. */
    alphaCurve?: boolean;
    /** The band's Classic alpha span must export per-frame opacity hold keys (no Bézier handles). */
    alphaHoldKeys?: boolean;
    /** Asserts one opacity hold key for every exported frame (the non-custom alpha bands). */
    alphaFrameKeys?: boolean;
    /**
     * Exact opacity hold-key values at chosen frames, for bands whose first/last key is not 100/25
     * (a lead, tail or later static alpha key). Matched against exactly one exported opacity layer.
     */
    alphaKeyAt?: Array<{ frame: number; value: number }>;
    /**
     * An end-swap span that also moves: the exported instance `p` key must carry the ease re-fitted for
     * the old item's shortened span (`spanFrames` is the whole span, start to end keyframe), and move
     * by the authored delta scaled by the eased progress at its last frame.
     */
    endSwapMoveCurve?: { ease: number; spanFrames: number };
    /** The band's Motion instance must export p/r/s as Bézier curves, not per-frame hold keys. */
    transformCurve?: boolean;
    minRotationChecks?: number;
    compactPath?: boolean;
    diagnosticFrames?: number[];
    /** Inner layer a definition-scoped span reports in diagnostics instead of `layer`. */
    diagnosticLayer?: string;
    readback?: {
        startType?: string;
        duration?: number;
        middleType?: string;
        middleStart?: number;
        endType?: string;
    };
};

export type TweenFixture = {
    stageHeight: number;
    specs: Array<{
        layer: string;
        rotateMode?: string;
        times?: number;
        startRotation?: number;
        minMiddleRotation?: number;
        readbackTimes?: number;
        /** Library item used for the placed instance (defaults to tween_box). */
        item?: string;
        /** Stage pose of the placed instance (legacy single-span and span fixtures alike). */
        x?: number;
        y?: number;
        /** Legacy full-span end pose (`rotation`/`scale`/`endX`/`endY`). */
        endX?: number;
        endY?: number;
        rotation?: number;
        scale?: number;
        /** Multi-frame Graphic this layer places, authored with its own inner tween. */
        inner?: { name: string; x: number; y: number; endX: number; endY: number; frames: number };
        /** Graphic playback start, for a spec that places a Graphic without a stage tween. */
        firstFrame?: number;
        loop?: string;
        /**
         * Creates a one-frame graphic item of this name that contains the placed item, then places
         * that container on the stage (static nesting; the stage instance owns the tween).
         */
        container?: string;
        /** Zero-based frame that exposes the placed instance (defaults to 0). */
        startFrame?: number;
        /** Last zero-based frame that exposes the placed instance (defaults to the last exported frame). */
        endFrame?: number;
        /** Places a held layer with no tween; its readback row is skipped. */
        static?: boolean;
        /** Instance alpha percent applied to the placed element (colorMode "alpha"). */
        alpha?: number;
        /** Instance alpha percent applied to the span start keyframe (Classic alpha fixtures). */
        alphaStart?: number;
        /** Instance alpha percent applied to the span end keyframe (Classic alpha fixtures). */
        alphaEnd?: number;
        /** Applies a shared `all` custom ease or a per-property `color` curve to the tween. */
        customEase?: "all" | "color";
        /** Instance alpha percent applied to the item placed inside `container`. */
        containerAlpha?: number;
        /** Skips this spec's readback row without creating a tween. */
        noReadback?: boolean;
        /** Zero-based held frames that receive an alpha color effect. */
        colorFrames?: number[];
        keys?: Array<{
            frame: number;
            rotation?: number;
            scale?: number;
            /** Stage position of this keyframe's instance, so a partial span can translate. */
            x?: number;
            y?: number;
            /** Moves this keyframe's instance relative to its placement (px), independent of the placement offset. */
            dx?: number;
            dy?: number;
            /** Instance alpha percent on this keyframe (a static key outside the span included). */
            alpha?: number;
            /** Swaps the keyframe instance to this library item. */
            libraryItem?: string;
        }>;
        spans?: Array<{ start: number; end: number; ease: number; rotateMode?: string; times?: number }>;
        /** Library item swapped onto the last span's terminal keyframe (end-keyframe criterion). */
        endSwapItem?: string;
        /** Instance alpha percent set on the swapped terminal-keyframe item. */
        endSwapAlpha?: number;
    }>;
    regions: TweenRegion[];
    groupRotations: Array<{ start?: number; end?: number; rotations?: number[] }>;
    clippedRotation?: boolean;
    includeShapeMotion: boolean;
    /** Builds the Motion mirror/hoist document instead of the layer specs (see its builder). */
    motionEdges?: boolean;
    /** Builds the nested Motion-bounds document and asserts the precomp viewport covers its hull. */
    motionBounds?: { asset: string };
    /** Builds the Motion tint/brightness/advanced color-effect document instead of the layer specs. */
    motionColorEffects?: boolean;
    /** Asserts the export emitted this many root layers and no precomp asset. */
    expectLayers?: number;
    /** Asserts one shared precomp asset referenced by this many root layers. */
    sharedPrecomp?: { asset: string; instances: number };
    /**
     * Asserts an instance row emitted once per tween keyframe: one shared asset referenced by this
     * many clipped root layers.
     */
    instanceRuns?: Array<{ asset: string; runs: number }>;
};

export const TWEEN_FRAME_COUNT: number;
export const TWEEN_FIXTURES: Record<string, TweenFixture>;
export function tweenKeysForExport(spec: TweenFixture["specs"][number]): Array<{
    frame: number;
    rotation?: number;
    scale?: number;
    x?: number;
    y?: number;
    alpha?: number;
    libraryItem?: string;
}>;
export function buildTweenFixtureCode(
    pathURI: string,
    stage: { width: number; height: number; frameRate: number },
    fixture: TweenFixture,
): string;
