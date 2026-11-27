// Session scaffold for ad-hoc real-Animate probes (verification-runs/<run>/probe.mjs).
// Owns the MCP client, call log, the "no documents open" gate (checked before and after the body), closing only the probe's own document,
// summary.json and the exit code. The probe supplies fixture, readback, capture and comparison.
import { createHash } from "node:crypto";
import { appendFile, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const SERVER_ENTRY = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/**
 * Hashes bytes for before/after comparison of the source FLA.
 * @param bytes Buffer or string.
 * @returns Hex SHA-256.
 */
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * Runs one probe: guards the run directory, connects to the built server, runs `body`, always closes the
 * tracked document and the client, writes summary.json and sets the process exit code.
 * The directory may hold only probe.mjs and probe.log at start.
 * @param options Probe options.
 * @param options.runDir The probe's directory.
 * @param options.summary Probe-specific fields to record in summary.json.
 * @param options.client Optional connected MCP client (offline tests); default spawns the built server.
 * @param body Async function receiving the probe handle.
 * @returns Final summary object.
 */
export async function runProbe({ runDir, summary = {}, client: injectedClient }, body) {
    const checks = [];
    const calls = [];
    let client;
    let currentUri;
    let failure;

    /**
     * Calls an MCP tool and appends the record to mcp-calls.jsonl.
     * @param name Tool name.
     * @param args Tool arguments.
     * @returns Raw tool result.
     */
    const call = async (name, args) => {
        const record = { at: new Date().toISOString(), name, args };
        try {
            record.result = await client.callTool({ name, arguments: args });
            return record.result;
        } catch (error) {
            record.error = String(error?.stack ?? error);
            throw error;
        } finally {
            calls.push(record);
            await appendFile(join(runDir, "mcp-calls.jsonl"), `${JSON.stringify(record)}\n`);
        }
    };
    /**
     * Runs JSFL through run_jsfl.
     * @param code JSFL source.
     * @param operation Label for the error message.
     * @returns The script result.
     */
    const runJsfl = async (code, operation) => {
        const result = await call("run_jsfl", { code });
        if (result.isError) {
            const text = result.content?.[0]?.text ?? "run_jsfl failed";
            const hint = /time(d)?\s?-?out/i.test(text)
                ? " (Animate may be showing a modal dialog; ask the user to press OK and close the open document)"
                : "";
            throw new Error(`${operation}: ${text}${hint}`);
        }
        return result.structuredContent?.result;
    };
    /**
     * Reads get_status.
     * @returns Raw tool result.
     */
    const getStatus = () => call("execute_readonly", { name: "get_status", arguments: {} });
    /**
     * Throws unless Animate responds with no open documents.
     * @param where Label for the error message.
     * @returns Status data.
     */
    const ensureNoDocuments = async (where) => {
        const status = await getStatus();
        if (status.isError) {
            throw new Error(`get_status (${where}): ${status.content?.[0]?.text ?? "failed"}`);
        }
        const data = status.structuredContent;
        if (!(data?.animate === "responding" && Array.isArray(data.documents) && data.documents.length === 0)) {
            throw new Error(`Refusing ${where} with open documents: ${JSON.stringify(data)}`);
        }
        return data;
    };
    /**
     * Builds JSFL that finds the open document with the given pathURI.
     * @param uri Document pathURI.
     * @returns JSFL statements defining `docs` and `target`.
     */
    const findTarget = (uri) => `var docs = fl.documents || [], target = null;
        for (var i = 0; i < docs.length; i++) if (docs[i].pathURI === ${JSON.stringify(uri)}) target = docs[i];`;
    // Closes only the document whose pathURI the probe created; anything else is left alone.
    /**
     * Closes the tracked document if it is still open.
     * @returns Close outcome text.
     */
    const closeTracked = async () => {
        if (!currentUri) {
            return "no tracked document";
        }
        const state = String(
            await runJsfl(
                `(function () { ${findTarget(currentUri)} return target ? "TRACKED|" + docs.length : "GONE|" + docs.length; })()`,
                "inspect tracked document",
            ),
        );
        if (state.startsWith("GONE|")) {
            return "already closed";
        }
        if (!state.startsWith("TRACKED|")) {
            throw new Error(`tracked document ownership is unknown (${state}); not closing`);
        }
        await runJsfl(
            `(function () {
              ${findTarget(currentUri)}
              if (!target) throw new Error("wrong document");
              if (typeof fl.selectTool === "function") fl.selectTool("arrow");
              target.selectNone();
              target.close(false);
              var left = fl.documents || [];
              for (var j = 0; j < left.length; j++) if (left[j] === target) throw new Error("did not close");
              return "OK|" + left.length;
            })()`,
            "close tracked document",
        );
        return "closed";
    };
    /**
     * Lists export temp directories in the OS temp dir.
     * @returns Sorted names.
     */
    const temporaryExportFiles = async () =>
        (await readdir(tmpdir())).filter((name) => name.startsWith("lottie-export-")).sort();

    const probe = {
        runDir,
        summary,
        call,
        runJsfl,
        ensureNoDocuments,
        sha,
        /** Records a named pass/fail check. @returns The pass flag. */
        check(name, pass, detail) {
            checks.push({ name, pass: Boolean(pass), detail });
            return Boolean(pass);
        },
        /** Registers the probe's own document (its pathURI) so it is closed at the end. */
        track(uri) {
            currentUri = uri;
        },
        /** Closes the tracked document now and forgets it. @returns Close outcome. */
        async closeDocument() {
            summary.close = await closeTracked();
            currentUri = null;
            return summary.close;
        },
        /**
         * Runs `work` and checks it left the document state, the source FLA bytes and the temp-export directory
         * unchanged. `stateCode` is a JSFL expression returning a string that identifies the document state.
         */
        async expectUnchanged({ stateCode, flaPath }, work) {
            summary.stateBefore = String(await runJsfl(stateCode, "state before"));
            summary.hashBefore = sha(await readFile(flaPath));
            summary.temporaryBefore = await temporaryExportFiles();
            const value = await work();
            summary.stateAfter = String(await runJsfl(stateCode, "state after"));
            summary.hashAfter = sha(await readFile(flaPath));
            summary.temporaryAfter = await temporaryExportFiles();
            probe.check(
                "capture/export leaves the document state unchanged",
                summary.stateAfter === summary.stateBefore,
                `${summary.stateBefore} -> ${summary.stateAfter}`,
            );
            probe.check(
                "source FLA bytes unchanged",
                summary.hashAfter === summary.hashBefore,
                `${summary.hashBefore} -> ${summary.hashAfter}`,
            );
            probe.check(
                "no temporary export residue",
                JSON.stringify(summary.temporaryAfter) === JSON.stringify(summary.temporaryBefore),
                JSON.stringify(summary.temporaryAfter),
            );
            return value;
        },
    };

    try {
        const unexpected = (await readdir(runDir)).filter((name) => !["probe.mjs", "probe.log"].includes(name));
        if (unexpected.length) {
            throw new Error(
                `Refusing to run in ${runDir}: unexpected entries ${unexpected.join(", ")}; use a new empty run dir (a failed run leaves summary.json) and redirect stdout outside it`,
            );
        }
        Object.assign(summary, { runDir, node: process.version });
        if (injectedClient) {
            client = injectedClient;
        } else {
            client = new Client({ name: "animate-mcp-probe", version: "1.0.0" });
            await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER_ENTRY] }));
        }
        await ensureNoDocuments("before the probe");
        await body(probe);
        if (currentUri) {
            await probe.closeDocument();
        }
        await ensureNoDocuments("after the probe");
        summary.finalStatus = await getStatus();
    } catch (error) {
        failure = error;
        summary.error = String(error?.stack ?? error);
        try {
            if (client) {
                summary.finalStatus = await getStatus();
            }
        } catch (statusError) {
            summary.finalStatusError = String(statusError?.stack ?? statusError);
        }
    } finally {
        try {
            if (currentUri) {
                summary.cleanup = await closeTracked();
            }
        } catch (closeError) {
            summary.cleanupError = String(closeError?.stack ?? closeError);
        }
        try {
            await client?.close();
        } catch (closeError) {
            summary.clientCloseError = String(closeError?.stack ?? closeError);
        }
        summary.checks = checks;
        summary.ok = !failure && checks.every((item) => item.pass);
        await writeFile(join(runDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    }

    if (failure) {
        console.error(failure.stack ?? failure);
        process.exitCode = 1;
    } else if (!summary.ok) {
        console.error(
            JSON.stringify(
                checks.filter((item) => !item.pass),
                null,
                2,
            ),
        );
        process.exitCode = 1;
    } else {
        console.log(JSON.stringify({ ok: true, runDir }, null, 2));
    }
    return summary;
}
