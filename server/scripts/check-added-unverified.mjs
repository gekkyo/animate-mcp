// Lists every `unverified:` line added by the working tree, for the final-round judgement.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const LIMIT = 200;

/**
 * Finds the lines containing `unverified:` that a unified diff adds.
 * @param diffText `git diff HEAD` output.
 * @returns `file:line: text` entries with the text cut to 200 characters.
 */
export function addedUnverifiedLines(diffText) {
    const hits = [];
    let file = null;
    let lineNumber = 0;
    for (const line of diffText.split("\n")) {
        if (line.startsWith("+++ ")) {
            // A deleted file reads `/dev/null`; no added line can belong to it.
            file = line.startsWith("+++ b/") ? line.slice(6) : null;
        } else if (line.startsWith("@@")) {
            const match = /\+(\d+)/.exec(line);
            lineNumber = match ? Number(match[1]) : 0;
        } else if (line.startsWith("+")) {
            if (file && line.includes("unverified:")) {
                hits.push(`${file}:${lineNumber}: ${line.slice(1).trimStart().slice(0, LIMIT)}`);
            }
            lineNumber++;
        } else if (line.startsWith(" ")) {
            // Context lines advance the new-file counter; `\ No newline` and blank separators do not.
            lineNumber++;
        }
    }
    return hits;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const diff = execFileSync("git", ["diff", "HEAD", "--no-color"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const hits = addedUnverifiedLines(diff);
    for (const hit of hits) {
        console.log(hit);
    }
    console.log(hits.length ? `Added unverified: lines: ${hits.length}` : "No added unverified: lines.");
}
