export const LONG_FRAME_COUNT: number;
export const LONG_SYMBOL_NAME: string;
export const LONG_SYMBOL_LAYER: string;
export const RANGE_TIMELINE_FRAMES: number;
export const RANGE_START_FRAME: number;
export const RANGE_END_FRAME: number;
export const SYMBOL_SAMPLE_FRAMES: number[];
export const RANGE_SAMPLE_FRAMES: number[];
export function SYMBOL_LEFT(frame: number): number;
export function RANGE_LEFT(frame: number): number;
export function assertLongSymbolExport(exported: unknown, animation: unknown): void;
export function assertFlattenedSymbolExport(exported: unknown, animation: unknown): void;
export function assertLongRangeExport(exported: unknown, animation: unknown, frameCount: number): void;
export function assertFixtureReadback(
    rows: { frame: number; startFrame: number; left: number }[],
    frameCount: number,
    expectedLeft: (frame: number) => number,
    label: string,
): void;
