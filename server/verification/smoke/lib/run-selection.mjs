// Picks which recorded lottie-render run the offline replay asserts against.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** Reads whether a recorded run passed its live smoke.
 * @param runDir Recorded run directory.
 * @returns True when summary.json says the run passed.
 */
export async function runPassed(runDir) {
    try {
        return JSON.parse(await readFile(join(runDir, "summary.json"), "utf8")).status === "pass";
    } catch {
        // An unreadable or foreign summary.json is not evidence of a pass.
        return false;
    }
}

/** Picks the requested run directory, or the newest passing lottie-render run.
 * A failed run is skipped so a live failure cannot make the replay gate fail on stale, half-recorded evidence.
 * @param argument Optional run directory from the command line.
 * @param runsDir Directory holding the recorded runs.
 * @returns Absolute run directory path.
 */
export async function resolveRunDir(argument, runsDir) {
    if (argument) {
        return argument;
    }
    const names = (await readdir(runsDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && entry.name.startsWith("lottie-render-"))
        .map((entry) => entry.name)
        .sort()
        .reverse();
    for (const name of names) {
        if (await runPassed(join(runsDir, name))) {
            return join(runsDir, name);
        }
    }
    assert.fail(`no passing lottie-render run under ${runsDir}`);
}
