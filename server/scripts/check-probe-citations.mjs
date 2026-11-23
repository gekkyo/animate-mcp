// Warns when docs/lottie-diagnostics.md backs a verified Animate claim with OS-temp probe evidence
// but cites no replayable verification-runs/ run on the same line (CODING_STANDARDS.md §21).
// Warnings only: the check documents a gap instead of failing lint; final-round.md asks for the run.
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const DOCUMENT = "docs/lottie-diagnostics.md";
// Full OS-temp paths and the short `probe-<name>/` evidence-dir form the docs use.
const PROBE_CITATION = /\/private\/var\/folders\/|\/var\/folders\/|probe-[A-Za-z0-9._-]+\//;
const CLAIM = /\b(verified|matched|matches|match)\b/i;
const ANIMATE = /animate/i;
const RUN_CITATION = /verification-runs\//;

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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const document = `${REPOSITORY}/${DOCUMENT}`;
    const warnings = probeCitationWarnings(await readFile(document, "utf8"));
    for (const warning of warnings) {
        console.log(`${DOCUMENT}:${warning}`);
    }
    console.log(
        warnings.length ? `Probe citation warnings: ${warnings.length}` : "Probe citations ok: no probe-only claims.",
    );
}
