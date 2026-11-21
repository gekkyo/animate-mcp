import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDocRunCitations, citedRuns } from "../smoke/check-doc-run-citations.mjs";

/** Writes one recorded run directory with the given summary status.
 * @param runsDir Parent directory holding the runs.
 * @param name Run directory name.
 * @param status Recorded smoke status.
 * @returns Absolute run directory path.
 */
async function recordedRun(runsDir, name, status) {
    const runDir = join(runsDir, name);
    await mkdir(runDir, { recursive: true });
    await writeFile(join(runDir, "summary.json"), JSON.stringify({ status }));
}

/** Writes one markdown document citing the given paths.
 * @param docsDir Parent docs directory.
 * @param name Document file name.
 * @param citations Paths to mention.
 * @returns Absolute document path.
 */
async function document(docsDir, name, citations) {
    const file = join(docsDir, name);
    await writeFile(file, `See ${citations.join(", ")} for evidence.\n`);
    return file;
}

test("citation extraction keeps unique lottie-render runs only", () => {
    assert.deepEqual(
        citedRuns(
            "verification-runs/lottie-render-2026-01-01T00-00-00-000Z-1 and " +
                "verification-runs/lottie-render-2026-01-01T00-00-00-000Z-1 again, " +
                "verification-runs/smoke-2026-01-01T00-00-00-000Z-2",
        ),
        ["lottie-render-2026-01-01T00-00-00-000Z-1"],
    );
});

test("citations fail only for local non-passing evidence and skip absent runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "doc-citations-"));
    try {
        const docsDir = join(root, "docs");
        const runsDir = join(root, "verification-runs");
        await mkdir(docsDir, { recursive: true });
        await recordedRun(runsDir, "lottie-render-2026-01-01T00-00-00-000Z-1", "pass");
        await recordedRun(runsDir, "lottie-render-2026-01-01T00-00-00-000Z-2", "fail");
        const good = await document(docsDir, "good.md", ["verification-runs/lottie-render-2026-01-01T00-00-00-000Z-1"]);
        const bad = await document(docsDir, "bad.md", ["verification-runs/lottie-render-2026-01-01T00-00-00-000Z-2"]);
        await document(docsDir, "absent.md", ["verification-runs/lottie-render-2026-01-01T00-00-00-000Z-9"]);
        const { failures, missing, exempt } = await checkDocRunCitations(docsDir, runsDir);
        assert.deepEqual(failures, [`${bad}: lottie-render-2026-01-01T00-00-00-000Z-2`]);
        assert.deepEqual([...missing], ["lottie-render-2026-01-01T00-00-00-000Z-9"]);
        assert.deepEqual(exempt, []);
        assert.ok(!failures[0].includes(good), "the passing citation is not a failure");
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test("the quirks failure log may cite failing runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "doc-citations-"));
    try {
        const docsDir = join(root, "docs");
        const runsDir = join(root, "verification-runs");
        await mkdir(docsDir, { recursive: true });
        await recordedRun(runsDir, "lottie-render-2026-01-01T00-00-00-000Z-1", "fail");
        const log = await document(docsDir, "animate-quirks.md", [
            "verification-runs/lottie-render-2026-01-01T00-00-00-000Z-1",
        ]);
        const { failures, exempt } = await checkDocRunCitations(docsDir, runsDir);
        assert.deepEqual(failures, []);
        assert.deepEqual(exempt, [log]);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});
