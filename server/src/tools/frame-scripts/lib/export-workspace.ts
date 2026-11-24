import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { isInside } from "../../core/paths.js";

/** Manifest entry for Apply: frame position (0-based) and the script at Export. A library symbol uses item instead of scene. */
export type ManifestFile = { scene: number; layer: number; start: number; script: string; item?: string };
export type ManifestTimeline = {
    dir: string;
    scene: number;
    item?: string;
    structureFingerprint?: string;
    layers: { index: number; dir: string; name: string }[];
};
export type ExportManifest = {
    document: string;
    type: string;
    files: Record<string, ManifestFile>;
    timelines?: ManifestTimeline[];
    libraryFingerprint?: string;
};

type SuccessfulApply = {
    edits: (ManifestFile & { file: string; script: string })[];
    newScripts: (ManifestFile & {
        file: string;
        layerDir: string;
        layerName: string;
        asLayer: boolean;
    })[];
    fingerprints: { scene: number; item?: string; structureFingerprint: string }[];
};

const MANIFEST = ".export.json";

/** Reads and parses the manifest of an export directory.
 * @param dir Export directory
 * @returns Parsed export manifest
 */
const readManifest = async (dir: string) => JSON.parse(await readFile(join(dir, MANIFEST), "utf8")) as ExportManifest;

/** Converts an unknown caught value to displayable text.
 * @param error Caught value
 * @returns Error message or string representation
 */
function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** Resolves a manifest path only when its canonical location stays inside the export directory.
 * @param dir Export directory
 * @param file Relative manifest path
 * @returns Canonical absolute path within the export directory
 */
async function insideDir(dir: string, file: string): Promise<string> {
    const root = await realpath(resolve(dir));
    const absolutePath = resolve(root, file);
    // Require a separator after root so similarly prefixed sibling paths are rejected too.
    if (!isInside(root, absolutePath)) {
        throw new Error(`Path outside the export directory: ${file}`);
    }
    const canonicalPath = await canonicalTarget(absolutePath);
    // A symlink can keep a lexical path inside while pointing outside, so check the canonical target too.
    if (!isInside(root, canonicalPath)) {
        throw new Error(`Path outside the export directory: ${file}`);
    }
    if ((await lstat(absolutePath).catch(() => undefined))?.isSymbolicLink()) {
        throw new Error(`Refusing symbolic link in the export directory: ${file}`);
    }
    return canonicalPath;
}

/** Resolves a path through symlinks, continuing at its nearest existing ancestor when it does not exist yet.
 * @param path Absolute target path
 * @returns Canonical target path
 */
async function canonicalTarget(path: string): Promise<string> {
    const missingSegments: string[] = [];
    let existing = path;
    while (true) {
        try {
            return join(await realpath(existing), ...missingSegments.reverse());
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                throw error;
            }
            const parent = dirname(existing);
            if (parent === existing) {
                throw error;
            }
            missingSegments.push(basename(existing));
            existing = parent;
        }
    }
}

/**
 * Writes the manifest atomically in its existing on-disk format.
 * @param dir Export directory
 * @param manifest Manifest to write
 * @returns Nothing.
 */
export async function writeManifest(dir: string, manifest: ExportManifest): Promise<void> {
    const path = join(dir, MANIFEST);
    // A unique name keeps concurrent Export and Apply writes from sharing one temporary file.
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    try {
        await writeFile(temporaryPath, JSON.stringify(manifest));
        await rename(temporaryPath, path);
    } catch (error) {
        await rm(temporaryPath, { force: true });
        throw error;
    }
}

/** Reads the previous workspace and refuses unapplied changes unless forced. The next Export replaces its tracked scripts.
 * @param dir Export directory
 * @param force Whether to replace unapplied edits
 * @returns Nothing.
 */
export async function prepareExport(dir: string, force: boolean): Promise<void> {
    try {
        await readManifest(dir);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return;
        }
        throw error;
    }
    if (!force) {
        const { edits, newScripts } = await collectChanges(dir);
        const unapplied = [...edits, ...newScripts];
        if (unapplied.length > 0) {
            throw new Error(
                `Unapplied edits in ${dir}: ${unapplied.map((edit) => edit.file).join(", ")}. Run apply_scripts first, or pass force: true to overwrite.`,
            );
        }
    }
}

/** Collects existing edits and new scripts found in files belonging to manifested timelines.
 * @param dir Export directory
 * @returns Collected edits, additions, failures, warnings, and timeline fingerprints
 */
export async function collectChanges(dir: string) {
    const manifest = await readManifest(dir);
    const edits: (ManifestFile & { file: string; expected: string })[] = [];
    const failed: { file: string; error: string }[] = [];
    const warnings: string[] = [];
    const newScripts: (ManifestFile & { file: string; layerDir: string; asLayer: boolean })[] = [];
    let unchanged = 0;
    for (const [file, manifestFile] of Object.entries(manifest.files)) {
        try {
            const script = await readFile(await insideDir(dir, file), "utf8");
            if (script === manifestFile.script) {
                unchanged++;
            } else {
                edits.push({ ...manifestFile, file, script, expected: manifestFile.script });
            }
        } catch (error) {
            failed.push({ file, error: errorMessage(error) });
        }
    }
    for (const timeline of manifest.timelines ?? []) {
        let layerEntries: import("node:fs").Dirent[];
        try {
            layerEntries = await readdir(await insideDir(dir, timeline.dir), { withFileTypes: true });
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                continue;
            }
            failed.push({ file: timeline.dir, error: errorMessage(error) });
            continue;
        }
        const topAsLayer = timeline.layers
            .filter((layer) => layer.name.toLowerCase() === "as")
            .sort((left, right) => left.index - right.index)[0];
        for (const layerEntry of layerEntries) {
            if (!layerEntry.isDirectory()) {
                continue;
            }
            const mappedLayer = timeline.layers.find((layer) => layer.dir === layerEntry.name);
            const asLayer = mappedLayer?.name.toLowerCase() === "as" || layerEntry.name.toLowerCase() === "as";
            // An unregistered `as` directory uses the top mapped AS layer, or -1 so Apply can create one.
            const targetLayer = mappedLayer ?? (asLayer ? topAsLayer : undefined);
            let scriptEntries: import("node:fs").Dirent[];
            try {
                scriptEntries = await readdir(await insideDir(dir, `${timeline.dir}/${layerEntry.name}`), {
                    withFileTypes: true,
                });
            } catch (error) {
                failed.push({ file: `${timeline.dir}/${layerEntry.name}`, error: errorMessage(error) });
                continue;
            }
            for (const scriptEntry of scriptEntries) {
                if (!scriptEntry.isFile()) {
                    continue;
                }
                // Only numbered frame scripts with the document's script extension are candidates.
                const match = /^(\d+)\.(as|js)$/i.exec(scriptEntry.name);
                const extension = manifest.type === "htmlcanvas" ? "js" : "as";
                if (!match || match[2].toLowerCase() !== extension) {
                    continue;
                }
                const frameNumber = Number(match[1]);
                if (!Number.isSafeInteger(frameNumber) || frameNumber < 1) {
                    failed.push({
                        file: `${timeline.dir}/${layerEntry.name}/${scriptEntry.name}`,
                        error: "Frame number must be 1 or more",
                    });
                    continue;
                }
                const file = `${timeline.dir}/${layerEntry.name}/${scriptEntry.name}`;
                if (manifest.files[file]) {
                    continue;
                }
                if (!asLayer && !targetLayer) {
                    warnings.push(`ignored: ${file}`);
                    continue;
                }
                try {
                    const script = await readFile(await insideDir(dir, file), "utf8");
                    newScripts.push({
                        file,
                        scene: timeline.scene,
                        layer: targetLayer?.index ?? -1,
                        start: frameNumber - 1,
                        script,
                        ...(timeline.item ? { item: timeline.item } : {}),
                        layerDir: layerEntry.name,
                        asLayer,
                    });
                } catch (error) {
                    failed.push({ file, error: errorMessage(error) });
                }
            }
        }
    }
    newScripts.sort((left, right) => left.file.localeCompare(right.file));
    warnings.sort();
    const fingerprints = (manifest.timelines ?? [])
        .filter((timeline) => timeline.structureFingerprint)
        .map((timeline) => ({
            scene: timeline.scene,
            ...(timeline.item ? { item: timeline.item } : {}),
            structureFingerprint: timeline.structureFingerprint as string,
        }));
    return {
        document: manifest.document,
        libraryFingerprint: manifest.libraryFingerprint,
        edits,
        newScripts,
        unchanged,
        failed,
        warnings,
        fingerprints,
    };
}

/** Records only successful Apply results so later collection sees the new manifest state.
 * @param dir Export directory
 * @param successful Successfully applied edits, scripts, and fingerprints
 * @returns Nothing.
 */
export async function recordApplied(dir: string, successful: SuccessfulApply): Promise<void> {
    const { edits, newScripts, fingerprints } = successful;
    if (edits.length === 0 && newScripts.length === 0) {
        return;
    }
    const manifest = await readManifest(dir);
    // Scene numbers can repeat for library symbols, so pair scene with item to identify a timeline.
    /** Finds the manifest timeline for a scene or library symbol.
     * @param scene Scene index
     * @param item Library item path, or undefined for a scene
     * @returns Matching timeline, if present
     */
    const findTimeline = (scene: number, item: string | undefined) =>
        manifest.timelines?.find((entry) => entry.scene === scene && entry.item === item);
    for (const edit of edits) {
        if (manifest.files[edit.file]) {
            manifest.files[edit.file].script = edit.script;
        }
    }
    for (const newScript of newScripts) {
        const timeline = findTimeline(newScript.scene, newScript.item);
        if (!timeline) {
            continue;
        }
        if (newScript.asLayer && !timeline.layers.some((layer) => layer.name.toLowerCase() === "as")) {
            for (const layer of timeline.layers) {
                layer.index++;
            }
            // Keep this shift within the timeline; another symbol may use the same scene index.
            for (const file of Object.values(manifest.files)) {
                if (file.scene === newScript.scene && file.item === newScript.item) {
                    file.layer++;
                }
            }
            timeline.layers.push({ index: newScript.layer, dir: newScript.layerDir, name: newScript.layerName });
            timeline.layers.sort((left, right) => left.index - right.index);
        }
        manifest.files[newScript.file] = {
            scene: newScript.scene,
            layer: newScript.layer,
            start: newScript.start,
            script: newScript.script,
            ...(newScript.item ? { item: newScript.item } : {}),
        };
    }
    // Advance the baseline only with Apply-confirmed fingerprints so the next collection checks Animate's updated structure.
    for (const fingerprint of fingerprints) {
        const timeline = findTimeline(fingerprint.scene, fingerprint.item);
        if (timeline) {
            timeline.structureFingerprint = fingerprint.structureFingerprint;
        }
    }
    await writeManifest(dir, manifest);
}

/** Installs a fully written staging directory and removes the previous export's stale tracked scripts.
 * @param dir Export directory
 * @param staging Staging directory holding the complete new export
 * @returns Nothing.
 */
export async function installExport(dir: string, staging: string): Promise<void> {
    const root = resolve(dir);
    const newFileNames = new Set(Object.keys((await readManifest(staging)).files));
    const previous = await readManifest(root).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return undefined;
        }
        throw error;
    });
    await mkdir(root, { recursive: true });
    // Validate every destination before moving anything so a symlink escape leaves the workspace untouched.
    const destinations = new Map<string, string>();
    for (const file of await listFiles(staging)) {
        destinations.set(file, await insideDir(root, file));
    }
    const stalePaths: string[] = [];
    for (const file of Object.keys(previous?.files ?? {})) {
        if (!newFileNames.has(file)) {
            stalePaths.push(await insideDir(root, file));
        }
    }
    for (const [file, destination] of destinations) {
        await mkdir(dirname(destination), { recursive: true });
        await rename(join(staging, file), destination);
    }
    for (const stalePath of stalePaths) {
        await rm(stalePath, { force: true });
    }
}

/** Lists every file under a directory as paths relative to it.
 * @param dir Directory to scan
 * @param prefix Relative path of the directory being scanned
 * @returns Relative file paths
 */
async function listFiles(dir: string, prefix = ""): Promise<string[]> {
    const files: string[] = [];
    for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
        const file = join(prefix, entry.name);
        if (entry.isDirectory()) {
            files.push(...(await listFiles(dir, file)));
        } else {
            files.push(file);
        }
    }
    return files;
}
