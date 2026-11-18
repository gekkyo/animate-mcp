import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { INSTRUCTIONS, TOOLS } from "../../src/index.js";
import { createToolRegistry } from "../../src/tools/core/registry.js";
import { text, withServer } from "../helpers/fake-animate.js";

const TOOL_ROOT = fileURLToPath(new URL("../../src/tools/", import.meta.url));

/**
 * Recursively lists source modules under the tools directory.
 * @param directory Directory to inspect
 * @returns Absolute module paths
 */
async function listToolModules(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const descendants = await Promise.all(
        entries.map(async (entry) => {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) {
                return listToolModules(path);
            }
            return entry.isFile() && entry.name.endsWith(".ts") ? [path] : [];
        }),
    );
    return descendants.flat();
}

test("TOOLS includes every exported *Tool definition", async () => {
    const modules = await Promise.all(
        (await listToolModules(TOOL_ROOT)).map((path) => import(pathToFileURL(path).href)),
    );
    const exportedTools = modules.flatMap((module) =>
        Object.entries(module)
            .filter(([name]) => name.endsWith("Tool"))
            .map(([, tool]) => tool),
    );

    assert.equal(exportedTools.length, TOOLS.length);
    assert.deepEqual(new Set(exportedTools), new Set(TOOLS));
});

test("default registry exposes only Entrances and compact instructions", async () => {
    assert.equal(TOOLS.length, 30);
    assert.equal(new Set(TOOLS.map((tool) => tool.name)).size, 30);
    assert.match(INSTRUCTIONS, /Use search_tools/);
    assert.match(INSTRUCTIONS, /run_jsfl remains a direct tool/);
    assert.ok(Buffer.byteLength(INSTRUCTIONS) < 11_500);
    const directInstructions = createToolRegistry(TOOLS).instructions;
    assert.match(directInstructions, /^Read and write Adobe Animate timeline scripts as files\./);
    assert.match(directInstructions, /Basic flow:/);
    for (const tool of TOOLS) {
        for (const guidance of [tool.guidance.basic, tool.guidance.notes]) {
            if (guidance) {
                assert.ok(directInstructions.includes(guidance), `${tool.name} guidance missing`);
            }
        }
    }
    await withServer(
        {},
        async (client) => {
            const { tools } = await client.listTools();
            assert.deepEqual(
                tools.map((tool) => tool.name).sort(),
                ["execute_readonly", "execute_write", "run_jsfl", "search_tools"].sort(),
            );
        },
        { entrances: true },
    );
});

test("get_document_info returns info, or a clear error with no document", { timeout: 20_000 }, async () => {
    await withServer({}, async (client) => {
        const result = await client.callTool({ name: "get_document_info", arguments: {} });
        assert.equal(result.isError, undefined, text(result));
        assert.deepEqual(result.structuredContent, {
            name: "a.fla",
            width: 550,
            height: 400,
            frameRate: 24,
            backgroundColor: "#FFFFFF",
            timelines: ["Scene 1"],
            asVersion: "AS3",
            greensock: false,
        });
    });
    await withServer({ FAKE_NO_DOC: "1" }, async (client) => {
        const result = await client.callTool({ name: "get_document_info", arguments: {} });
        assert.equal(result.isError, true);
        assert.equal(text(result), "No document open");
    });
});

test("tool metadata describes behavior and the run_jsfl last-resort boundary", { timeout: 20_000 }, async () => {
    await withServer({}, async (client) => {
        const { tools } = await client.listTools();
        const byName = new Map(tools.map((tool) => [tool.name, tool]));
        const annotations = {
            get_document_info: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            get_status: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            inspect_timeline: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            export_scripts: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
            edit_timeline: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
            edit_elements: {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: false,
                openWorldHint: false,
            },
            edit_text: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
            import_assets: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
            set_document_properties: {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: false,
                openWorldHint: false,
            },
            edit_tween: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
            edit_library: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
            apply_scripts: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
            publish: {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: true,
                openWorldHint: false,
            },
            read_output: {
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
            },
            test_movie: {
                readOnlyHint: false,
                destructiveHint: false,
                idempotentHint: false,
                openWorldHint: false,
            },
            capture_frame: {
                readOnlyHint: false,
                destructiveHint: false,
                idempotentHint: false,
                openWorldHint: false,
            },
            diff_captures: {
                readOnlyHint: false,
                destructiveHint: false,
                idempotentHint: false,
                openWorldHint: false,
            },
            audit_document: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            get_air_descriptor: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            set_air_descriptor: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
            preflight_publish: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            visual_regression: {
                readOnlyHint: false,
                destructiveHint: false,
                idempotentHint: false,
                openWorldHint: false,
            },
            verify_canvas_output: {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: false,
                openWorldHint: true,
            },
            install_greensock: {
                readOnlyHint: false,
                destructiveHint: false,
                openWorldHint: true,
                idempotentHint: true,
            },
            open_document: {
                readOnlyHint: false,
                destructiveHint: false,
                idempotentHint: false,
                openWorldHint: false,
            },
            save_document: {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: false,
                openWorldHint: false,
            },
            close_document: {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: false,
                openWorldHint: false,
            },
            convert_to_symbol: {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: false,
                openWorldHint: false,
            },
            export_lottie: {
                readOnlyHint: false,
                destructiveHint: true,
                idempotentHint: false,
                openWorldHint: false,
            },
            run_jsfl: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
        };

        assert.deepEqual(
            [...byName.keys()].sort(),
            Object.keys(annotations).sort(),
            "every tool needs an annotations entry",
        );
        for (const definition of TOOLS) {
            const listed = byName.get(definition.name);
            assert.equal(listed?.description, definition.description, definition.name);
            const expectedSchema = definition.inputSchema as
                | (Record<string, unknown> & { shape?: Record<string, unknown> })
                | undefined;
            assert.deepEqual(
                Object.keys(listed?.inputSchema.properties ?? {}).sort(),
                Object.keys(expectedSchema?.shape ?? expectedSchema ?? {}).sort(),
                `${definition.name} input schema`,
            );
        }
        for (const [name, expected] of Object.entries(annotations)) {
            assert.deepEqual(byName.get(name)?.annotations, expected, name);
        }

        const runJsfl = byName.get("run_jsfl");
        assert.match(runJsfl?.description ?? "", /^Execute arbitrary code as JSFL.*last resort/i);
        assert.match(JSON.stringify(runJsfl?.inputSchema.properties?.code), /dedicated tools/i);
        for (const name of [
            "edit_timeline",
            "edit_elements",
            "edit_text",
            "edit_tween",
            "edit_library",
            "import_assets",
            "set_document_properties",
        ]) {
            assert.match(byName.get(name)?.description ?? "", /do not save the \.fla; use save_document/i, name);
        }
        assert.match(byName.get("publish")?.description ?? "", /overwrites outputs.*publish settings/i);
        assert.match(byName.get("publish")?.description ?? "", /compile errors are returned as a normal result/i);
        assert.match(byName.get("publish")?.description ?? "", /compilerOutput is "verified".*"unavailable"/i);
        assert.match(byName.get("read_output")?.description ?? "", /stale or mixed/i);
        assert.match(byName.get("read_output")?.description ?? "", /does not mean a clean compile/i);
        assert.match(
            byName.get("test_movie")?.description ?? "",
            /polling starts two seconds after launch and repeats every 500 ms.*unchanged across two consecutive reads.*six seconds after launch.*two-second Player startup grace/i,
        );
        assert.match(byName.get("test_movie")?.description ?? "", /empty delta does not prove/i);
        assert.match(
            byName.get("publish")?.description ?? "",
            /HTML5 Canvas compilerOutput is "not_checked"; compile errors are unverified and ok only means Publish ran/i,
        );
    });
});
