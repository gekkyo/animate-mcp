// Fails when one JSFL function name is defined in more than one file under server/jsfl/lottie.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const LOTTIE_JSFL = join(REPOSITORY, "server/jsfl/lottie");
// A named function declaration, including the entry's indented ones inside its IIFE.
const DEFINITION = /^[ \t]*function\s+([A-Za-z_$][\w$]*)\s*\(/gm;

/**
 * Lists function names that more than one file defines.
 * @param files File name to source text.
 * @returns Duplicate names with the files that define them, in first-definition order.
 */
export function duplicateFunctions(files) {
    const owners = new Map();
    for (const [file, source] of Object.entries(files)) {
        const defined = new Set();
        for (const match of source.matchAll(DEFINITION)) {
            defined.add(match[1]);
        }
        for (const name of defined) {
            const list = owners.get(name) ?? [];
            list.push(file);
            owners.set(name, list);
        }
    }
    return [...owners]
        .filter(([, filesWithName]) => filesWithName.length > 1)
        .map(([name, filesWithName]) => ({ name, files: filesWithName }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const names = (await readdir(LOTTIE_JSFL)).filter((name) => name.endsWith(".jsfl")).sort();
    const files = {};
    for (const name of names) {
        files[name] = await readFile(join(LOTTIE_JSFL, name), "utf8");
    }
    const duplicates = duplicateFunctions(files);
    if (duplicates.length) {
        console.error("JSFL function names must be defined in one file only:");
        for (const { name, files: defining } of duplicates) {
            console.error(`  ${name}: ${defining.join(", ")}`);
        }
        process.exitCode = 1;
    } else {
        console.log(`JSFL functions unique across ${names.length} lottie files`);
    }
}
