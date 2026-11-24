import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { launcher } from "../../src/runtime/animate-launcher.js";
import { createRunner } from "../../src/runtime/runner.js";
import { text, withServer } from "../helpers/fake-animate.js";

/** Reports whether a process id is still alive.
 * @param pid Process id to probe
 * @returns Whether the process exists
 */
function processAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/** Polls until a condition holds, so a killed child is observed after the OS reaps it.
 * @param condition Condition to check
 * @returns Resolves when the condition holds; rejects after about two seconds
 */
async function waitFor(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 2_000;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error("condition did not become true in time");
        }
        await new Promise(
            /** Waits for the next poll.
             * @param resolve Resolves after the delay
             */
            (resolve) => setTimeout(resolve, 20),
        );
    }
}

test("run_jsfl success, JSFL error, cleanup", { timeout: 20_000 }, () =>
    withServer({}, async (client, _tempDir, runsDir) => {
        const tools = await client.listTools();
        const runJsfl = tools.tools.find((tool) => tool.name === "run_jsfl");
        assert.match(runJsfl?.description ?? "", /arbitrary code/i);

        const success = await client.callTool({ name: "run_jsfl", arguments: { code: "1 + 2" } });
        assert.deepEqual(success.structuredContent, { result: 3 });

        const failure = await client.callTool({
            name: "run_jsfl",
            arguments: { code: "throw new Error('JSFL exploded');" },
        });
        assert.equal(failure.isError, true);
        assert.equal(text(failure), "JSFL exploded");

        // Run and Result are transient protocol files and must be removed after both outcomes.
        assert.deepEqual(await readdir(runsDir), [], "Run and Result files are removed");
    }),
);

test("hung Run times out and cleans up", { timeout: 20_000 }, () =>
    withServer({ ANIMATE_MCP_TIMEOUT_MS: "500" }, async (client, _tempDir, runsDir) => {
        const result = await client.callTool({ name: "run_jsfl", arguments: { code: "/* HANG */ 1" } });
        assert.equal(result.isError, true);
        assert.match(text(result), /timed out/i);
        assert.deepEqual(await readdir(runsDir), []);
    }),
);

test("hung launcher times out; special values survive", { timeout: 20_000 }, async () => {
    await withServer(
        { ANIMATE_MCP_LAUNCH_COMMAND: "/bin/sleep", ANIMATE_MCP_TIMEOUT_MS: "500" },
        async (client, _tempDir, runsDir) => {
            const result = await client.callTool({ name: "run_jsfl", arguments: { code: "1" } });
            assert.equal(result.isError, true);
            assert.match(text(result), /timed out|Launcher exited/i);
            assert.deepEqual(await readdir(runsDir), []);
        },
    );
    await withServer({}, async (client, _tempDir) => {
        const result = await client.callTool({ name: "run_jsfl", arguments: { code: "'a\\tb\\n\"c\"'" } });
        assert.deepEqual(result.structuredContent, { result: 'a\tb\n"c"' });
    });
});

test("Animate not running is a clear error and nothing is launched", { timeout: 20_000 }, () =>
    withServer({ ANIMATE_MCP_PROCESS_PATTERN: "no-such-process-xyzzy" }, async (client, tempDir) => {
        const result = await client.callTool({ name: "run_jsfl", arguments: { code: "1" } });
        assert.equal(result.isError, true);
        assert.match(text(result), /Animate not running/);
        await assert.rejects(readFile(join(tempDir, "log"), "utf8"), { code: "ENOENT" });
    }),
);

test("concurrent Runs are serialized", { timeout: 20_000 }, () =>
    withServer({}, async (client, tempDir) => {
        await Promise.all(
            [1, 2, 3].map((runNumber) => client.callTool({ name: "run_jsfl", arguments: { code: String(runNumber) } })),
        );
        // Each launch must finish before the next starts, despite concurrent requests.
        assert.equal(
            (await readFile(join(tempDir, "log"), "utf8")).trim().split("\n").join(","),
            "start,end,start,end,start,end",
        );
    }),
);

test("old leftovers in the runs directory are removed on the next Run", { timeout: 20_000 }, () =>
    withServer({}, async (client, _tempDir, runsDir) => {
        await client.callTool({ name: "run_jsfl", arguments: { code: "1" } });
        const old = join(runsDir, `${randomUUID()}.result.json`);
        await writeFile(old, "{}");
        const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
        await utimes(old, twoHoursAgo, twoHoursAgo);
        await client.callTool({ name: "run_jsfl", arguments: { code: "1" } });
        assert.deepEqual(await readdir(runsDir), []);
    }),
);

test("stale cleanup keeps unrelated files and an existing runs directory's mode", { timeout: 20_000 }, () =>
    withServer({}, async (client, _tempDir, runsDir) => {
        await mkdir(runsDir, { recursive: true, mode: 0o755 });
        const notes = join(runsDir, "notes.txt");
        await writeFile(notes, "keep me");
        const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
        await utimes(notes, twoHoursAgo, twoHoursAgo);
        await client.callTool({ name: "run_jsfl", arguments: { code: "1" } });
        assert.ok(existsSync(notes), "a file the Runner did not create survives cleanup");
        assert.equal((await stat(runsDir)).mode & 0o777, 0o755, "a pre-existing runs directory keeps its mode");
    }),
);

test("execute accepts a per-run timeout and cleans up on that deadline", async () => {
    const dir = await mkdtemp(join(tmpdir(), "animate-mcp-runner-test-"));
    const runner = createRunner({
        dir,
        launch: () => new Promise(() => {}),
        isRunning: async () => true,
        timeoutMs: 10_000,
    });
    try {
        await assert.rejects(runner.execute("1", 30), /Run timed out after 30 ms/);
        assert.deepEqual(await readdir(dir), []);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("a Run Animate started but did not finish says it may still complete", async () => {
    const dir = await mkdtemp(join(tmpdir(), "animate-mcp-runner-test-"));
    const runner = createRunner({
        dir,
        // Fake Animate: starts the Run (marker) but never writes the Result file.
        launch: (runFile) => writeFile(runFile.replace(/\.jsfl$/, ".started"), ""),
        isRunning: async () => true,
        timeoutMs: 50,
        pollMs: 5,
    });
    try {
        await assert.rejects(runner.execute("1"), /started the \.jsfl but did not finish/);
        assert.deepEqual(await readdir(dir), []);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("per-call timeout includes queue wait and skips an expired queued Run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "animate-mcp-runner-test-"));
    let releaseFirst: (() => void) | undefined;
    let launches = 0;
    let runningChecks = 0;
    const runner = createRunner({
        dir,
        launch: () => {
            launches++;
            return new Promise<void>((resolve) => {
                releaseFirst = resolve;
            });
        },
        isRunning: async () => {
            runningChecks++;
            return true;
        },
        timeoutMs: 10_000,
    });
    try {
        const predecessor = runner.execute("first", 100);
        const queued = runner.execute("queued", 20);
        await assert.rejects(queued, /Run timed out after 20 ms/);
        releaseFirst?.();
        await assert.rejects(predecessor);
        assert.equal(launches, 1, "expired queued Run is never launched");
        assert.equal(runningChecks, 1, "expired queued Run skips the Animate probe");
        assert.deepEqual(await readdir(dir), []);
    } finally {
        releaseFirst?.();
        await rm(dir, { recursive: true, force: true });
    }
});

test("per-call timeout covers a stalled Animate-running check", async () => {
    const dir = await mkdtemp(join(tmpdir(), "animate-mcp-runner-test-"));
    let resolveFirstCheck: ((running: boolean) => void) | undefined;
    let runningChecks = 0;
    let launches = 0;
    const runner = createRunner({
        dir,
        launch: async () => {
            launches++;
        },
        isRunning: () => {
            runningChecks++;
            return runningChecks === 1
                ? new Promise<boolean>((resolve) => {
                      resolveFirstCheck = resolve;
                  })
                : Promise.resolve(false);
        },
        timeoutMs: 10_000,
    });
    try {
        const stalled = runner.execute("stalled", 20);
        await assert.rejects(stalled, /Run timed out after 20 ms/);
        resolveFirstCheck?.(true);
        await assert.rejects(runner.execute("next"), /Animate not running/);
        assert.equal(launches, 0, "stalled Run does not launch after its deadline");
    } finally {
        resolveFirstCheck?.(true);
        await rm(dir, { recursive: true, force: true });
    }
});

test("a hung Animate-running check releases the queue for the next Run", { timeout: 20_000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "animate-mcp-runner-test-"));
    let checks = 0;
    const runner = createRunner({
        dir,
        // Fake Animate: writes the Result file as soon as the Run is launched.
        launch: (runFile) => writeFile(runFile.replace(/\.jsfl$/, ".result.json"), '{"result":2}'),
        isRunning: () => {
            checks++;
            return checks === 1 ? new Promise<boolean>(() => {}) : Promise.resolve(true);
        },
        timeoutMs: 2_000,
        pollMs: 5,
    });
    try {
        await assert.rejects(runner.execute("1", 30), /Run timed out after 30 ms/);
        assert.equal(await runner.execute("2", 2_000), 2, "the queued Run proceeds after the hung check");
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("a launch that outlives the Run timeout has its child killed", { timeout: 20_000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "animate-mcp-runner-launch-"));
    const pidFile = join(dir, "launcher.pid");
    const command = join(dir, "slow-launcher");
    await writeFile(command, `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 30\n`);
    await chmod(command, 0o755);
    const previousCommand = process.env.ANIMATE_MCP_LAUNCH_COMMAND;
    process.env.ANIMATE_MCP_LAUNCH_COMMAND = command;
    const runner = createRunner({
        dir: join(dir, "runs"),
        launch: launcher(),
        isRunning: async () => true,
        timeoutMs: 500,
    });
    try {
        await assert.rejects(runner.execute("1"), /timed out/);
        await waitFor(() => existsSync(pidFile));
        const pid = Number(await readFile(pidFile, "utf8"));
        await waitFor(() => !processAlive(pid));
    } finally {
        if (previousCommand === undefined) {
            delete process.env.ANIMATE_MCP_LAUNCH_COMMAND;
        } else {
            process.env.ANIMATE_MCP_LAUNCH_COMMAND = previousCommand;
        }
        await rm(dir, { recursive: true, force: true });
    }
});
