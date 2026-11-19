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
    checkRotation?: boolean;
    minRotationChecks?: number;
    compactPath?: boolean;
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
    }>;
    regions: TweenRegion[];
    groupRotations: Array<{ start: number; end: number }>;
    clippedRotation?: boolean;
    includeShapeMotion: boolean;
};

export const TWEEN_FRAME_COUNT: number;
export const TWEEN_FIXTURES: Record<string, TweenFixture>;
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
        diagnostics: Array<{ frame: number; layer: string; kind: string; reason: string }>;
    },
    regions: TweenRegion[],
): void;
export function assertGroupRotations(
    animation: {
        layers: Array<{ shapes: Array<{ ty: string; it: Array<{ ty: string; p: unknown; r: unknown; s: unknown }> }> }>;
    },
    groupRotations: Array<{ start: number; end: number }>,
): void;
export function assertCompactPath(animation: { layers: Array<{ shapes: unknown[] }> }, region: TweenRegion): void;
