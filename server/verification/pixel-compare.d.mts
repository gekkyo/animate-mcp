export type PixelImage = { width: number; height: number; data: Uint8Array | Uint8ClampedArray | Buffer };
export type Tolerance = { mean: number; p99: number; max: number; fractionOver32: number };
export type Stats = { pixels: number; mean: number; p99: number; max: number; fractionOver32: number; pass: boolean };
export type WorstPixel = { x: number; y: number; difference: number; inBand: boolean };
export type RegionMetrics = Stats & { bandFraction: number; full: Stats; worst: WorstPixel[] };
export const DEFAULT_TOLERANCE: Tolerance;
export const MAX_BAND_FRACTION: number;
export function outlineBand(
    expected: PixelImage,
    area?: { left: number; top: number; right: number; bottom: number },
): Uint8Array;
export function compareRegions(
    expected: PixelImage,
    actual: PixelImage,
    regions: { label: string; left: number; top: number; right: number; bottom: number }[],
    options?: { tolerance?: Tolerance; inset?: number },
): Record<string, RegionMetrics>;
