import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    findDuplicatedHelpers,
    findJsflJson,
    findProbeScripts,
    lintProbeScripts,
} from "../../scripts/check-probe-scripts.mjs";

test("probe script check reports an undefined identifier", async () => {
    const directory = await mkdtemp(join(tmpdir(), "probe-scripts-"));
    try {
        await mkdir(join(directory, "run"), { recursive: true });
        await writeFile(join(directory, "run", "probe.mjs"), "const total = missingName;\nconsole.log(total);\n");
        const files = await findProbeScripts([directory]);
        assert.equal(files.length, 1);
        const result = await lintProbeScripts(files, directory);
        assert.equal(result.errors.length, 1);
        assert.equal(result.errors[0].ruleId, "no-undef");
        assert.match(result.errors[0].message, /missingName/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("probe script check accepts a clean probe and ignores other files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "probe-scripts-"));
    try {
        await mkdir(join(directory, "run"), { recursive: true });
        await writeFile(join(directory, "run", "probe.mjs"), "console.log(process.argv.length);\n");
        await writeFile(join(directory, "run", "notes.mjs"), "missingName;\n");
        const files = await findProbeScripts([directory]);
        assert.equal(files.length, 1);
        assert.deepEqual((await lintProbeScripts(files, directory)).errors, []);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("probe script check flags JSON inside a JSFL literal but not host-side JSON", () => {
    const source = "const a = JSON.parse(x);\nrun(`fl.getDocumentDOM(); JSON.stringify(y)`);\n";
    assert.deepEqual(findJsflJson(source), [2]);
    assert.deepEqual(findJsflJson("run(`fl.getDocumentDOM()`); JSON.parse(x);"), []);
    assert.deepEqual(findJsflJson("run(`fl.x(${JSON.stringify(y)})`);"), []);
});

test("probe script check flags helpers redefined from the shared probe modules", () => {
    const source = "async function call(name) {}\nfunction regionMetrics() {}\nasync function createFixture() {}\n";
    assert.deepEqual(findDuplicatedHelpers(source), [
        { line: 1, name: "call" },
        { line: 2, name: "regionMetrics" },
    ]);
    assert.deepEqual(findDuplicatedHelpers("const call = 1;\n"), []);
    assert.deepEqual(
        findDuplicatedHelpers("const runJsfl = async (code) => {};\nconst call = async function () {};\n"),
        [
            { line: 1, name: "runJsfl" },
            { line: 2, name: "call" },
        ],
    );
});
