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

test("Lottie frame limit matches across the tool, protocol parser and JSFL guard", async () => {
    const [protocol, tool] = await Promise.all([
        read("server/src/tools/lottie/protocol.ts"),
        read("server/src/tools/lottie/export-lottie.ts"),
    ]);
    const limit = numericConstant(protocol, "MAX_FRAMES");
    assert.equal(limit, 240);
    assert.equal(numericConstant(tool, "MAX_FRAMES"), limit);
    // The bundled JSFL concatenates @requires modules, so the guard holds wherever its file lives.
    const jsflGuard = bundle("lottie/export-lottie").match(/firstFrame \+ 1 > ([0-9]+)/);
    assert.ok(jsflGuard, "Missing the JSFL frame-limit guard");
    assert.equal(Number(jsflGuard[1]), limit);
});

test("group transform tolerances match across conversion, JSFL grouping and tween assertions", async () => {
    const [convert, smoke] = await Promise.all([
        read("server/src/tools/lottie/convert.ts"),
        read("server/verification/smoke/lib/lottie-tween-render.mjs"),
    ]);
    const jsfl = bundle("lottie/export-lottie");
    const conversion = {
        position: numericConstant(convert, "TWEEN_POSITION_TOLERANCE"),
        scale: numericConstant(convert, "TWEEN_SCALE_TOLERANCE"),
        rotation: numericConstant(convert, "TWEEN_ROTATION_TOLERANCE"),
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
