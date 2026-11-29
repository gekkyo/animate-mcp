import type { TweenFixture, TweenRegion } from "./fixtures.mjs";

export type InkMeasurement = {
    area: number;
    cx: number;
    cy: number;
    maxInk: number;
    orientation: number;
    topRow: number;
    bottomRow: number;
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
export function authorsTween(fixture: TweenFixture): boolean;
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
        layers: Array<{
            shapes?: Array<{ ty: string; it: Array<{ ty: string; p: unknown; r: unknown; s: unknown }> }>;
            /** A rotating span on a symbol instance keys the precomp layer's transform instead. */
            ty?: number;
            ks?: { r?: { a?: number; k?: Array<{ t: number; s: number | number[] }> } };
        }>;
        assets?: Array<{ layers?: Array<unknown> }>;
    },
    groupRotations: TweenFixture["groupRotations"],
): void;
export function assertCompactPath(animation: { layers: Array<{ shapes: unknown[] }> }, region: TweenRegion): void;
export function assertMotionTransformCurve(
    animation: { layers: Array<{ refId?: string; ks: Record<string, { k?: unknown }> }> },
    region: TweenRegion,
): void;
export function assertAlphaCurve(
    animation: {
        layers: Array<{
            ks?: {
                o?: {
                    a?: number;
                    k: Array<{ t: number; s: number[]; e?: number[]; h?: number; o?: unknown; i?: unknown }>;
                };
            };
        }>;
    },
    region: TweenRegion,
): void;
export function assertAlphaHoldKeys(
    animation: {
        layers: Array<{
            ks?: {
                o?: {
                    a?: number;
                    k: Array<{ t: number; s: number[]; e?: number[]; h?: number; o?: unknown; i?: unknown }>;
                };
            };
        }>;
    },
    regions: TweenRegion[],
): void;

export function readLottieDocumentState(
    runValue: (code: string, description: string) => Promise<unknown>,
    pathURI: string,
): Promise<string>;
export function assertTweenDocumentUnchanged(
    runValue: (code: string, description: string) => Promise<unknown>,
    pathURI: string,
    stateBefore: string,
): Promise<void>;
export function readMovePositions(
    tweenReadback: string,
    layer: string,
): { startX: number; startY: number; endX: number; endY: number } | undefined;
export function assertEndSwapMoveCurve(
    animation: unknown,
    region: TweenRegion,
    positions: { startX: number; startY: number; endX: number; endY: number } | undefined,
): void;
