import assert from "node:assert/strict";
import type { convert } from "../../src/tools/lottie/convert.js";
import { shapeItems } from "./convert-helpers.js";
import type { StageMatrix } from "./harness.js";

export const maskPoints: [number, number][] = [
    [0, 0],
    [30, 0],
    [30, 30],
    [0, 30],
];
// Stage instance masks stay single-contour; these definitions prove the stage gate rejects a real
// ring / two disjoint contours (not merely an invalid set that fails the island or open-contour rule).
export const stageRing: [number, number][] = [
    [10, 10],
    [50, 10],
    [50, 50],
    [10, 50],
];
export const stageRingHole: [number, number][] = [
    [20, 20],
    [20, 40],
    [40, 40],
    [40, 20],
];
export const stageDisjointA: [number, number][] = [
    [0, 0],
    [20, 0],
    [20, 20],
    [0, 20],
];
export const stageDisjointB: [number, number][] = [
    [30, 0],
    [50, 0],
    [50, 20],
    [30, 20],
];
export const movedPoints: [number, number][] = [
    [5, 5],
    [25, 5],
    [25, 25],
    [5, 25],
];
// A Shape-tween mask span's per-frame contours; a real morph changes the vertex count per frame
// (live probe verification-runs/mask-shape-tween-probe-20261129T073420Z).
export const tweenFrame0: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 40],
    [0, 40],
];
export const tweenFrame1: [number, number][] = [
    [0, 0],
    [35, 5],
    [45, 25],
    [20, 45],
    [-5, 25],
];
export const tweenFrame2: [number, number][] = [
    [0, 0],
    [30, 0],
    [40, 20],
    [20, 40],
    [-10, 40],
    [-10, 20],
];
export const tweenFrame3: [number, number][] = [
    [0, 0],
    [30, 0],
    [40, 20],
    [25, 40],
    [10, 45],
    [-10, 40],
    [-10, 20],
];

/**
 * Splits one extraction payload into rows by tag.
 * @param payload Raw JSFL extraction.
 * @returns Rows grouped by their first field.
 */
export function rowsByTag(payload: unknown) {
    const rows = String(payload).split("\n");
    return (tag: string) => rows.filter((row) => row.startsWith(`${tag}|`));
}

/**
 * Lists the layers named by `mask` diagnostics.
 * @param payload Raw JSFL extraction.
 * @returns Decoded diagnostic layer names.
 */
export function maskDiagnosticLayers(payload: unknown) {
    return rowsByTag(payload)("D")
        .filter((row) => row.split("|")[3] === "mask")
        .map((row) => decodeURIComponent(row.split("|")[2]));
}

/**
 * Reads the static path points of one exported mask.
 * @param mask Exported mask property, or undefined.
 * @returns The mask's path points.
 */
export function maskPathPoints(mask: { pt: { k: unknown } } | undefined): [number, number][] {
    assert.ok(mask, "the layer carries a mask");
    return (mask.pt.k as { v: [number, number][] }).v;
}

/**
 * Asserts a rejected mask pair leaves no mask/symbol row and reports both layers as `mask`.
 * @param payload Raw JSFL extraction.
 * @param names Decoded layer names that must carry a `mask` diagnostic.
 * @param label Optional case label added to failure messages.
 */
export function assertOmittedMaskPair(payload: unknown, names: string[], label = "") {
    const where = label ? `${label}: ` : "";
    assert.deepEqual(rowsByTag(payload)("K"), [], `${where}no K row is written`);
    assert.deepEqual(rowsByTag(payload)("S"), [], `${where}no S row is written`);
    assert.ok(
        rowsByTag(payload)("D").every((row) => row.split("|")[3] === "mask"),
        `${where}every diagnostic is a mask diagnostic`,
    );
    for (const name of names) {
        assert.ok(maskDiagnosticLayers(payload).includes(name), `${where}mask diagnostic names ${name}`);
    }
}

// The harness symbol fixture's local contour is the stage rectangle (10,20)-(70,80).
export const localMaskPoints: number[][] = [
    [10, 20],
    [70, 20],
    [70, 80],
    [10, 80],
];

/**
 * Applies an affine matrix to every coordinate pair of a contour, quadratic controls included.
 * @param points Contour points in symbol-local coordinates.
 * @param matrix Element matrix.
 * @returns Transformed stage points.
 */
export function applyMatrix(points: number[][], matrix: StageMatrix): number[][] {
    return points.map((point) => {
        const transformed: number[] = [];
        for (let index = 0; index + 1 < point.length; index += 2) {
            transformed.push(
                matrix.a * point[index] + matrix.c * point[index + 1] + matrix.tx,
                matrix.b * point[index] + matrix.d * point[index + 1] + matrix.ty,
            );
        }
        return transformed;
    });
}

/**
 * Builds the matrix Animate reports for one authored pose.
 * Animate's `skewX` is the second axis angle, not a shear (docs/animate-quirks.md).
 * @param scaleX Horizontal scale.
 * @param scaleY Vertical scale.
 * @param rotationDegrees Rotation.
 * @param skewDegrees Extra second-axis angle.
 * @param tx Horizontal translation.
 * @param ty Vertical translation.
 * @returns Pose matrix.
 */
export function poseMatrix(
    scaleX: number,
    scaleY: number,
    rotationDegrees: number,
    skewDegrees: number,
    tx: number,
    ty: number,
): StageMatrix {
    const rotationRadians = (rotationDegrees * Math.PI) / 180;
    const skewRadians = (skewDegrees * Math.PI) / 180;
    return {
        a: scaleX * Math.cos(rotationRadians),
        b: scaleX * Math.sin(rotationRadians),
        c: -scaleY * Math.sin(rotationRadians + skewRadians),
        d: scaleY * Math.cos(rotationRadians + skewRadians),
        tx,
        ty,
    };
}

/**
 * Reads the points of one K row.
 * @param row K row.
 * @returns Numeric contour points.
 */
export function parseKPoints(row: string): number[][] {
    return row
        .split("|")[6]
        .split(";")
        .map((point) => point.split(",").map(Number));
}

/**
 * Asserts two contours match within a tolerance, including quadratic controls.
 * @param actual Actual contour.
 * @param expected Expected contour.
 * @param label Failure label.
 */
export function assertContourClose(actual: number[][], expected: number[][], label: string) {
    assert.equal(actual.length, expected.length, `${label} keeps the vertex count`);
    for (const [pointIndex, point] of expected.entries()) {
        assert.equal(actual[pointIndex].length, point.length, `${label} point ${pointIndex} keeps its controls`);
        for (const [coordinate, value] of point.entries()) {
            assert.ok(
                Math.abs(actual[pointIndex][coordinate] - value) <= 1e-6,
                `${label} point ${pointIndex} coordinate ${coordinate}: ${actual[pointIndex][coordinate]} vs ${value}`,
            );
        }
    }
}

// Five eased frames whose per-frame instance matrices the copy conversion would write.
export const classicSpanMatrices: StageMatrix[] = Array.from({ length: 5 }, (_, frame) =>
    poseMatrix(1 + 0.1 * frame, 1, 10 * frame, 4 * frame, 40 + 20 * frame, 40 + 10 * frame),
);
// Three horizontal poses of the masked layer's Graphic instance; the content moves across the mask.
export const movingContentMatrices: StageMatrix[] = [
    { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
    { a: 1.2, b: 0, c: 0, d: 1.2, tx: 90, ty: 40 },
    { a: 1.2, b: 0.2, c: -0.2, d: 1.2, tx: 140, ty: 40 },
];

/**
 * Reads the points of one S row.
 * @param row S row.
 * @returns Numeric contour points.
 */
export function parseSPoints(row: string): number[][] {
    return row
        .split("|")[6]
        .split(";")
        .map((point) => point.split(",").map(Number));
}

/**
 * Reads the one content contour key of an exported masked layer.
 * @param animation Exported Lottie animation.
 * @returns The shape item's path property.
 */
export function maskedContentPath(animation: ReturnType<typeof convert>["animation"]) {
    const content = shapeItems(animation.layers[0]).find((item) => item.ty === "sh");
    assert.ok(content && content.ty === "sh", "the masked layer keeps its contour");
    return content.ks;
}

// A ring's additive fill plus its subtractive hole; the hole is an interior no-fill contour.
export const ringFill: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 40],
    [0, 40],
];
export const ringHole: [number, number][] = [
    [10, 10],
    [30, 10],
    [30, 30],
    [10, 30],
];

/**
 * Formats one contour's points for a K row.
 * @param points Contour points.
 * @returns Semicolon-separated points.
 */
export function contourText(points: [number, number][]): string {
    return points.map((point) => point.join(",")).join(";");
}

// Three eased Motion poses: frame 1 (110) is not the linear midpoint (120), so the exported rows
// must come from the sampled per-frame reads.
export const motionMaskMatrices: StageMatrix[] = [
    { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 40 },
    { a: 1, b: 0, c: 0, d: 1, tx: 110, ty: 40 },
    { a: 1, b: 0, c: 0, d: 1, tx: 200, ty: 40 },
];
