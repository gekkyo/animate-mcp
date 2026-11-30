import { mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerToolDefinition, type ToolDefinition, type ToolDeps } from "../core/tool-definition.js";
import { convert } from "./convert.js";

const EXPORT_LOTTIE_RESULT = z.string();
const EXPORT_LOTTIE_INPUT = {
    outputDir: z
        .string()
        .min(1)
        .optional()
        .describe("Absolute output folder; defaults to a lottie folder beside the saved FLA"),
    onConflict: z
        .enum(["rename", "overwrite"])
        .default("rename")
        .describe("Rename existing files or explicitly overwrite"),
    startFrame: z.number().int().positive().optional().describe("First frame to export, 1-based and inclusive"),
    endFrame: z.number().int().positive().optional().describe("Last frame to export, 1-based and inclusive"),
};

export const exportLottieTool: ToolDefinition<typeof EXPORT_LOTTIE_INPUT> = {
    name: "export_lottie",
    description:
        "Exports the active document's current timeline or an inclusive 1-based startFrame/endFrame range as Lottie JSON (any length); supported static linear/radial gradient fills include linear `Repeat`/`Reflect` on straight rectangles, each stage mask layer over one or more masked layers exports as their `masksProperties`, and a raw-shape mask pair, or a single-frame Graphic/one-frame MovieClip instance mask (inside a symbol definition its definition's one raw shape may hold several solid contours and interior no-fill holes; a multi-contour MovieClip mask instance is VM-only, and a stage instance mask stays single-contour; static, or moved on either pair layer by a Classic conversion or a sampled Motion translation tween; the tweened form is probed for Graphic instances; a Classic-tweened one-frame MovieClip mask's converted readback and a hoisted MovieClip definition are real-Animate-probed but have no live smoke fixture yet, and an outer stage-level MovieClip definition is VM-tested only), inside a Graphic/MovieClip definition exports in symbol-local coordinates on its shared comp's masked layers (several independent mask stacks per scope; the content is one raw shape or one single-frame Graphic instance with a Classic tween, and the mask may be one or more solid contours with interior no-fill holes (additive and subtractive entries) or a Classic- or Motion-tweened single-frame Graphic- or MovieClip-instance mask (a Motion mask is sampled per frame and must be a translation; a MovieClip mask must hold one frame, be visible, filter-free and normal-blend), static or Shape-tweened, the animated forms as per-frame hold keys), within the stop and alpha limits documented in docs/lottie-diagnostics.md, which also covers supported content, limitations, document safety and diagnostics.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    guidance: {
        basic: "- Use export_lottie to write the active document's current timeline or frame range to Lottie JSON; review diagnostics for skipped content.",
        notes: "Real-Animate verification confirmed contour reads without beginEdit, Edge stroke fields (color, thickness, capType, joinType, miterLimit), Edge.getControl(1) quadratic controls, and symbol-local contour coordinates transformed by the instance matrix. Strokes require one matching solid stroke on every edge; widths on similarity-transformed symbols are scaled uniformly. Unsupported symbol contents are returned as diagnostics.",
    },
    inputSchema: EXPORT_LOTTIE_INPUT,
    run: async ({ outputDir, onConflict, startFrame, endFrame }, deps: ToolDeps) => {
        if (outputDir && !isAbsolute(outputDir)) {
            throw new Error("outputDir must be an absolute path.");
        }
        if (startFrame !== undefined && endFrame !== undefined) {
            if (endFrame < startFrame) {
                throw new Error("startFrame must be less than or equal to endFrame.");
            }
        }
        const raw = await deps.jsfl.run(
            "lottie/export-lottie",
            {
                __allowUnsaved: Boolean(outputDir),
                __startFrame: startFrame ?? null,
                __endFrame: endFrame ?? null,
                // Resolve symlinks (macOS /var -> /private/var) so the JSFL can match Animate's reported copy path.
                __copyDir: await realpath(tmpdir()),
            },
            EXPORT_LOTTIE_RESULT,
        );
        const converted = convert(raw, Boolean(outputDir));
        const outputFolder = outputDir ?? join(dirname(converted.path), "lottie");
        const outputName = `${basename(converted.path ? converted.path : converted.name, extname(converted.path || converted.name))}.json`;
        const outputPath = join(outputFolder, outputName);
        await mkdir(dirname(outputPath), { recursive: true });
        const content = `${JSON.stringify(converted.animation, null, 2)}\n`;
        let writtenPath = outputPath;
        if (onConflict === "overwrite") {
            // Write beside the target, then rename, so a failed write never truncates the existing file.
            const temporaryPath = `${writtenPath}.${process.pid}.tmp`;
            try {
                await writeFile(temporaryPath, content);
                await rename(temporaryPath, writtenPath);
            } catch (error) {
                await rm(temporaryPath, { force: true });
                throw error;
            }
        } else {
            let suffix = 1;
            while (true) {
                writtenPath =
                    suffix === 1 ? outputPath : join(outputFolder, `${basename(outputName, ".json")}-${suffix}.json`);
                try {
                    await writeFile(writtenPath, content, { flag: "wx" });
                    break;
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                        throw error;
                    }
                    suffix++;
                }
            }
        }
        return {
            data: {
                path: writtenPath,
                frameCount: converted.frameCount,
                width: converted.width,
                height: converted.height,
                frameRate: converted.frameRate,
                diagnostics: converted.diagnostics,
            },
        };
    },
};

/**
 * Registers the export_lottie tool with the MCP server.
 * @param server MCP server to register against.
 * @param deps Tool dependencies used by the tool.
 */
export function registerExportLottie(server: McpServer, deps: ToolDeps): void {
    registerToolDefinition(server, exportLottieTool, deps);
}
