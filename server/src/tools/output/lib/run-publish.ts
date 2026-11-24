import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { ToolDeps } from "../../core/tool-definition.js";
import { type BuildResult, parseCompilerOutput } from "./compiler-output.js";

/**
 * Publishes a document and parses compiler output when Animate provides it.
 * @param document Optional document selector.
 * @param deps Tool dependencies for executing Animate commands.
 * @returns Publish status, compiler diagnostics, and any availability note.
 */
export async function runPublish(document: string | undefined, deps: ToolDeps): Promise<BuildResult> {
    const documentType = await deps.jsfl.run(
        "output/activate-publish",
        { __docName: document ?? "" },
        z.enum(["Flash", "htmlcanvas"]),
    );

    const outputPath = join(tmpdir(), `animate-mcp-publish-${randomUUID()}.txt`);
    const publishResult = z.union([z.string(), z.literal(true)]);
    const firstOutput = await deps.jsfl.run(
        "output/publish",
        { __docName: document ?? "", __publishOutputPath: outputPath },
        publishResult,
    );
    if (documentType === "htmlcanvas") {
        return {
            ok: true,
            compilerOutput: "not_checked",
            errors: [],
            warnings: [],
            note: "HTML5 Canvas: compile errors are unverified; ok only means Publish ran",
        };
    }
    const output =
        String(firstOutput) ||
        String(
            await deps.jsfl.run(
                "output/publish",
                { __docName: document ?? "", __publishOutputPath: outputPath },
                publishResult,
            ),
        );
    if (!output) {
        return {
            ok: true,
            compilerOutput: "unavailable",
            errors: [],
            warnings: [],
            note: "compiler output unavailable; no errors reported",
        };
    }
    const { errors, warnings } = parseCompilerOutput(output);
    return { ok: errors.length === 0, compilerOutput: "verified", errors, warnings };
}
