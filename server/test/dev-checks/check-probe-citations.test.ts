import assert from "node:assert/strict";
import { test } from "node:test";
import {
    abbreviatedCitationWarnings,
    badRunCitationWarnings,
    probeCitationWarnings,
} from "../../scripts/check-probe-citations.mjs";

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

test("probe citation check flags a leading-ellipsis run citation", () => {
    assert.deepEqual(abbreviatedCitationWarnings("See `...angles-20261126T093149Z/` for the run."), [
        '1: abbreviated run citation "`...angles-20261126T093149Z/`"; cite the full directory name',
    ]);
    assert.deepEqual(abbreviatedCitationWarnings("See `…T12-47-46-201Z-17953` for the run."), [
        '1: abbreviated run citation "`…T12-47-46-201Z-17953`"; cite the full directory name',
    ]);
});

test("probe citation check accepts a full run citation and a non-run path ellipsis", () => {
    assert.deepEqual(
        abbreviatedCitationWarnings(
            "See `verification-runs/reflect-clip-3stop-angles-20261126T093149Z/` and `.../Publish/Canvas/libs/1.0.0/createjs.min.js`.",
        ),
        [],
    );
});

test("probe citation check flags a malformed or nonexistent run name", () => {
    const typo = "See `verification-runs/reflect-clip-3stop-mc-in-mc-20261134928Z/`.";
    assert.deepEqual(badRunCitationWarnings(typo), [
        '1: run citation "reflect-clip-3stop-mc-in-mc-20261134928Z" has no YYYYMMDDTHHMMSSZ timestamp',
    ]);
    const good = "See `verification-runs/reflect-clip-3stop-mc-in-mc-20261126T134928Z/`.";
    assert.deepEqual(badRunCitationWarnings(good), []);
    assert.deepEqual(badRunCitationWarnings(good, new Set(["reflect-clip-3stop-mc-in-mc-20261126T134928Z"])), []);
    assert.deepEqual(badRunCitationWarnings(good, new Set()), [
        '1: run citation "reflect-clip-3stop-mc-in-mc-20261126T134928Z" matches no directory under verification-runs/',
    ]);
});
