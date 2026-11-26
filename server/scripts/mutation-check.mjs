// Reusable mutation driver for the Lottie branch audits. It applies each definition from
// mutation/mutations.json to a source tree, runs the focused tests, restores the file in a
// `finally`, and classifies survivors with mutation/equivalence.json. Run it on an isolated copy:
// the driver refuses a git worktree unless `--allow-worktree` is explicit.
//
// Usage:
//   node server/scripts/mutation-check.mjs --root <isolated-copy> [--logs <dir>] [--report <file>]
//        [--tests a.ts,b.ts] [--mutations <file>] [--equivalence <file>] [--allow-worktree]
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MUTATIONS = join(SCRIPT_DIRECTORY, "mutation/mutations.json");
const DEFAULT_EQUIVALENCE = join(SCRIPT_DIRECTORY, "mutation/equivalence.json");
const DEFAULT_TESTS = [
    "server/test/lottie/convert-gradients.test.ts",
    "server/test/lottie/extraction-contours.test.ts",
    "server/test/lottie/extraction-symbols.test.ts",
];

/**
 * Counts exact occurrences of a snippet.
 * @param text File text.
 * @param snippet Snippet to find.
 * @returns Number of non-overlapping occurrences.
 */
export function countOccurrences(text, snippet) {
    if (!snippet) {
        return 0;
    }
    let count = 0;
    let index = text.indexOf(snippet);
    while (index !== -1) {
        count += 1;
        index = text.indexOf(snippet, index + snippet.length);
    }
    return count;
}

/**
 * Classifies survivor ids with the equivalence data.
 * @param survivors Survivor mutation ids.
 * @param equivalence Mutation id to classification record.
 * @returns Equivalent and unclassified ids.
 */
export function classifySurvivors(survivors, equivalence) {
    const equivalent = [];
    const unclassified = [];
    for (const id of survivors) {
        if (equivalence[id]?.category === "equivalent" && equivalence[id]?.reason) {
            equivalent.push(id);
        } else {
            unclassified.push(id);
        }
    }
    return { equivalent, unclassified };
}

/**
 * Refuses a git worktree unless the caller explicitly opted in.
 * @param root Source tree root.
 * @param allowWorktree True when --allow-worktree was passed.
 * @returns True when the run must stop.
 */
export function refusesWorktree(root, allowWorktree) {
    return existsSync(join(root, ".git")) && !allowWorktree;
}

/**
 * Parses the CLI arguments.
 * @param argv Arguments after the script name.
 * @returns Parsed options.
 */
export function parseArguments(argv) {
    const options = {
        root: process.cwd(),
        logs: undefined,
        report: undefined,
        tests: DEFAULT_TESTS,
        mutations: DEFAULT_MUTATIONS,
        equivalence: DEFAULT_EQUIVALENCE,
        allowWorktree: false,
    };
    for (let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];
        const value = argv[index + 1];
        if (argument === "--root") {
            options.root = resolve(value);
            index += 1;
        } else if (argument === "--logs") {
            options.logs = resolve(value);
            index += 1;
        } else if (argument === "--report") {
            options.report = resolve(value);
            index += 1;
        } else if (argument === "--tests") {
            options.tests = value.split(",").filter(Boolean);
            index += 1;
        } else if (argument === "--mutations") {
            options.mutations = resolve(value);
            index += 1;
        } else if (argument === "--equivalence") {
            options.equivalence = resolve(value);
            index += 1;
        } else if (argument === "--allow-worktree") {
            options.allowWorktree = true;
        } else {
            throw new Error(`Unknown argument ${argument}`);
        }
    }
    options.logs ??= join(options.root, "mutation-logs");
    options.report ??= join(options.root, "mutation-report.json");
    return options;
}

/**
 * Runs the focused tests in one tree.
 * @param root Source tree root.
 * @param tests Test paths.
 * @param tsx tsx executable.
 * @returns Exit code, output and failing test names.
 */
function runTests(root, tests, tsx) {
    const completed = spawnSync(tsx, ["--test", ...tests], {
        cwd: root,
        encoding: "utf8",
        timeout: 180_000,
    });
    const output = `${completed.stdout ?? ""}${completed.stderr ?? ""}`;
    const failures = output
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("✖"));
    return { exit: completed.status ?? 1, output, failures: failures.slice(0, 5) };
}

/**
 * Runs every mutation and writes the report.
 * @param options Parsed options.
 * @returns Report object.
 */
async function runMutations(options) {
    const mutations = JSON.parse(await readFile(options.mutations, "utf8"));
    const equivalence = JSON.parse(await readFile(options.equivalence, "utf8"));
    const tsx = join(options.root, "node_modules/.bin/tsx");
    if (!existsSync(tsx)) {
        throw new Error(`tsx not found at ${tsx}; symlink node_modules into the copy`);
    }
    const baseline = runTests(options.root, options.tests, tsx);
    if (baseline.exit !== 0) {
        throw new Error(`Baseline tests failed with exit ${baseline.exit}`);
    }
    await mkdir(options.logs, { recursive: true });
    const results = [];
    for (const mutation of mutations) {
        const path = join(options.root, mutation.file);
        const pristine = await readFile(path, "utf8");
        const occurrences = countOccurrences(pristine, mutation.old);
        if (occurrences !== 1) {
            results.push({ ...mutation, error: `old snippet count ${occurrences}`, detected: null });
            continue;
        }
        let result;
        try {
            await writeFile(path, pristine.replace(mutation.old, mutation.new));
            result = runTests(options.root, options.tests, tsx);
        } finally {
            await writeFile(path, pristine);
        }
        const log = join(options.logs, `${mutation.id}.log`);
        await writeFile(log, result.output);
        results.push({
            id: mutation.id,
            file: mutation.file,
            exit: result.exit,
            detected: result.exit !== 0,
            failures: result.failures,
            log,
        });
    }
    const survivors = results.filter((result) => result.detected === false).map((result) => result.id);
    const classification = classifySurvivors(survivors, equivalence);
    const report = {
        root: options.root,
        tests: options.tests,
        baselineExit: baseline.exit,
        mutations: results,
        total: results.length,
        detected: results.filter((result) => result.detected === true).length,
        survivors,
        classification,
        errors: results.filter((result) => result.error || result.detected === null),
    };
    await writeFile(options.report, `${JSON.stringify(report, null, 2)}\n`);
    return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const options = parseArguments(process.argv.slice(2));
        if (refusesWorktree(options.root, options.allowWorktree)) {
            throw new Error(
                `${options.root} is a git worktree; run on an isolated copy or pass --allow-worktree explicitly.`,
            );
        }
        const report = await runMutations(options);
        console.log(
            JSON.stringify(
                {
                    root: report.root,
                    total: report.total,
                    detected: report.detected,
                    survivors: report.survivors.length,
                    equivalent: report.classification.equivalent.length,
                    unclassified: report.classification.unclassified,
                    errors: report.errors.map((error) => error.id),
                },
                null,
                2,
            ),
        );
        if (report.errors.length || report.classification.unclassified.length) {
            process.exitCode = 1;
        }
    } catch (error) {
        console.error(String(error?.stack ?? error));
        process.exitCode = 1;
    }
}
