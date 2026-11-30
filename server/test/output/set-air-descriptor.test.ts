import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SaxesParser } from "saxes";
import type { ToolDeps } from "../../src/tools/core/tool-definition.js";
import { runSetAirDescriptor } from "../../src/tools/output/set-air-descriptor.js";
import { text, withServer } from "../helpers/fake-animate.js";
import { createFakeJsfl } from "../helpers/fake-jsfl.js";

const deps: ToolDeps = {
    runner: {
        execute: async () => {
            throw new Error("Animate should not run");
        },
    },
    jsfl: {
        run: async () => {
            throw new Error("Animate should not use jsfl.run");
        },
    },
};

test("patches fields while preserving comments and creates a backup; dry run writes nothing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "desktop-app.xml");
        const original = await readFile("server/test/fixtures/air/desktop-app.xml", "utf8");
        await writeFile(path, original);
        const preview = await runSetAirDescriptor({ descriptorPath: path, id: "updated&app", dryRun: true }, deps);
        assert.equal(await readFile(path, "utf8"), original);
        await assert.rejects(readFile(`${path}.bak`));
        assert.ok("diff" in preview);
        assert.match(String(preview.diff), /updated&amp;app/);
        assert.match(String(preview.diff), /@@ offset \d+ @@/);
        assert.doesNotMatch(String(preview.diff), /To localize the description/);
        const created = await runSetAirDescriptor(
            { dryRun: false, descriptorPath: path, id: "updated&app", renderMode: "gpu" },
            deps,
        );
        assert.equal("backupCreated" in created ? created.backupCreated : undefined, true);
        const updated = await readFile(path, "utf8");
        assert.equal(await readFile(`${path}.bak`, "utf8"), original);
        assert.match(updated, /<!--/);
        assert.match(updated, /<id>updated&amp;app<\/id>/);
        assert.match(updated, /<renderMode>gpu<\/renderMode>/);
        const kept = await runSetAirDescriptor({ dryRun: false, descriptorPath: path, versionLabel: "Again" }, deps);
        assert.equal("backupCreated" in kept ? kept.backupCreated : undefined, false);
        assert.equal(await readFile(`${path}.bak`, "utf8"), original, "the kept backup is still the original");
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("deletes optional fields and rejects invalid values and ambiguous input", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "desktop-app.xml");
        const sample = (await readFile("server/test/fixtures/air/desktop-app.xml", "utf8")).replace(
            "<versionNumber>1.0</versionNumber>",
            "<versionNumber>1.0</versionNumber>\n    <versionLabel/>",
        );
        await writeFile(path, sample);
        await assert.rejects(
            runSetAirDescriptor({ dryRun: false, descriptorPath: path, id: null }, deps),
            /cannot be deleted/,
        );
        await assert.rejects(
            runSetAirDescriptor(
                // eslint-disable-next-line no-restricted-syntax -- Minimal test doubles cross the SDK's full runtime type boundary.
                { descriptorPath: path, renderMode: "bad" } as unknown as Parameters<typeof runSetAirDescriptor>[0],
                deps,
            ),
            /renderMode must be/,
        );
        await assert.rejects(
            runSetAirDescriptor(
                { dryRun: false, descriptorPath: path, document: "desktop.fla", fullScreen: true },
                deps,
            ),
            /not both/,
        );
        await runSetAirDescriptor({ dryRun: false, descriptorPath: path, versionLabel: "Release" }, deps);
        assert.match(await readFile(path, "utf8"), /<versionLabel>Release<\/versionLabel>/);
        await runSetAirDescriptor({ dryRun: false, descriptorPath: path, versionLabel: null }, deps);
        assert.doesNotMatch(await readFile(path, "utf8"), /<versionLabel>/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("edits a last child element without consuming the parent's closing tag", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "last-child-app.xml");
        const cases = [
            {
                xml: "<application><id>a</id></application>",
                patch: { id: "b" },
                expected: "<application><id>b</id></application>",
            },
            {
                xml: "<application><initialWindow><renderMode>auto</renderMode></initialWindow></application>",
                patch: { renderMode: "cpu" as const },
                expected: "<application><initialWindow><renderMode>cpu</renderMode></initialWindow></application>",
            },
            {
                xml: "<application><android><manifestAdditions><![CDATA[<manifest/>]]></manifestAdditions></android></application>",
                patch: { manifestAdditions: '<manifest a="1"/>' },
                expected:
                    '<application><android><manifestAdditions><![CDATA[<manifest a="1"/>]]></manifestAdditions></android></application>',
            },
        ];
        for (const { xml, patch, expected } of cases) {
            await writeFile(path, xml);
            await runSetAirDescriptor({ dryRun: false, descriptorPath: path, ...patch }, deps);
            assert.equal(await readFile(path, "utf8"), expected);
        }
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("updates self-closing target elements and refuses whole-list replacement over comments", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "desktop-app.xml");
        const xml = (await readFile("server/test/fixtures/air/desktop-app.xml", "utf8")).replace(
            /<icon>[\s\S]*?<\/icon>/,
            "<icon/>",
        );
        await writeFile(path, xml);
        await runSetAirDescriptor(
            { dryRun: false, descriptorPath: path, icon: { image128x128: "icon/new.png" } },
            deps,
        );
        assert.match(await readFile(path, "utf8"), /<icon>\s*<image128x128>icon\/new\.png<\/image128x128>\s*<\/icon>/);

        const commented = (await readFile(path, "utf8")).replace("<icon>", "<icon><!-- keep this note -->");
        await writeFile(path, commented);
        await assert.rejects(
            runSetAirDescriptor(
                { dryRun: false, descriptorPath: path, icon: { image128x128: "icon/other.png" } },
                deps,
            ),
            /contains comments or CDATA/,
        );
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("rejects deletion of icon/extensions containing comments or CDATA", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "desktop-app.xml");
        const xml = (await readFile("server/test/fixtures/air/desktop-app.xml", "utf8")).replace(
            "<icon>",
            "<icon><!-- retain this comment -->",
        );
        await writeFile(path, xml);
        await assert.rejects(
            runSetAirDescriptor({ dryRun: false, descriptorPath: path, icon: null }, deps),
            /contains comments or CDATA/,
        );
        await writeFile(
            path,
            xml.replace("</application>", "<extensions><![CDATA[retain]]></extensions></application>"),
        );
        await assert.rejects(
            runSetAirDescriptor({ dryRun: false, descriptorPath: path, extensions: null }, deps),
            /contains comments or CDATA/,
        );
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("registered set_air_descriptor rejects unknown and read-only fields before writing", async () => {
    await withServer({}, async (client, tempDir) => {
        const path = join(tempDir, "strict-app.xml");
        const original = await readFile("server/test/fixtures/air/desktop-app.xml", "utf8");
        await writeFile(path, original);
        for (const field of ["unexpected", "filename"]) {
            const result = await client.callTool({
                name: "set_air_descriptor",
                arguments: { descriptorPath: path, id: "should-not-write", [field]: "not-writable" },
            });
            assert.equal(result.isError, true, text(result));
            assert.equal(await readFile(path, "utf8"), original);
            await assert.rejects(readFile(`${path}.bak`));
        }
    });
});

test("creates missing platform additions and validates icon locations", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "desktop-app.xml");
        await writeFile(path, await readFile("server/test/fixtures/air/desktop-app.xml"));
        await runSetAirDescriptor({ dryRun: false, descriptorPath: path, manifestAdditions: "<manifest/>" }, deps);
        const updated = await readFile(path, "utf8");
        assert.match(
            updated,
            /<android><manifestAdditions><!\[CDATA\[<manifest\/>\]\]><\/manifestAdditions><\/android>/,
        );
        await assert.rejects(
            runSetAirDescriptor({ dryRun: false, descriptorPath: path, icon: { image36x36: "../outside.png" } }, deps),
            /inside the descriptor folder/,
        );
        await assert.rejects(
            runSetAirDescriptor({ dryRun: false, descriptorPath: join(dir, "missing-app.xml"), id: "test" }, deps),
            /not found at .*missing-app\.xml.*may create it during Publish \(unverified\)/,
        );
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("rejects icon paths that escape through a symlink", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const descriptorDir = join(dir, "descriptor");
        const iconDir = join(descriptorDir, "icon");
        const path = join(descriptorDir, "desktop-app.xml");
        const outsideIcon = join(dir, "outside.png");
        await mkdir(iconDir, { recursive: true });
        await writeFile(path, await readFile("server/test/fixtures/air/desktop-app.xml"));
        await writeFile(outsideIcon, "outside");
        await symlink(outsideIcon, join(iconDir, "escape.png"));

        await assert.rejects(
            runSetAirDescriptor({ dryRun: false, descriptorPath: path, icon: { image36x36: "icon/escape.png" } }, deps),
            /inside the descriptor folder/,
        );
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("handles prefixed namespaces and self-closing platform and window elements", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "prefixed-app.xml");
        await writeFile(
            path,
            '<a:application xmlns:a="http://ns.adobe.com/air/application/51.3"><a:initialWindow id="window"/><a:android/><a:iPhone/><a:icon><a:image16x16>old.png</a:image16x16></a:icon><a:extensions/></a:application>',
        );
        await runSetAirDescriptor(
            {
                dryRun: false,
                descriptorPath: path,
                renderMode: "gpu",
                aspectRatio: "portrait",
                manifestAdditions: "<manifest/>",
                InfoAdditions: "<plist/>",
                icon: { image1024x1024: "icon/large.png" },
                extensions: ["com.example.extension"],
            },
            deps,
        );
        const updated = await readFile(path, "utf8");
        assert.match(
            updated,
            /<a:initialWindow id="window"><a:renderMode>gpu<\/a:renderMode><a:aspectRatio>portrait<\/a:aspectRatio><\/a:initialWindow>/,
        );
        assert.match(
            updated,
            /<a:android><a:manifestAdditions><!\[CDATA\[<manifest\/>\]\]><\/a:manifestAdditions><\/a:android>/,
        );
        assert.match(updated, /<a:iPhone><a:InfoAdditions><!\[CDATA\[<plist\/>\]\]><\/a:InfoAdditions><\/a:iPhone>/);
        assert.match(updated, /<a:image1024x1024>icon\/large\.png<\/a:image1024x1024>/);
        assert.match(updated, /<a:extensionID>com\.example\.extension<\/a:extensionID>/);

        const absentPath = join(dir, "absent-containers-app.xml");
        await writeFile(
            absentPath,
            '<a:application xmlns:a="http://ns.adobe.com/air/application/51.3"><a:initialWindow/></a:application>',
        );
        await runSetAirDescriptor(
            {
                dryRun: false,
                descriptorPath: absentPath,
                icon: { image1024x1024: "icon/large.png" },
                extensions: ["com.example.extension"],
            },
            deps,
        );
        const absentUpdated = await readFile(absentPath, "utf8");
        assert.match(absentUpdated, /<a:icon>\s*<a:image1024x1024>icon\/large\.png<\/a:image1024x1024>/);
        assert.match(absentUpdated, /<a:extensions>\s*<a:extensionID>com\.example\.extension<\/a:extensionID>/);
        for (const document of [updated, absentUpdated]) {
            const childUris: string[] = [];
            const parser = new SaxesParser({ xmlns: true });
            parser.on("opentag", (tag) => {
                if (tag.local === "image1024x1024" || tag.local === "extensionID") {
                    childUris.push(tag.uri);
                }
            });
            parser.write(document).close();
            assert.deepEqual(childUris, [
                "http://ns.adobe.com/air/application/51.3",
                "http://ns.adobe.com/air/application/51.3",
            ]);
        }
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("refuses a backup path that is not a regular file and leaves the descriptor unchanged", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "blocked-app.xml");
        const original = await readFile("server/test/fixtures/air/desktop-app.xml", "utf8");
        await writeFile(path, original);
        await mkdir(`${path}.bak`);
        await assert.rejects(
            runSetAirDescriptor({ dryRun: false, descriptorPath: path, versionLabel: "Blocked" }, deps),
            /not a regular file/,
        );
        assert.equal(await readFile(path, "utf8"), original);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("serializes concurrent edits and accepts AIR 51.3 icon sizes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "concurrent-app.xml");
        const original = await readFile("server/test/fixtures/air/desktop-app.xml", "utf8");
        await writeFile(path, original);
        const results = await Promise.all([
            runSetAirDescriptor({ dryRun: false, descriptorPath: path, versionLabel: "Concurrent" }, deps),
            runSetAirDescriptor(
                {
                    dryRun: false,
                    descriptorPath: path,
                    icon: { image320x320: "icon/medium.png", image1024x1024: "icon/large.png" },
                },
                deps,
            ),
        ]);
        // The serialized edits leave exactly one of them creating the backup.
        assert.equal(
            results.filter((result) => "backupCreated" in result && result.backupCreated).length,
            1,
            JSON.stringify(results),
        );
        const updated = await readFile(path, "utf8");
        assert.match(updated, /<versionLabel>Concurrent<\/versionLabel>/);
        assert.match(updated, /<image320x320>icon\/medium\.png<\/image320x320>/);
        assert.match(updated, /<image1024x1024>icon\/large\.png<\/image1024x1024>/);
        assert.equal(await readFile(`${path}.bak`, "utf8"), original, "the first .bak keeps the original descriptor");
        await assert.rejects(
            runSetAirDescriptor(
                { dryRun: false, descriptorPath: path, icon: { image64x64: "icon/unsupported.png" } },
                deps,
            ),
            /Invalid AIR icon size name/,
        );
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("supports document resolution, cross-platform notes, icons, and extensions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "air-descriptor-"));
    try {
        const path = join(dir, "desktop-app.xml");
        await writeFile(path, await readFile("server/test/fixtures/air/desktop-app.xml"));
        const fake = createFakeJsfl({
            "output/preflight-publish": {
                name: "desktop.fla",
                platformPath: join(dir, "desktop.fla"),
                playerTarget: "AIR 51.3 for Android",
            },
        });
        const result = await runSetAirDescriptor(
            {
                dryRun: false,
                document: "desktop.fla",
                InfoAdditions: "<plist/>",
                manifestAdditions: "<manifest/>",
                icon: { image128x128: "icon/app.png" },
                extensions: ["com.example.extension"],
            },
            {
                runner: {
                    execute: async () => {
                        throw new Error("Unexpected direct Runner call");
                    },
                },
                jsfl: fake.jsfl,
            },
        );
        assert.deepEqual(fake.calls, [{ entry: "output/preflight-publish", vars: { __docName: "desktop.fla" } }]);
        assert.equal(result.playerTarget, "AIR 51.3 for Android");
        assert.ok(result.notes);
        const updated = await readFile(path, "utf8");
        assert.match(updated, /<iPhone><InfoAdditions><!\[CDATA\[<plist\/>\]\]><\/InfoAdditions><\/iPhone>/);
        assert.match(
            updated,
            /<android><manifestAdditions><!\[CDATA\[<manifest\/>\]\]><\/manifestAdditions><\/android>/,
        );
        assert.match(updated, /<image128x128>icon\/app\.png<\/image128x128>/);
        assert.match(updated, /<extensionID>com\.example\.extension<\/extensionID>/);
        assert.ok(updated.indexOf("<android>") < updated.indexOf("<iPhone>"));
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
