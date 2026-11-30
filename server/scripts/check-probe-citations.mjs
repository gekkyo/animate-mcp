// Warns when docs/lottie-diagnostics.md backs a verified Animate claim with OS-temp probe evidence
// but cites no replayable verification-runs/ run on the same line (docs/CODING_STANDARDS.md §21).
// Also fails on an abbreviated run citation that starts with `...` or `…` (§24: cite the full
// directory name or not at all). Warnings for probe-only claims stay warnings; a truncated run
// citation is an error so it cannot be introduced again.
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const DOCUMENT = "docs/lottie-diagnostics.md";
// Full OS-temp paths and the short `probe-<name>/` evidence-dir form the docs use.
const PROBE_CITATION = /\/private\/var\/folders\/|\/var\/folders\/|probe-[A-Za-z0-9._-]+\//;
const CLAIM = /\b(verified|matched|matches|match)\b/i;
const ANIMATE = /animate/i;
const RUN_CITATION = /verification-runs\//;
// A backtick span that starts with an ellipsis and looks like a run/probe reference rather than a
// filesystem path prefix such as `.../Publish/...`.
const ABBREVIATED_CITATION = /`\s*(?:\.{3}|…)([^`]*)`/g;
const RUN_LIKE = /(?:^|\/)(?:lottie-render|reflect-clip|gradient|probe)-|T\d{2}-\d{2}-\d{2}-\d{3}Z|\d{8}T\d{6}Z/;

/**
 * Finds doc lines that claim a verified Animate result from probe evidence without a recorded run.
 * @param markdown Document body.
 * @returns One-based line numbers with the claim word that needs a replayable run.
 */
export function probeCitationWarnings(markdown) {
    const warnings = [];
    markdown.split("\n").forEach((line, index) => {
        if (!PROBE_CITATION.test(line) || !CLAIM.test(line) || !ANIMATE.test(line) || RUN_CITATION.test(line)) {
            return;
        }
        const claim = CLAIM.exec(line)?.[0] ?? "verified";
        warnings.push(`${index + 1}: "${claim}" Animate claim cites probe evidence without a verification-runs/ run`);
    });
    return warnings;
}

/**
 * Finds backtick citations that abbreviate a run name with a leading ellipsis.
 * @param markdown Document body.
 * @returns One-based line numbers with the abbreviated citation.
 */
export function abbreviatedCitationWarnings(markdown) {
    const warnings = [];
    markdown.split("\n").forEach((line, index) => {
        for (const match of line.matchAll(ABBREVIATED_CITATION)) {
            const body = match[1];
            if (RUN_LIKE.test(body)) {
                warnings.push(`${index + 1}: abbreviated run citation "${match[0]}"; cite the full directory name`);
            }
        }
    });
    return warnings;
}

const CITED_RUN = /verification-runs\/(reflect-clip-[A-Za-z0-9._-]*)/g;
const RUN_TIMESTAMP = /\d{8}T\d{6}Z/;

/**
 * Finds `reflect-clip-*` run citations whose timestamp is malformed, or, when the local run
 * directory listing is given, that name no existing run (a hand-typed name that mis-copies a run).
 * @param markdown Document body.
 * @param existingRuns Names under verification-runs/ on this machine, or null when it is absent (CI).
 * @returns One-based line numbers with the bad citation.
 */
export function badRunCitationWarnings(markdown, existingRuns = null) {
    const warnings = [];
    markdown.split("\n").forEach((line, index) => {
        for (const match of line.matchAll(CITED_RUN)) {
            const name = match[1].replace(/[._-]+$/, "");
            if (!RUN_TIMESTAMP.test(name)) {
                warnings.push(`${index + 1}: run citation "${name}" has no YYYYMMDDTHHMMSSZ timestamp`);
            } else if (existingRuns && !existingRuns.has(name)) {
                warnings.push(`${index + 1}: run citation "${name}" matches no directory under verification-runs/`);
            }
        }
    });
    return warnings;
}

/**
 * Lists markdown files under docs/ plus CHANGELOG.md.
 * @param root Repository root.
 * @returns Absolute paths.
 */
async function documentationFiles(root) {
    const files = [join(root, "CHANGELOG.md")];
    /**
     * Adds every markdown file below a directory.
     * @param directory Directory to walk.
     * @returns Nothing.
     */
    const walk = async (directory) => {
        for (const entry of await readdir(directory, { withFileTypes: true })) {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) {
                await walk(path);
            } else if (entry.name.endsWith(".md")) {
                files.push(path);
            }
        }
    };
    await walk(join(root, "docs"));
    return files;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const document = `${REPOSITORY}/${DOCUMENT}`;
    const warnings = probeCitationWarnings(await readFile(document, "utf8"));
    for (const warning of warnings) {
        console.log(`${DOCUMENT}:${warning}`);
    }
    console.log(
        warnings.length ? `Probe citation warnings: ${warnings.length}` : "Probe citations ok: no probe-only claims.",
    );
    const abbreviated = [];
    // verification-runs/ is gitignored, so CI has no listing and skips the existence half.
    const existingRuns = await readdir(join(REPOSITORY, "verification-runs")).then(
        (names) => new Set(names),
        () => null,
    );
    for (const file of await documentationFiles(REPOSITORY)) {
        const text = await readFile(file, "utf8");
        for (const warning of [...abbreviatedCitationWarnings(text), ...badRunCitationWarnings(text, existingRuns)]) {
            abbreviated.push(`${relative(REPOSITORY, file)}:${warning}`);
        }
    }
    for (const warning of abbreviated) {
        console.log(warning);
    }
    if (abbreviated.length) {
        console.error(`Abbreviated run citations: ${abbreviated.length}`);
        process.exitCode = 1;
    } else {
        console.log("Run citations ok: no leading-ellipsis citations.");
    }
}
