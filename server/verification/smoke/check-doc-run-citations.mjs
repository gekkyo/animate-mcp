// Fails when the docs cite a recorded lottie-render run whose local summary.json is not a pass.
// Run from `npm run lint`; a run directory that is not present locally (verification-runs is
// gitignored) is skipped with a printed note instead of failing.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runPassed } from "./lib/run-selection.mjs";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const CITATION = /verification-runs\/(lottie-render-[A-Za-z0-9._-]+)/g;
// The quirks doc is the failure log: it cites runs that failed on purpose, so it is exempt.
const FAILURE_LOG = "animate-quirks.md";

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

/** Lists markdown files under a directory, recursively.
 * @param directory Root directory.
 * @returns File paths in directory order.
 */
async function markdownFiles(directory) {
    const files = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...(await markdownFiles(path)));
        } else if (entry.name.endsWith(".md")) {
            files.push(path);
        }
    }
    return files;
}

/** Collects the lottie-render run directories one document cites.
 * @param text Markdown body.
 * @returns Cited run directory names, unique and in first-citation order.
 */
export function citedRuns(text) {
    return [...new Set([...text.matchAll(CITATION)].map((match) => match[1]))];
}

/** Checks every cited run directory that exists locally.
 * @param docsDir Directory holding the documents.
 * @param runsDir Directory holding the recorded runs.
 * @returns Failing citations (file and run), citations whose evidence is not local, and the
 *     exempted failure log when the documents include one.
 */
export async function checkDocRunCitations(docsDir, runsDir) {
    const failures = [];
    const missing = new Set();
    const exempt = [];
    for (const file of await markdownFiles(docsDir)) {
        if (file.endsWith(`/${FAILURE_LOG}`)) {
            if (citedRuns(await readFile(file, "utf8")).length > 0) {
                exempt.push(file);
            }
            continue;
        }
        for (const run of citedRuns(await readFile(file, "utf8"))) {
            const runDir = join(runsDir, run);
            if (!(await exists(runDir))) {
                missing.add(run);
            } else if (!(await runPassed(runDir))) {
                failures.push(`${file}: ${run}`);
            }
        }
    }
    return { failures, missing, exempt };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { failures, missing, exempt } = await checkDocRunCitations(
        join(REPOSITORY, "docs"),
        join(REPOSITORY, "verification-runs"),
    );
    for (const file of exempt) {
        console.log(`exempt: ${file} (failure log)`);
    }
    for (const run of missing) {
        console.log(`skipped: ${run} (not recorded locally)`);
    }
    if (failures.length > 0) {
        console.error(`Docs cite runs whose local summary.json is not a pass:\n${failures.join("\n")}`);
        process.exit(1);
    }
    console.log(`Doc run citations ok: ${failures.length} failing, ${missing.size} not recorded locally`);
}
