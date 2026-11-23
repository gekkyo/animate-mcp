import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createJsflRunner } from "../../src/tools/core/run-jsfl.js";
import { convert } from "../../src/tools/lottie/convert.js";
import { registerExportLottie } from "../../src/tools/lottie/export-lottie.js";

/**
 * Creates a canned delimited extraction for a moving rectangle across the requested frames.
 * @param path Saved FLA path returned by the fake Animate runner.
 * @param start Zero-based first extracted frame.
 * @param end Zero-based last extracted frame.
 * @param total Total frames in the timeline.
 * @returns JSFL extraction payload.
 */
export const extraction = (path: string, start = 0, end = 2, total = 3) =>
    [
        `META|${encodeURIComponent(path)}|${encodeURIComponent(path ? (path.split("/").at(-1) ?? "movie.fla") : "Untitled")}|24|550|400|${total}|${start}|${end}`,
        ...Array.from({ length: end - start + 1 }, (_, offset) => {
            const frame = start + offset;
            const left = 10 + frame * 10;
            return `S|${frame}|0|Layer%201|16711680|1|${left},20;${left + 60},20;${left + 60},80;${left},80`;
        }),
    ].join("\n");

/**
 * Creates a delimited extraction payload with caller-selected shape and diagnostic rows.
 * @param path Saved FLA path, or an empty string for an unsaved document.
 * @param rows Shape or diagnostic records.
 * @param start Zero-based first timeline frame.
 * @param end Zero-based last timeline frame.
 * @param total Total timeline frame count.
 * @returns Extraction payload consumed by the tool handler.
 */
export const extractionWithRows = (path: string, rows: string[], start = 0, end = 2, total = 3) =>
    [
        `META|${encodeURIComponent(path)}|${encodeURIComponent(path ? (path.split("/").at(-1) ?? "movie.fla") : "Untitled")}|24|550|400|${total}|${start}|${end}`,
        ...rows,
    ].join("\n");

/**
 * Converts one harness extraction and names its stage layers in array order.
 * Slot or kind collisions throw here, so tests that change instance runs or slots call it.
 * @param payload Raw JSFL extraction.
 * @returns Layer names, top first.
 */
export function stageLayerNames(payload: unknown): string[] {
    return convert(String(payload)).animation.layers.map((layer) => layer.nm ?? "unnamed");
}

/**
 * Reads the first x coordinate from each extracted shape row.
 * @param payload Raw JSFL result.
 * @returns Per-frame first x coordinates.
 */
export function firstXs(payload: unknown): number[] {
    return String(payload)
        .split("\n")
        .filter((line) => line.startsWith("S|"))
        .map((line) => Number(line.split("|")[6].split(";")[0].split(",")[0]));
}

/**
 * Calls export_lottie with a fake Runner that returns a canned extraction payload.
 * @param flaPath Absolute saved-document path, or an empty string when unsaved.
 * @param args Tool arguments.
 * @param payload Optional extraction string returned by the fake Runner.
 * @param runnerError Optional error to raise from the fake Runner.
 * @returns Tool result, generated JSFL, Runner call count, and temporary output directory.
 */
export async function callExportLottie(
    flaPath: string,
    args: Record<string, unknown> = {},
    payload?: string,
    runnerError?: string,
) {
    const directory = await mkdtemp(join(tmpdir(), "export-lottie-"));
    const documentPath = flaPath || join(directory, "unsaved.fla");
    let generatedJsfl = "";
    let runnerCalls = 0;
    let handler: ((input: unknown) => Promise<unknown>) | undefined;
    let inputSchema: z.ZodRawShape = {};
    const runner = {
        execute: async (code: string) => {
            generatedJsfl = code;
            runnerCalls++;
            if (runnerError) {
                throw new Error(runnerError);
            }
            return JSON.stringify(payload ?? (flaPath ? extraction(documentPath) : extraction("", 0, 2, 3)));
        },
    };
    /* eslint-disable no-restricted-syntax -- Minimal test double crosses the SDK's full runtime type boundary. */
    registerExportLottie(
        {
            registerTool: (_name: string, config: { inputSchema?: unknown }, callback: (input: unknown) => unknown) => {
                inputSchema = (config.inputSchema ?? {}) as z.ZodRawShape;
                handler = callback as unknown as (input: unknown) => Promise<unknown>;
            },
        } as unknown as Parameters<typeof registerExportLottie>[0],
        { runner, jsfl: createJsflRunner(runner) },
    );
    /* eslint-enable no-restricted-syntax */
    const parsed = z.object(inputSchema).safeParse(args);
    const result = parsed.success
        ? ((await handler?.(parsed.data)) as Record<string, unknown>)
        : { isError: true, content: [{ type: "text", text: parsed.error.message }] };
    return { directory, result, generatedJsfl, runnerCalls };
}
