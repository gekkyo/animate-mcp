import { mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerToolDefinition, type ToolDefinition, type ToolDeps } from "../core/shared.js";
import { convert } from "./convert.js";

// The JSFL entry repeats this limit (`lastFrame - firstFrame + 1 > 240`) so it can refuse before reading frames.
const MAX_FRAMES = 240;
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
        "Exports the active document's current timeline, or an inclusive 1-based startFrame/endFrame range, as Lottie JSON (maximum 240 frames). By default it writes to a lottie folder beside the saved FLA; absolute outputDir can choose another folder and enables no-path exports. Eligible Classic translate/scale spans use two Bézier path keys; eligible rotating Classic spans (motionTweenRotate auto with any integer turn count, which Animate ignores, or clockwise/counter-clockwise with an integer turn count; Animate stores an unsigned 16-bit readback but animates the signed value — -1 reads back 65535, probed for -1/-2, other values above 32767 assume the same int16 rule and a wrong total bakes) export as a Lottie group transform with unwrapped endpoint rotation instead of hold keys; a constant off-pose lead/gap/tail hold on a group-eligible layer becomes an explicit hold key rather than baking; other supported Classic and Shape spans use per-frame hold keys (`tween-baked`); a Classic span on a multi-frame Graphic keeps one shared precomp and one instance row per tween keyframe with its playback `tm`, while one on a MovieClip keeps one shared precomp and one row for its whole continuous appearance; a rotating auto/zero-turn multi-frame target keeps those rows with the group transform (a nonzero auto count on a multi-frame target still bakes). Both require a saved FLA without unsaved edits and convert spans on a disposable OS-temp copy without changing the original. Motion spans whose Motion XML animates only position, rotation, scale and instance alpha export as per-frame hold keys (`tween-baked`, reason `motion`), with a supported alpha span written as Bézier opacity keys when its handles are usable; any other Motion channel gets `tween` with reason `motion-not-supported`; instance alpha (`colorMode` alpha) is also the instance layer's opacity on static frames, nested alphas multiply through the layer chain, and brightness/tint/advanced effects plus tweens in never-saved or AS3-dependent documents stay `tween`/`color-effect` (see docs/lottie-diagnostics.md). Existing files are renamed with a number unless onConflict is explicitly overwrite. Single-contour paths with optional solid fills and uniform solid strokes (including alpha) are exported; open chains, branches and disjoint subpaths are split into capped open paths, and closed curved paths use exact quadratic-to-cubic conversion. Graphic instances and stage-level MovieClips export as one shared precomp definition per symbol; a MovieClip whose ancestors are all Graphics is hoisted to its own stage instance row with the composed ancestor matrix, while a MovieClip below another MovieClip is flattened with a nested-movieclip diagnostic, and a MovieClip's runtime playhead (simple looping, a stop() hold and the interpreted frame scripts) travels as that instance's time remap; ineligible instances are recursively flattened with composed matrices (see docs/lottie-diagnostics.md; VM evidence: server/test/lottie/export-lottie-*.test.ts). Unsupported elements are skipped and returned as frame/layer/kind diagnostics. Holes, cycles within open paths, unsupported symbol types and non-similarity composed transforms on stroked paths remain unsupported. It restores the current frame and does not change selection or layer locks.",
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
            if (endFrame - startFrame + 1 > MAX_FRAMES) {
                throw new Error(`Lottie export is limited to ${MAX_FRAMES} frames per call.`);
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
