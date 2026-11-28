// Re-runs the tween render assertions offline against a recorded run: `npm run smoke:replay [run-dir]`.
// No Animate and no browser: measurements come from the recorded PNGs, and missing evidence is skipped.
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import {
    assertCompactPath,
    assertEndSwapMoveCurve,
    assertGroupRotations,
    assertTweenComparison,
    assertTweenDiagnostics,
    assertTweenReadback,
    buildTweenRecord,
    measureInk,
    readMovePositions,
} from "./lib/lottie/tween/assertions.mjs";
import { TWEEN_FIXTURES, TWEEN_FRAME_COUNT } from "./lib/lottie/tween/fixtures.mjs";
import { resolveRunDir } from "./lib/run-selection.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const RUNS_DIR = join(REPOSITORY, "verification-runs");

/** Checks whether a path exists.
 * @param path File or directory path.
 * @returns True when the path exists.
 */
async function exists(path) {
    try {
        await stat(path);
        return true;
    } catch {
        return false;
    }
}

/** Reads the layer names present in recorded tween-readback rows.
 * @param readback Recorded tab-delimited readback text.
 * @returns Layer names the recording contains.
 */
function recordedReadbackLayers(readback) {
    return new Set(
        readback
            .trim()
            .split("\n")
            .map((line) => line.split("\t")[1]),
    );
}

/** Restricts a fixture to the layers the recording contains.
 * @param fixture Current tween fixture.
 * @param layers Layer names present in the recording.
 * @returns Fixture view without layers that have no recorded evidence.
 */
function recordedFixtureView(fixture, layers) {
    return {
        ...fixture,
        specs: fixture.specs.filter((spec) => layers.has(spec.layer)),
        regions: fixture.regions.filter((region) => layers.has(region.layer)),
    };
}

/** Reads the successful export_lottie calls recorded by the run.
 * @param runDir Recorded run directory.
 * @returns Recorded export calls.
 */
async function readRecordedExports(runDir) {
    const path = join(runDir, "mcp-calls.jsonl");
    if (!(await exists(path))) {
        return [];
    }
    const calls = [];
    for (const line of (await readFile(path, "utf8")).split("\n")) {
        if (!line.trim()) {
            continue;
        }
        const call = JSON.parse(line);
        if (call.tool === "export_lottie" && !call.result?.isError) {
            calls.push(call);
        }
    }
    return calls;
}

/** Rebuilds the comparison records from the recorded Animate and Lottie PNGs.
 * @param tweenDir Recorded tween evidence directory for one fixture.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns Records in frame order, or null when a PNG is missing.
 */
async function compareRecordedFrames(tweenDir, fixture) {
    const records = [];
    for (let frame = 0; frame < TWEEN_FRAME_COUNT; frame++) {
        const name = `frame-${String(frame).padStart(2, "0")}.png`;
        const animatePath = join(tweenDir, "animate-png", name);
        const lottiePath = join(tweenDir, "lottie-png", name);
        if (!(await exists(animatePath)) || !(await exists(lottiePath))) {
            return null;
        }
        const animatePng = PNG.sync.read(await readFile(animatePath));
        const lottiePng = PNG.sync.read(await readFile(lottiePath));
        for (const region of fixture.regions) {
            const { top, bottom } = region;
            records.push(
                buildTweenRecord(
                    frame,
                    region,
                    measureInk(animatePng, top, Math.min(bottom, animatePng.height)),
                    measureInk(lottiePng, top, Math.min(bottom, lottiePng.height)),
                ),
            );
        }
    }
    return records;
}

/** Reads the comparison records written by the live run.
 * @param tweenDir Recorded tween evidence directory for one fixture.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns Records in recorded order, or null when the file is missing.
 */
async function readRecordedComparison(tweenDir, fixture) {
    const path = join(tweenDir, "tween-comparison.json");
    if (!(await exists(path))) {
        return null;
    }
    const recorded = JSON.parse(await readFile(path, "utf8"));
    return recorded.map((record) => {
        const region = fixture.regions.find((entry) => entry.layer === record.layer);
        assert.ok(region, `unknown fixture ${record.layer}`);
        return buildTweenRecord(record.frame, region, record.animate, record.lottie);
    });
}

const skipped = [];
const args = process.argv.slice(2);
const strict = args.includes("--strict");
const runDir = await resolveRunDir(
    args.find((argument) => !argument.startsWith("--")),
    RUNS_DIR,
);
const recordedExports = await readRecordedExports(runDir);
for (const [name, fixture] of Object.entries(TWEEN_FIXTURES)) {
    const tweenDir = join(runDir, "tween", name);
    const readbackPath = join(tweenDir, "tween-readback.tsv");
    const animationPath = join(tweenDir, "animation.json");
    if (!(await exists(tweenDir))) {
        skipped.push(`${name}: no tween/${name} evidence`);
        continue;
    }
    // A fixture may gain a layer after a run was recorded. The recording then has no row, animation
    // or diagnostic for it, so assert only the layers its readback rows name; an unknown recorded
    // layer still fails the row count and unknown-fixture checks.
    let view = fixture;
    let recordedReadback = null;
    if (await exists(readbackPath)) {
        const readback = await readFile(readbackPath, "utf8");
        recordedReadback = readback;
        const layers = recordedReadbackLayers(readback);
        view = recordedFixtureView(fixture, layers);
        for (const { layer } of fixture.regions) {
            if (!layers.has(layer)) {
                skipped.push(`${name}: ${layer} readback missing evidence`);
            }
        }
        // A rotation expectation names its layer; one absent from the recording is a newer fixture
        // layer, so state that skip explicitly instead of dropping it silently. --strict fails on
        // any such skip, which keeps an older run from counting as evidence for the new layer.
        const missingRotations = (view.groupRotations ?? []).filter(
            (rotation) => rotation.layer !== undefined && !layers.has(rotation.layer),
        );
        for (const rotation of missingRotations) {
            skipped.push(`${name}: ${rotation.layer} rotation expectation missing evidence (newer fixture layer)`);
        }
        view = {
            ...view,
            groupRotations: (view.groupRotations ?? []).filter(
                (rotation) => rotation.layer === undefined || layers.has(rotation.layer),
            ),
        };
        assertTweenReadback(readback, view);
    } else {
        skipped.push(`${name}: readback (tween-readback.tsv)`);
    }
    if (await exists(animationPath)) {
        const animation = JSON.parse(await readFile(animationPath, "utf8"));
        // groupRotations has no layer association, so a partial view cannot attribute it; keep the
        // fixture's full expectation rather than guessing.
        assertGroupRotations(animation, view.groupRotations);
        const compactRegion = view.regions.find(({ compactPath }) => compactPath);
        if (compactRegion) {
            assertCompactPath(animation, compactRegion);
        }
        // `view` holds only the layers the recording has, so an older run skips a newer band (strict fails it).
        for (const region of view.regions.filter(({ endSwapMoveCurve }) => endSwapMoveCurve)) {
            assertEndSwapMoveCurve(animation, region, readMovePositions(recordedReadback ?? "", region.layer));
        }
    } else {
        skipped.push(`${name}: group rotations and compact path (animation.json)`);
    }
    const recordedExport = recordedExports.find((call) =>
        String(call.args?.outputDir).replaceAll("\\", "/").endsWith(`tween/${name}/lottie`),
    );
    if (recordedExport?.result?.structuredContent) {
        assertTweenDiagnostics(recordedExport.result.structuredContent, view.regions);
    } else {
        skipped.push(`${name}: export diagnostics (mcp-calls.jsonl)`);
    }
    // A newly added layer has no recorded frames, so compare only the recorded layers' bands; this
    // is the same partial view used for readback. It is needed here because an empty new band would
    // otherwise assert "Animate frame N shows <layer>" against evidence the run never captured.
    const records = (await compareRecordedFrames(tweenDir, view)) ?? (await readRecordedComparison(tweenDir, view));
    if (records) {
        assertTweenComparison(records, view.regions, view.clippedRotation);
    } else {
        skipped.push(`${name}: frame comparison (animate-png/lottie-png or tween-comparison.json)`);
    }
}
for (const note of skipped) {
    console.log(`skipped: ${note}`);
}
if (skipped.length > 0 && strict) {
    // A run with skipped assertions proves nothing about them; --strict turns that into a failure.
    console.error(`Lottie render replay: ${skipped.length} assertion group(s) skipped, so ${runDir} is not evidence`);
    process.exit(1);
}
console.log(
    `Lottie render replay passed against recorded evidence: ${runDir}${skipped.length > 0 ? ` (${skipped.length} skipped, NOT verified)` : ""}`,
);
