import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveRunDir, runPassed } from "../../verification/smoke/lib/run-selection.mjs";

/** Creates a recorded run directory with the given summary status.
 * @param runsDir Parent directory holding the runs.
 * @param name Run directory name.
 * @param summary summary.json body; an object is stringified, a string is written as-is.
 * @returns Absolute run directory path.
 */
async function recordedRun(runsDir: string, name: string, summary: unknown) {
    const runDir = join(runsDir, name);
    await mkdir(runDir, { recursive: true });
    await writeFile(join(runDir, "summary.json"), typeof summary === "string" ? summary : JSON.stringify(summary));
    return runDir;
}

test("run selection picks the newest passing run past a failed one", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-runs-"));
    try {
        const passing = await recordedRun(root, "lottie-render-2026-01-01T00-00-00-000Z-1", { status: "pass" });
        // A later failure must not become the replay target.
        await recordedRun(root, "lottie-render-2026-01-02T00-00-00-000Z-2", { status: "fail" });
        // An unreadable summary is not evidence of a pass either.
        await recordedRun(root, "lottie-render-2026-01-03T00-00-00-000Z-3", "not json");
        // Unrelated directories are ignored.
        await mkdir(join(root, "smoke-2026-01-04T00-00-00-000Z-4"), { recursive: true });
        assert.equal(await resolveRunDir(undefined, root), passing);
        assert.equal(await runPassed(passing), true);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("run selection fails when no recorded run passed", async () => {
    const root = await mkdtemp(join(tmpdir(), "lottie-runs-"));
    try {
        await recordedRun(root, "lottie-render-2026-01-01T00-00-00-000Z-1", { status: "fail" });
        await assert.rejects(resolveRunDir(undefined, root), /no passing lottie-render run/);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("run selection returns an explicit run directory unchanged", async () => {
    assert.equal(await resolveRunDir("/tmp/exact-run", "/nonexistent"), "/tmp/exact-run");
});
