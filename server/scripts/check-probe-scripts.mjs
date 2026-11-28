// no-undef static check for ad-hoc real-Animate probe scripts (verification-runs/**/probe.mjs).
// The probes live outside the repository lint include, so a typo such as an undefined `p99` only
// fails at the end of a live run. With no path, the newest probe.mjs is checked (the one written for
// the next run); pass a run directory to check every probe below it.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ESLint } from "eslint";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
// Same Node globals as eslint.config.js for server/**/*.mjs.
const GLOBALS = {
    Buffer: "readonly",
    clearTimeout: "readonly",
    console: "readonly",
    process: "readonly",
    setInterval: "readonly",
    setTimeout: "readonly",
    URL: "readonly",
};

/**
 * Collects probe.mjs files below the given files or directories.
 * @param targets Files or directories; empty selects the newest probe under verification-runs.
 * @param root Repository root used for the default directory and relative output.
 * @returns Absolute probe paths.
 */
export async function findProbeScripts(targets = [], root = REPOSITORY) {
    const files = [];
    /**
     * Adds probe.mjs files below a path.
     * @param path File or directory to inspect.
     * @returns Nothing.
     */
    const walk = async (path) => {
        let info;
        try {
            info = await stat(path);
        } catch {
            return;
        }
        if (info.isFile()) {
            if (path.endsWith("/probe.mjs")) {
                files.push(path);
            }
            return;
        }
        if (!info.isDirectory()) {
            return;
        }
        for (const entry of await readdir(path, { withFileTypes: true })) {
            if (entry.name === "node_modules") {
                continue;
            }
            await walk(join(path, entry.name));
        }
    };
    if (targets.length) {
        for (const target of targets) {
            await walk(resolve(target));
        }
        return files;
    }
    await walk(join(root, "verification-runs"));
    const withTimes = await Promise.all(files.map(async (path) => ({ path, time: (await stat(path)).mtimeMs })));
    withTimes.sort((left, right) => right.time - left.time);
    return withTimes.length ? [withTimes[0].path] : [];
}

/**
 * Runs ESLint's no-undef rule over probe scripts.
 * @param files Absolute probe paths.
 * @param cwd Working directory for ESLint; files must sit under it.
 * @returns File count and no-undef errors.
 */
export async function lintProbeScripts(files, cwd = REPOSITORY) {
    if (!files.length) {
        return { files: 0, errors: [] };
    }
    const eslint = new ESLint({
        cwd,
        overrideConfigFile: true,
        overrideConfig: [
            {
                files: ["**/*.mjs"],
                languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: GLOBALS },
                rules: { "no-undef": "error" },
            },
        ],
        errorOnUnmatchedPattern: false,
    });
    const results = await eslint.lintFiles(files);
    const errors = [];
    for (const result of results) {
        for (const message of result.messages) {
            if (message.severity === 2) {
                errors.push({
                    file: relative(REPOSITORY, result.filePath),
                    line: message.line,
                    ruleId: message.ruleId,
                    message: message.message,
                });
            }
        }
    }
    return { files: files.length, errors };
}

// A template literal is JSFL when it touches the Animate DOM or declares script variables; the markers do not
// need `fl.`, because smoke fixtures split one script across several literals (a body without `fl.` is
// wrapped by a literal that has it). Host-side text such as error messages has none of them.
const JSFL_MARKER = /\b(?:fl|doc|timeline|FLfile)\.[A-Za-z]|\bvar\s+\w+\s*=/;

/**
 * Reads one template literal that starts at a backtick, with `${...}` expressions removed.
 * An expression can hold strings and nested template literals, so a plain backtick regex would cut it short.
 * @param source Script text.
 * @param start Index of the opening backtick.
 * @returns Literal text without expressions, and the index after the closing backtick.
 */
function readTemplate(source, start) {
    let text = "";
    let index = start + 1;
    while (index < source.length && source[index] !== "`") {
        if (source[index] === "\\") {
            text += source.slice(index, index + 2);
            index += 2;
        } else if (source[index] === "$" && source[index + 1] === "{") {
            let depth = 1;
            index += 2;
            while (index < source.length && depth > 0) {
                const char = source[index];
                if (char === "`") {
                    index = readTemplate(source, index).end;
                    continue;
                }
                if (char === '"' || char === "'") {
                    index++;
                    while (index < source.length && source[index] !== char) {
                        index += source[index] === "\\" ? 2 : 1;
                    }
                } else if (char === "{") {
                    depth++;
                } else if (char === "}") {
                    depth--;
                }
                index++;
            }
        } else {
            text += source[index];
            index++;
        }
    }
    return { text, end: index + 1 };
}

/**
 * Finds JSFL template literals that use `JSON.`; the JSFL runtime has no JSON.
 * @param source Probe or smoke fixture script text.
 * @returns One-based line numbers of offending literals.
 */
export function findJsflJson(source) {
    const lines = [];
    let index = 0;
    while (index < source.length) {
        if (source[index] === "`") {
            // `${JSON.stringify(...)}` runs on the host and only injects text into the script.
            const { text, end } = readTemplate(source, index);
            if (JSFL_MARKER.test(text) && /\bJSON\./.test(text)) {
                lines.push(source.slice(0, index).split("\n").length);
            }
            index = end;
        } else {
            index++;
        }
    }
    return lines;
}

/**
 * Lists the smoke fixture modules, whose JSFL literals run in Animate like a probe's.
 * @param root Repository root.
 * @returns Absolute .mjs paths below server/verification/smoke.
 */
export async function findSmokeScripts(root = REPOSITORY) {
    const files = [];
    /**
     * Adds .mjs files below a directory.
     * @param directory Directory to walk.
     * @returns Nothing.
     */
    const walk = async (directory) => {
        for (const entry of await readdir(directory, { withFileTypes: true })) {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) {
                await walk(path);
            } else if (entry.name.endsWith(".mjs")) {
                files.push(path);
            }
        }
    };
    await walk(join(root, "server", "verification", "smoke"));
    return files;
}

// Helpers now exported by server/verification/probe-session.mjs and pixel-compare.mjs.
const SHARED_HELPERS = ["call", "runJsfl", "ensureNoDocuments", "closeTrackedDocument", "regionMetrics"];

/**
 * Finds probe-local redefinitions of helpers that live in the shared probe modules.
 * @param source Probe script text.
 * @returns One-based line numbers and helper names.
 */
export function findDuplicatedHelpers(source) {
    const found = [];
    const names = SHARED_HELPERS.join("|");
    const pattern = new RegExp(
        `^(?:(?:async\\s+)?function\\s+(${names})\\b|(?:const|let)\\s+(${names})\\s*=\\s*(?:async\\s*)?(?:function\\b|\\())`,
        "gm",
    );
    for (const match of source.matchAll(pattern)) {
        found.push({ line: source.slice(0, match.index).split("\n").length, name: match[1] ?? match[2] });
    }
    return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const targets = process.argv.slice(2);
    const files = await findProbeScripts(targets.length ? targets : [], REPOSITORY);
    const smokeFiles = await findSmokeScripts();
    if (!files.length && !smokeFiles.length) {
        console.log("Probe scripts: no probe.mjs found.");
    } else {
        const result = await lintProbeScripts(files);
        for (const file of [...files, ...smokeFiles]) {
            for (const line of findJsflJson(await readFile(file, "utf8"))) {
                result.errors.push({
                    file: relative(REPOSITORY, file),
                    line,
                    ruleId: "jsfl-json",
                    message: "JSFL has no JSON; join values with a delimiter such as ~",
                });
            }
        }
        // Older probes predate the shared modules and stay as recorded evidence: only the newest or an
        // explicitly named single probe is held to the shared helpers.
        if (files.length === 1) {
            for (const { line, name } of findDuplicatedHelpers(await readFile(files[0], "utf8"))) {
                result.errors.push({
                    file: relative(REPOSITORY, files[0]),
                    line,
                    ruleId: "probe-duplicate-helper",
                    message: `${name} is provided by server/verification/probe-session.mjs or pixel-compare.mjs; import it`,
                });
            }
        }
        for (const error of result.errors) {
            console.log(`${error.file}:${error.line} ${error.ruleId}: ${error.message}`);
        }
        console.log(
            result.errors.length
                ? `Probe scripts: ${result.errors.length} no-undef error(s) in ${result.files} file(s).`
                : `Probe scripts ok: ${result.files} file(s) have no undefined identifiers.`,
        );
        if (result.errors.length) {
            process.exitCode = 1;
        }
    }
}
