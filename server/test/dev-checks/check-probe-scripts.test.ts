import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    findDuplicatedHelpers,
    findJsflJson,
    findProbeScripts,
    findSmokeScripts,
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

test("JSFL JSON check also covers fixture literals without `fl.` and ignores Node-side JSON", () => {
    // fixtures-long.mjs wrapped a body like this in a literal that held `fl.`, so the body had none of its own.
    const body = "run(fixtureCode(uri, `var t = doc.getTimeline();\nresult = JSON.stringify({a: t.frameCount});`));\n";
    assert.deepEqual(findJsflJson(body), [1]);
    assert.deepEqual(findJsflJson("x(`var rows = [];\nresult = rows.join('~');`);"), []);
    // Node-side code and messages, with or without template literals, stay quiet.
    assert.deepEqual(
        findJsflJson("const data = JSON.parse(text);\nthrow new Error(`bad ${JSON.stringify(data)}`);"),
        [],
    );
    assert.deepEqual(findJsflJson("log(`wrote ${JSON.stringify(summary)} for the doc`);"), []);
});

test("every smoke fixture module is free of JSON in its JSFL literals", async () => {
    for (const file of await findSmokeScripts()) {
        assert.deepEqual(findJsflJson(await readFile(file, "utf8")), [], file);
    }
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
