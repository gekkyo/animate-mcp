import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerToolDefinition, type ToolDefinition, type ToolDeps } from "../core/tool-definition.js";
import { runPublish } from "./lib/run-publish.js";

const PUBLISH_INPUT = {
    document: z.string().optional().describe("Open document name; defaults to the only open document"),
};

export const publishTool: ToolDefinition<typeof PUBLISH_INPUT> = {
    name: "publish",
    description:
        'Publish an AS3 or HTML5 Canvas document and return its Build result. Publish overwrites outputs at the document\'s publish settings; the .fla is not saved, and unsaved edits in the open document are published. AS3 compilerOutput is "verified" when compiler output is parsed, or "unavailable" after empty output and one retry; unavailable reports no errors, not that the build is clean. AS3 compile errors are returned as a normal result, not a tool error. HTML5 Canvas compilerOutput is "not_checked"; compile errors are unverified and ok only means Publish ran.',
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
    },
    inputSchema: PUBLISH_INPUT,
    guidance: {
        basic: "- Use publish to publish AS3 or HTML5 Canvas documents and check the Build result; outputs at the document's publish settings are overwritten. Canvas compile errors cannot be detected.",
    },
    /**
     * Publishes the selected document and returns its build result.
     * @param document Optional document selector.
     * @param deps Tool dependencies for executing Animate commands.
     * @returns The publish build result.
     */
    run: async ({ document }: Parameters<ToolCallback<typeof PUBLISH_INPUT>>[0], deps: ToolDeps) => ({
        data: await runPublish(document, deps),
    }),
};

/**
 * Registers the publish tool with the MCP server.
 * @param server MCP server to register with.
 * @param deps Tool dependencies used by the tool.
 */
export function registerPublish(server: McpServer, deps: ToolDeps): void {
    registerToolDefinition(server, publishTool, deps);
}
