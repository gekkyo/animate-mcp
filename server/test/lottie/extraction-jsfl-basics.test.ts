import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { shapeItems } from "./convert-helpers.js";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie } from "./payload.js";

test("export_lottie JSFL extracts without selection or shape-edit calls and restores the frame", async () => {
    const called = await callExportLottie(join(tmpdir(), "movie.fla"));
    try {
        assert.doesNotMatch(called.generatedJsfl, /\.selection\s*=|\b(?:beginEdit|endEdit|selectNone)\s*\(/);
        assert.match(called.generatedJsfl, /finally/);
        assert.match(called.generatedJsfl, /uriToPlatformPath/);
        assert.match(called.generatedJsfl, /pathURI/);
        assert.match(called.generatedJsfl, /shapeIndex/);
        assert.match(called.generatedJsfl, /non-finite-contour/);
        assert.match(called.generatedJsfl, /non-solid-fill/);
    } finally {
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL accepts the expected exterior noFill plus interior solid contours", async () => {
    const { result, error, timeline } = await runExportLottieJsfl({});
    assert.equal(error, undefined);
    assert.match(String(result), /S\|0\|0\|Shapes\|#123456\|1\|/);
    assert.doesNotMatch(String(result), /\|hole(?:\n|$)/);
    assert.equal(timeline.currentFrame, 7);
});

test("production JSFL extraction rows round-trip through the Lottie parser", async () => {
    const raw = await runExportLottieJsfl({
        edgeOverrides: Array.from({ length: 4 }, () => ({
            stroke: {
                style: "solid",
                color: "#FF0000",
                thickness: 4,
                capType: "none",
                joinType: "round",
                miterLimit: 3,
            },
        })),
    });
    assert.equal(raw.error, undefined);
    const root = await mkdtemp(join(tmpdir(), "lottie-roundtrip-"));
    const outputDir = join(root, "out");
    const flaPath = "/tmp/movie.fla";
    const called = await callExportLottie(flaPath, { outputDir }, String(raw.result));
    try {
        assert.equal(called.result.isError, undefined, JSON.stringify(called.result));
        const animation = JSON.parse(await readFile(join(outputDir, "movie.json"), "utf8"));
        const stroke = shapeItems(animation.layers[0]).find(({ ty }: { ty: string }) => ty === "st");
        assert.deepEqual(stroke?.c.k[0].s, [1, 0, 0, 1]);
        assert.equal(stroke?.w.k[0].s[0], 4);
        assert.equal(stroke?.lc, 1);
        assert.equal(stroke?.lj, 2);
        assert.equal(stroke?.ml, 3);
        assert.deepEqual((called.result.structuredContent as { diagnostics: unknown[] }).diagnostics, []);
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
});

test("production export_lottie JSFL restores currentFrame after an extraction exception", async () => {
    const { error, timeline } = await runExportLottieJsfl({ throwAtFrame: 1 });
    assert.match(String(error), /fixture frame access failed/);
    assert.equal(timeline.currentFrame, 7);
});
