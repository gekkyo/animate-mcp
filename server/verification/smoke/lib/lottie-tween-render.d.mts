export type InkMeasurement = {
    area: number;
    cx: number;
    cy: number;
    maxInk: number;
    orientation: number;
    topRow: number;
    bottomRow: number;
};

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
    checkRotation?: boolean;
    minRotationChecks?: number;
    compactPath?: boolean;
    diagnosticFrames?: number[];
    readback?: {
        startType?: string;
        duration?: number;
        middleType?: string;
        middleStart?: number;
        endType?: string;
    };
};

export type TweenRecord = {
    frame: number;
    layer: string;
    animate: InkMeasurement;
    lottie: InkMeasurement;
    dx?: number;
    dy?: number;
    scaleError?: number;
    alphaError?: number;
    rotationErrorDegrees?: number | null;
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
        /**
         * Creates a one-frame graphic item of this name that contains the placed item, then places
         * that container on the stage (static nesting; the stage instance owns the tween).
         */
        container?: string;
        /** Zero-based frame that exposes the placed instance (defaults to 0). */
        startFrame?: number;
        /** Places a held layer with no tween; its readback row is skipped. */
        static?: boolean;
        /** Skips this spec's readback row without creating a tween. */
        noReadback?: boolean;
        /** Zero-based held frames that receive an alpha color effect. */
        colorFrames?: number[];
        keys?: Array<{
            frame: number;
            rotation?: number;
            scale?: number;
            /** Swaps the keyframe instance to this library item. */
            libraryItem?: string;
        }>;
        spans?: Array<{ start: number; end: number; ease: number; rotateMode?: string; times?: number }>;
    }>;
    regions: TweenRegion[];
    groupRotations: Array<{ start?: number; end?: number; rotations?: number[] }>;
    clippedRotation?: boolean;
    includeShapeMotion: boolean;
};

export const TWEEN_FRAME_COUNT: number;
export const TWEEN_FIXTURES: Record<string, TweenFixture>;
export function tweenKeysForExport(spec: TweenFixture["specs"][number]): Array<{
    frame: number;
    rotation?: number;
    scale?: number;
}>;
export function buildTweenFixtureCode(
    pathURI: string,
    stage: { width: number; height: number; frameRate: number },
    fixture: TweenFixture,
): string;
export function measureInk(
    png: { width: number; data: ArrayLike<number> },
    top: number,
    bottom: number,
): InkMeasurement;
export function buildTweenRecord(
    frame: number,
    region: TweenRegion,
    animate: InkMeasurement,
    lottie: InkMeasurement,
): TweenRecord;
export function assertTweenComparison(records: TweenRecord[], regions: TweenRegion[], clippedRotation?: boolean): void;
export function assertTweenReadback(readback: string, fixture: TweenFixture): void;
export function assertTweenDiagnostics(
    exported: {
        frameCount: number;
        diagnostics: Array<{ frame: number; layer: string; kind: string; reason?: string }>;
    },
    regions: TweenRegion[],
): void;
export function assertGroupRotations(
    animation: {
        layers: Array<{ shapes: Array<{ ty: string; it: Array<{ ty: string; p: unknown; r: unknown; s: unknown }> }> }>;
    },
    groupRotations: TweenFixture["groupRotations"],
): void;
export function assertCompactPath(animation: { layers: Array<{ shapes: unknown[] }> }, region: TweenRegion): void;
