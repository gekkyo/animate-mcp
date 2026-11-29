// Runs the `smoke:live` gate chain and always prints its exit code and evidence directory.
import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const STEPS = [
    "npm run lint",
    "npx tsx --test server/test/lottie/*.test.ts",
    "node --test server/verification/test/lottie-render.test.mjs",
    "npm run smoke:replay",
    "npm run build",
    "node server/verification/smoke/scenarios/smoke-lottie-render.mjs",
];

/** Lists recorded Lottie evidence directory names.
 * @returns Run directory names.
 */
async function listRuns() {
    try {
        const entries = await readdir(join(REPOSITORY, "verification-runs"), { withFileTypes: true });
        return entries
            .filter((entry) => entry.isDirectory() && entry.name.startsWith("lottie-render-"))
            .map((entry) => entry.name);
    } catch {
        return [];
    }
}

/** Runs one gate step from the repository root.
 * @param step Shell command.
 * @returns Exit code.
 */
function runStep(step) {
    console.log(`smoke:live: ${step}`);
    return spawnSync(step, { cwd: REPOSITORY, shell: true, stdio: "inherit" }).status ?? 1;
}

const before = new Set(await listRuns());
let code = 0;
for (const step of STEPS) {
    code = runStep(step);
    if (code !== 0) {
        break;
    }
}
const evidence = (await listRuns())
    .filter((name) => !before.has(name))
    .sort()
    .at(-1);
console.log(
    `SMOKE_LIVE_EXIT: ${code}${evidence ? ` evidence: ${join(REPOSITORY, "verification-runs", evidence)}` : ""}`,
);
process.exitCode = code;
