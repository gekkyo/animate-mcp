// Re-runs the tween render assertions offline against a recorded run: `npm run smoke:replay [run-dir]`.
// No Animate and no browser: measurements come from the recorded PNGs, and missing evidence is skipped.
import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import {
    assertCompactPath,
    assertGroupRotations,
    assertTweenComparison,
    assertTweenDiagnostics,
    assertTweenReadback,
    buildTweenRecord,
    measureInk,
    TWEEN_FIXTURES,
    TWEEN_FRAME_COUNT,
} from "./lib/lottie-tween-render.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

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

/** Picks the requested run directory, or the newest recorded lottie-render run.
 * @param argument Optional run directory from the command line.
 * @returns Absolute run directory path.
 */
async function resolveRunDir(argument) {
    if (argument) {
        return argument;
    }
    const runsDir = join(REPOSITORY, "verification-runs");
    const names = (await readdir(runsDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && entry.name.startsWith("lottie-render-"))
        .map((entry) => entry.name)
        .sort();
    const newest = names.at(-1);
    assert.ok(newest, `no lottie-render run under ${runsDir}`);
    return join(runsDir, newest);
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
const runDir = await resolveRunDir(process.argv[2]);
const recordedExports = await readRecordedExports(runDir);
for (const [name, fixture] of Object.entries(TWEEN_FIXTURES)) {
    const tweenDir = join(runDir, "tween", name);
    const readbackPath = join(tweenDir, "tween-readback.tsv");
    const animationPath = join(tweenDir, "animation.json");
    if (!(await exists(tweenDir))) {
        skipped.push(`${name}: no tween/${name} evidence`);
        continue;
    }
    if (await exists(readbackPath)) {
        assertTweenReadback(await readFile(readbackPath, "utf8"), fixture);
    } else {
        skipped.push(`${name}: readback (tween-readback.tsv)`);
    }
    if (await exists(animationPath)) {
        const animation = JSON.parse(await readFile(animationPath, "utf8"));
        assertGroupRotations(animation, fixture.groupRotations);
        const compactRegion = fixture.regions.find(({ compactPath }) => compactPath);
        if (compactRegion) {
            assertCompactPath(animation, compactRegion);
        }
    } else {
        skipped.push(`${name}: group rotations and compact path (animation.json)`);
    }
    const recordedExport = recordedExports.find((call) =>
        String(call.args?.outputDir).replaceAll("\\", "/").endsWith(`tween/${name}/lottie`),
    );
    if (recordedExport?.result?.structuredContent) {
        assertTweenDiagnostics(recordedExport.result.structuredContent, fixture.regions);
    } else {
        skipped.push(`${name}: export diagnostics (mcp-calls.jsonl)`);
    }
    const records =
        (await compareRecordedFrames(tweenDir, fixture)) ?? (await readRecordedComparison(tweenDir, fixture));
    if (records) {
        assertTweenComparison(records, fixture.regions, fixture.clippedRotation);
    } else {
        skipped.push(`${name}: frame comparison (animate-png/lottie-png or tween-comparison.json)`);
    }
}
for (const note of skipped) {
    console.log(`skipped: ${note}`);
}
console.log(`Lottie render replay passed against recorded evidence: ${runDir}`);
