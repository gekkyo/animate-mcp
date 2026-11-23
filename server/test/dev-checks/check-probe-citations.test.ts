import assert from "node:assert/strict";
import { test } from "node:test";
import { probeCitationWarnings } from "../../scripts/check-probe-citations.mjs";

test("probe citation check accepts a claim backed by a recorded run on the same line", () => {
    const line =
        "The flipped span matched Animate's PNGs (OS-temp `probe-motion-1/`; live smoke `verification-runs/lottie-render-2026-01-01T00-00-00-000Z-1`).";
    assert.deepEqual(probeCitationWarnings(line), []);
});

test("probe citation check flags an OS-temp claim without a recorded run", () => {
    const line = "The flipped span matched Animate's PNGs at 0 px (OS-temp `probe-motion-1/`).";
    assert.deepEqual(probeCitationWarnings(line), [
        '1: "matched" Animate claim cites probe evidence without a verification-runs/ run',
    ]);
});

test("probe citation check ignores lines with no verified Animate claim", () => {
    assert.deepEqual(probeCitationWarnings("OS-temp `probe-motion-1/` is not reproducible evidence."), []);
    assert.deepEqual(probeCitationWarnings("The export matched its fixture (verification-runs/lottie-render-x)."), []);
});
