import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import type { Probe } from "../../verification/probe-session.mjs";
import { runProbe } from "../../verification/probe-session.mjs";

/**
 * Builds a fake MCP client that models one probe document.
 * @param initialDocuments Documents already open before the probe.
 * @returns The client plus its observable state.
 */
function fakeClient(initialDocuments: number) {
    const state = { documents: initialDocuments, closeCalls: 0, closed: false };
    const client = {
        async callTool({ name, arguments: args }: { name: string; arguments: { code: string } }) {
            if (name === "execute_readonly") {
                return {
                    structuredContent: { animate: "responding", documents: new Array(state.documents).fill("d") },
                };
            }
            const code: string = args.code;
            if (code.includes("target.close")) {
                state.closeCalls++;
                state.documents--;
                state.closed = true;
                return { structuredContent: { result: "OK|0" } };
            }
            if (code.includes('"TRACKED|"')) {
                return { structuredContent: { result: state.closed ? "GONE|0" : `TRACKED|${state.documents}` } };
            }
            return { structuredContent: { result: "state-a" } };
        },
        async close() {},
    };
    return { client, state };
}

/**
 * Creates a run directory holding only probe.mjs and runs a probe with the given body.
 * @param client Fake client.
 * @param body Probe body.
 * @returns Summary and the exit code the run set.
 */
async function run(client: ReturnType<typeof fakeClient>["client"], body: (probe: Probe) => Promise<void>) {
    const runDir = await mkdtemp(join(tmpdir(), "probe-session-"));
    await writeFile(join(runDir, "probe.mjs"), "");
    const previous = process.exitCode;
    mock.method(console, "error", () => {});
    mock.method(console, "log", () => {});
    try {
        const summary = await runProbe({ runDir, client }, body);
        return { summary, exitCode: process.exitCode };
    } finally {
        mock.restoreAll();
        process.exitCode = previous;
    }
}

test("a probe refuses to start while documents are open and never runs its body", async () => {
    const { client, state } = fakeClient(1);
    let ran = false;
    const { summary, exitCode } = await run(client, async () => {
        ran = true;
    });
    assert.equal(ran, false);
    assert.equal(summary.ok, false);
    assert.equal(exitCode, 1);
    assert.equal(state.closeCalls, 0);
});

test("a failing body still closes only the tracked document and fails the run", async () => {
    const { client, state } = fakeClient(0);
    const { summary, exitCode } = await run(client, async (probe: Probe) => {
        state.documents = 1;
        probe.track("file:///probe.fla");
        throw new Error("boom");
    });
    assert.equal(state.closeCalls, 1);
    assert.equal(summary.cleanup, "closed");
    assert.equal(summary.ok, false);
    assert.equal(exitCode, 1);
});

test("expectUnchanged fails the run when the source FLA bytes change", async () => {
    const { client } = fakeClient(0);
    const fla = join(await mkdtemp(join(tmpdir(), "probe-fla-")), "a.fla");
    await writeFile(fla, "before");
    const { summary, exitCode } = await run(client, async (probe: Probe) => {
        await probe.expectUnchanged({ stateCode: "x", flaPath: fla }, () => writeFile(fla, "after"));
    });
    const checks = summary.checks as { name: string; pass: boolean }[];
    const failed = checks.filter((item) => !item.pass).map((item) => item.name);
    assert.deepEqual(failed, ["source FLA bytes unchanged"]);
    assert.equal(exitCode, 1);
});
