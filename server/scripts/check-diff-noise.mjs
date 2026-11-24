// Reports files whose diff is mostly whitespace-only lines (a review-noise hint for lane diffs).
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const THRESHOLD = 10;

/**
 * Reads `git diff --numstat` output into per-file line counts.
 * @param text Raw numstat output.
 * @returns File path to added/deleted line counts; binary entries are omitted.
 */
export function parseNumstat(text) {
    const counts = new Map();
    for (const line of text.split("\n")) {
        if (!line.trim()) {
            continue;
        }
        const [added, deleted, file] = line.split("\t");
        // A binary file reports "-" for both counts, so it has no line noise to measure.
        if (added === "-" || deleted === "-" || !file) {
            continue;
        }
        counts.set(file, { added: Number(added), deleted: Number(deleted) });
    }
    return counts;
}

/**
 * Lists files whose whitespace-insensitive diff drops more added/deleted lines than the threshold.
 * @param plain Raw `git diff --numstat` output.
 * @param ignoreWhitespace Raw `git diff -w --numstat` output.
 * @param threshold Allowed whitespace-only added plus deleted lines per file.
 * @returns File paths exceeding the threshold.
 */
export function whitespaceOnlyFiles(plain, ignoreWhitespace, threshold = THRESHOLD) {
    const withWhitespace = parseNumstat(plain);
    const withoutWhitespace = parseNumstat(ignoreWhitespace);
    const noisy = [];
    for (const [file, counts] of withWhitespace) {
        const ignored = withoutWhitespace.get(file) ?? { added: 0, deleted: 0 };
        const noise = Math.abs(counts.added - ignored.added) + Math.abs(counts.deleted - ignored.deleted);
        if (noise > threshold) {
            noisy.push(file);
        }
    }
    return noisy;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    /** Runs one git command and returns its stdout.
     * @param args Git arguments.
     * @returns Command output.
     */
    const git = (args) => execFileSync("git", args, { encoding: "utf8" });
    const noisy = whitespaceOnlyFiles(git(["diff", "HEAD", "--numstat"]), git(["diff", "HEAD", "-w", "--numstat"]));
    if (noisy.length) {
        console.error(`Diff noise: whitespace-only lines exceed ${THRESHOLD} per file in:`);
        for (const file of noisy) {
            console.error(`  ${file}`);
        }
        // Lines moved into untracked files skew the -w comparison; the check passes once they are tracked.
        const untracked = git(["ls-files", "-o", "--exclude-standard"]).trim();
        if (untracked) {
            console.error(
                "Untracked files exist: this may be a false positive; re-run after `git add -N <new files>` or committing.",
            );
        }
        process.exitCode = 1;
    } else {
        console.log(`Diff noise ok: no file exceeds ${THRESHOLD} whitespace-only added/deleted lines`);
    }
}
