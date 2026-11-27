// Lists files whose `unverified:` label count grew in the working tree, for the final-round judgement.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const LIMIT = 200;

/**
 * Counts `unverified:` occurrences in one diff line.
 * @param text Diff line without its leading marker.
 * @returns Occurrence count.
 */
function countLabels(text) {
    return text.split("unverified:").length - 1;
}

/**
 * Finds the per-file growth of the `unverified:` label in a unified diff.
 * Counting the label on added and removed lines ignores a modified line whose pre-existing label
 * survives, which a per-added-line check reports as new.
 * @param diffText `git diff HEAD` output.
 * @returns Grown files in diff order, with their added label lines and net growth.
 */
export function unverifiedGrowth(diffText) {
    const files = new Map();
    let file = null;
    let lineNumber = 0;
    for (const line of diffText.split("\n")) {
        if (line.startsWith("+++ ")) {
            // A deleted file reads `/dev/null`; no added line can belong to it.
            file = line.startsWith("+++ b/") ? line.slice(6) : null;
            if (file && !files.has(file)) {
                files.set(file, { file, added: 0, removed: 0, lines: [] });
            }
        } else if (line.startsWith("@@")) {
            const match = /\+(\d+)/.exec(line);
            lineNumber = match ? Number(match[1]) : 0;
        } else if (line.startsWith("+")) {
            const current = file ? files.get(file) : undefined;
            if (current) {
                const count = countLabels(line);
                current.added += count;
                if (count) {
                    current.lines.push({ line: lineNumber, text: line.slice(1).trimStart().slice(0, LIMIT) });
                }
            }
            lineNumber++;
        } else if (line.startsWith("-")) {
            const current = file ? files.get(file) : undefined;
            if (current) {
                current.removed += countLabels(line);
            }
        } else if (line.startsWith(" ")) {
            // Context lines advance the new-file counter; `\ No newline` and blank separators do not.
            lineNumber++;
        }
    }
    return [...files.values()].filter(({ added, removed }) => added > removed);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const diff = execFileSync("git", ["diff", "HEAD", "--no-color"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const grown = unverifiedGrowth(diff);
    for (const { file, lines } of grown) {
        for (const { line, text } of lines) {
            console.log(`${file}:${line}: ${text}`);
        }
    }
    console.log(
        grown.length ? `Files with a growing unverified: count: ${grown.length}` : "No file adds unverified: labels.",
    );
}
