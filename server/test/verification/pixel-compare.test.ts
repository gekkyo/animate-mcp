import assert from "node:assert/strict";
import { test } from "node:test";
import { compareRegions, outlineBand } from "../../verification/pixel-compare.mjs";

type Image = { width: number; height: number; data: Uint8Array };

const SIZE = 120;
const LOW = 20;
const HIGH = 100;

/**
 * Builds a white image with a grey square whose edge pixels are half transparent.
 * @returns The expected image.
 */
function expectedImage(): Image {
    const data = new Uint8Array(SIZE * SIZE * 4).fill(255);
    for (let y = LOW; y < HIGH; y++) {
        for (let x = LOW; x < HIGH; x++) {
            const edge = x === LOW || y === LOW || x === HIGH - 1 || y === HIGH - 1;
            data.set([100, 100, 100, edge ? 128 : 255], (y * SIZE + x) * 4);
        }
    }
    return { width: SIZE, height: SIZE, data };
}

/**
 * Builds the render equal to the expected image composited on white.
 * @param expected Expected image.
 * @returns The matching actual image.
 */
function matchingActual(expected: Image): Image {
    const data = new Uint8Array(expected.data);
    for (let i = 0; i < SIZE * SIZE; i++) {
        const alpha = expected.data[i * 4 + 3] / 255;
        const value = Math.round(100 * alpha + 255 * (1 - alpha));
        if (expected.data[i * 4] === 100) {
            data.set([value, value, value, 255], i * 4);
        }
    }
    return { width: SIZE, height: SIZE, data };
}

const region = [{ label: "all", left: 0, top: 0, right: SIZE, bottom: SIZE }];

test("a difference confined to the outline band is excluded from interior and the gate", () => {
    const expected = expectedImage();
    const actual = matchingActual(expected);
    actual.data.set([255, 255, 255, 255], (LOW * SIZE + 50) * 4); // edge pixel completely wrong
    const result = compareRegions(expected, actual, region, { inset: 0 }).all;
    assert.equal(result.pass, true);
    assert.equal(result.max, 0);
    assert.ok(result.full.max > 64);
    assert.deepEqual(result.worst, [{ x: 50, y: LOW, difference: 78, inBand: true }]);
});

test("a difference in the interior fails", () => {
    const expected = expectedImage();
    const actual = matchingActual(expected);
    actual.data.set([255, 255, 255, 255], (60 * SIZE + 60) * 4);
    const result = compareRegions(expected, actual, region, { inset: 0 }).all;
    assert.equal(result.pass, false);
    assert.ok(result.max > 64);
});

test("a band covering too much of the region fails", () => {
    const data = new Uint8Array(SIZE * SIZE * 4).fill(255);
    for (let i = 0; i < SIZE * SIZE; i++) {
        data[i * 4 + 3] = 128;
    }
    const expected = { width: SIZE, height: SIZE, data };
    assert.equal(
        outlineBand(expected).every((value) => value === 1),
        true,
    );
    assert.equal(compareRegions(expected, matchingActual(expected), region, { inset: 0 }).all.pass, false);
});

test("mismatched image sizes throw", () => {
    const expected = expectedImage();
    assert.throws(() => compareRegions(expected, { ...expected, width: SIZE - 1 }, region));
});

test("a hard alpha step is excluded only when the image has partial alpha elsewhere", () => {
    const solid = new Uint8Array(SIZE * SIZE * 4).fill(255);
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            solid[(y * SIZE + x) * 4 + 3] = x >= 60 ? 255 : 0;
        }
    }
    const hard = { width: SIZE, height: SIZE, data: solid };
    assert.equal(outlineBand(hard)[60 * SIZE + 60], 0);
    const mixed = { width: SIZE, height: SIZE, data: new Uint8Array(solid) };
    mixed.data[3] = 128;
    assert.equal(outlineBand(mixed)[60 * SIZE + 60], 1);
    assert.equal(outlineBand(mixed)[60 * SIZE + 90], 0);
    // partial alpha outside the area does not widen the band inside it
    assert.equal(outlineBand(mixed, { left: 50, top: 50, right: 100, bottom: 100 })[60 * SIZE + 60], 0);
});

test("an actual-side partial-coverage seam is excluded as band", () => {
    // expected is fully opaque, so the band can only come from the rendered side's seam pixels
    const expectedData = new Uint8Array(SIZE * SIZE * 4).fill(255);
    for (let y = 40; y < 80; y++) {
        for (let x = 40; x < 80; x++) {
            expectedData.set([255, 0, 0, 255], (y * SIZE + x) * 4);
        }
    }
    const expected = { width: SIZE, height: SIZE, data: expectedData };
    const actualData = new Uint8Array(expectedData);
    for (let y = 40; y < 80; y++) {
        actualData[(y * SIZE + 60) * 4 + 3] = 190; // seam: red at partial coverage composites to 65 off
    }
    const result = compareRegions(expected, { width: SIZE, height: SIZE, data: actualData }, region, { inset: 0 }).all;
    assert.equal(result.pass, true);
    assert.equal(result.max, 0);
    assert.equal(result.full.max, 65);
    assert.ok(result.bandFraction > 0 && result.bandFraction < 0.15);
});

test("an actual image half-transparent everywhere covers the region in band and fails", () => {
    const expected = expectedImage();
    const actualData = new Uint8Array(SIZE * SIZE * 4);
    for (let i = 0; i < SIZE * SIZE; i++) {
        actualData.set([100, 100, 100, 128], i * 4);
    }
    const actual = { width: SIZE, height: SIZE, data: actualData };
    const result = compareRegions(expected, actual, region, { inset: 0 }).all;
    assert.ok(result.bandFraction > 0.15);
    assert.equal(result.pass, false);
});
