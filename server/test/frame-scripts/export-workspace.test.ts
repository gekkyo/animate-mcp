import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExportManifest } from "../../src/tools/frame-scripts/lib/export-workspace.js";
import {
    collectChanges,
    prepareExport,
    recordApplied,
    writeManifest,
} from "../../src/tools/frame-scripts/lib/export-workspace.js";

test("Export workspace collects edits and new scripts from its manifest", async () => {
    const dir = await mkdtemp(join(tmpdir(), "export-workspace-"));
    await writeManifest(dir, {
        document: "a.fla",
        type: "Flash",
        files: { "scenes/Scene/Layer/1.as": { scene: 0, layer: 0, start: 0, script: "old();" } },
        timelines: [{ dir: "scenes/Scene", scene: 0, layers: [{ index: 0, dir: "Layer", name: "Layer" }] }],
    });
    await mkdir(join(dir, "scenes/Scene/Layer"), { recursive: true });
    await writeFile(join(dir, "scenes/Scene/Layer/1.as"), "edited();");
    await mkdir(join(dir, "scenes/Scene/as"), { recursive: true });
    await writeFile(join(dir, "scenes/Scene/as/2.as"), "new();");

    const changes = await collectChanges(dir);
    assert.equal(changes.document, "a.fla");
    assert.deepEqual(
        changes.edits.map(({ file, script, expected }) => ({ file, script, expected })),
        [{ file: "scenes/Scene/Layer/1.as", script: "edited();", expected: "old();" }],
    );
    assert.deepEqual(
        changes.newScripts.map(({ file, layer, start, script }) => ({ file, layer, start, script })),
        [{ file: "scenes/Scene/as/2.as", layer: -1, start: 1, script: "new();" }],
    );
});

test("prepareExport tolerates a missing manifest and refuses unapplied edits unless forced", async () => {
    const dir = await mkdtemp(join(tmpdir(), "export-workspace-"));
    await prepareExport(dir, false);
    await writeManifest(dir, {
        document: "a.fla",
        type: "Flash",
        files: { "tracked.as": { scene: 0, layer: 0, start: 0, script: "original" } },
    });
    await writeFile(join(dir, "tracked.as"), "edited");
    await writeFile(join(dir, "unrelated.txt"), "keep");

    await assert.rejects(prepareExport(dir, false), /Unapplied edits.*tracked\.as/);
    assert.equal(await readFile(join(dir, "tracked.as"), "utf8"), "edited");
    // prepareExport only checks; the next Export replaces its tracked scripts.
    await prepareExport(dir, true);
    assert.equal(await readFile(join(dir, "tracked.as"), "utf8"), "edited");
    assert.equal(await readFile(join(dir, "unrelated.txt"), "utf8"), "keep");
});

test("recordApplied updates only successful files and structure metadata", async () => {
    const dir = await mkdtemp(join(tmpdir(), "export-workspace-"));
    await writeManifest(dir, {
        document: "a.fla",
        type: "Flash",
        files: { "scenes/Scene/Layer/1.as": { scene: 0, layer: 0, start: 0, script: "old();" } },
        timelines: [
            {
                dir: "scenes/Scene",
                scene: 0,
                structureFingerprint: "old-fingerprint",
                layers: [{ index: 0, dir: "Layer", name: "Layer" }],
            },
        ],
    });

    await recordApplied(dir, {
        edits: [
            {
                scene: 0,
                layer: 0,
                start: 0,
                script: "edited();",
                file: "scenes/Scene/Layer/1.as",
            },
        ],
        newScripts: [
            {
                scene: 0,
                layer: 0,
                start: 1,
                script: "new();",
                file: "scenes/Scene/as/2.as",
                layerDir: "as",
                layerName: "as",
                asLayer: true,
            },
        ],
        fingerprints: [{ scene: 0, structureFingerprint: "new-fingerprint" }],
    });

    const manifest = JSON.parse(await readFile(join(dir, ".export.json"), "utf8")) as ExportManifest & {
        timelines: NonNullable<ExportManifest["timelines"]>;
    };
    assert.equal(manifest.files["scenes/Scene/Layer/1.as"].script, "edited();");
    assert.deepEqual(manifest.files["scenes/Scene/as/2.as"], {
        scene: 0,
        layer: 0,
        start: 1,
        script: "new();",
    });
    assert.deepEqual(
        manifest.timelines[0].layers.map(({ index, name }) => [index, name]),
        [
            [0, "as"],
            [1, "Layer"],
        ],
    );
    assert.equal(manifest.timelines[0].structureFingerprint, "new-fingerprint");
});

test("writeManifest uses a unique temporary file and cleans it up on failure", async () => {
    const dir = await mkdtemp(join(tmpdir(), "export-workspace-"));
    const manifest: ExportManifest = {
        document: "a.fla",
        type: "Flash",
        files: { "tracked.as": { scene: 0, layer: 0, start: 0, script: "original" } },
    };
    // A stale fixed-name temp path must not block or be reused by the write.
    await mkdir(join(dir, ".export.json.tmp"));

    await writeManifest(dir, manifest);
    assert.equal(JSON.parse(await readFile(join(dir, ".export.json"), "utf8")).document, "a.fla");

    // A failed rename must not leave the temporary manifest behind.
    await rm(join(dir, ".export.json"));
    await mkdir(join(dir, ".export.json"));
    await assert.rejects(writeManifest(dir, manifest));
    const temporaryFiles = (await readdir(dir, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.endsWith(".tmp"))
        .map((entry) => entry.name);
    assert.deepEqual(temporaryFiles, []);
});
