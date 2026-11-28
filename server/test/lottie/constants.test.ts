import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { bundle } from "../../src/runtime/jsfl-bundle.js";

/** Reads a repository file as UTF-8.
 * @param path Repository-relative path.
 * @returns File contents.
 */
const read = (path: string) => readFile(new URL(`../../../${path}`, import.meta.url), "utf8");

/** Extracts the numeric value assigned to a named constant.
 * @param source Source text.
 * @param name Constant name.
 * @returns The assigned value.
 */
function numericConstant(source: string, name: string): number {
    const match = source.match(new RegExp(`\\b${name}\\s*=\\s*([0-9.]+)`));
    assert.ok(match, `Missing ${name}`);
    return Number(match[1]);
}

test("no Lottie frame-count limit remains in the tool, protocol parser or JSFL", async () => {
    const [protocol, tool] = await Promise.all([
        read("server/src/tools/lottie/protocol.ts"),
        read("server/src/tools/lottie/export-lottie.ts"),
    ]);
    assert.doesNotMatch(protocol, /MAX_FRAMES/);
    assert.doesNotMatch(tool, /MAX_FRAMES/);
    // The bundled JSFL concatenates @requires modules, so this holds wherever the gates lived.
    const jsfl = bundle("lottie/export-lottie");
    assert.doesNotMatch(jsfl, /firstFrame \+ 1 > \d+/);
    assert.doesNotMatch(jsfl, /frameCount <= \d+/);
});

test("group transform tolerances match across conversion, JSFL grouping and tween assertions", async () => {
    const [model, smoke] = await Promise.all([
        read("server/src/tools/lottie/model.ts"),
        read("server/verification/smoke/lib/lottie/tween/assertions.mjs"),
    ]);
    const jsfl = bundle("lottie/export-lottie");
    const conversion = {
        position: numericConstant(model, "TWEEN_POSITION_TOLERANCE"),
        scale: numericConstant(model, "TWEEN_SCALE_TOLERANCE"),
        rotation: numericConstant(model, "TWEEN_ROTATION_TOLERANCE"),
    };
    // Ticket tolerance: position 0.5 px, scale and opacity 1 %, rotation 1 degree.
    assert.deepEqual(conversion, { position: 0.5, scale: 0.01, rotation: 1 });
    assert.deepEqual(
        {
            position: numericConstant(jsfl, "GROUP_POSITION_TOLERANCE"),
            scale: numericConstant(jsfl, "GROUP_SCALE_TOLERANCE"),
            rotation: numericConstant(jsfl, "GROUP_ROTATION_TOLERANCE"),
        },
        conversion,
        "JSFL group tolerances must match the TypeScript conversion",
    );
    assert.deepEqual(
        {
            position: numericConstant(smoke, "TWEEN_POSITION_TOLERANCE"),
            scale: numericConstant(smoke, "TWEEN_SCALE_TOLERANCE"),
        },
        { position: conversion.position, scale: conversion.scale },
        "tween render tolerances must match the conversion",
    );
    assert.equal(
        numericConstant(smoke, "TWEEN_ALPHA_TOLERANCE"),
        conversion.scale,
        "opacity tolerance is the same 1 % as scale",
    );
});

/** Reads the relative shear bound of each `Math.abs(<dot product>) > <bound> * <scale>` check.
 * @param source Source text.
 * @returns Bounds in source order.
 */
function shearBounds(source: string): number[] {
    return [...source.matchAll(/Math\.abs\([^;\n]*?\)\s*(?:>|<=)\s*([0-9.]+(?:e-?[0-9]+)?)\s*\*\s*(?:scaleX|sx)/g)].map(
        (match) => Number(match[1]),
    );
}

test("instance and gradient shear thresholds match across JSFL and TypeScript", async () => {
    const [properties, symbol, tweenGroup, contours] = await Promise.all([
        read("server/src/tools/lottie/properties.ts"),
        read("server/jsfl/lottie/symbol.jsfl"),
        read("server/jsfl/lottie/tween-group.jsfl"),
        read("server/jsfl/lottie/contours.jsfl"),
    ]);
    // properties.ts holds the instance check first (instanceTransform), then the gradient one.
    const [instanceTs, gradientTs] = shearBounds(properties);
    assert.equal(instanceTs, 1e-4, "TS instance shear bound");
    assert.equal(gradientTs, 1e-3, "TS gradient shear bound");
    assert.deepEqual(shearBounds(symbol), [instanceTs], "symbol.jsfl instance shear bound");
    assert.deepEqual(shearBounds(tweenGroup), [instanceTs], "tween-group.jsfl groupTransform shear bound");
    assert.deepEqual(shearBounds(contours), [gradientTs], "contours.jsfl gradient shear bound");
    // The relative determinant floor of a gradient matrix.
    /**
     * Reads the determinant floor of each gradient matrix check.
     * @param source Source text.
     * @returns Floors in source order.
     */
    const floor = (source: string) =>
        [...source.matchAll(/determinant <= ([0-9.e-]+) \* scaleX \* scaleY/g)].map((m) => Number(m[1]));
    assert.deepEqual(floor(properties), [1e-9]);
    assert.deepEqual(floor(contours), [1e-9]);
});
