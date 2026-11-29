// Shared setup for real-Animate smoke scripts (not in CI). Run `npm run build` first.
import { execFile } from "node:child_process";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PNG } from "pngjs";
import { jsflRun } from "../../../dist/runtime/jsfl-bundle.js";

const execFileAsync = promisify(execFile);
const serverPath = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
let client;
let clientTransport;
let connecting;

/** Keeps stdio handles alive only while an MCP request is pending.
 * @param ref Whether to reference or unreference the child process handles.
 */
function refClientProcess(ref) {
    const method = ref ? "ref" : "unref";
    clientTransport?._process?.[method]();
    clientTransport?._process?.stdin?._handle?.[method]();
    clientTransport?._process?.stdout?._handle?.[method]();
}
const MODAL_QUERY = `tell application "System Events"
    set animateProcesses to every application process whose name contains "Animate"
    if (count of animateProcesses) is 0 then return "UNKNOWN"
    repeat with animateProcess in animateProcesses
        tell animateProcess
            repeat with targetWindow in windows
                if subrole of targetWindow is "AXDialog" then return "MODAL"
                if (count of sheets of targetWindow) > 0 then return "MODAL"
            end repeat
        end tell
    end repeat
    return "CLEAR"
end tell`;

/** Checks macOS accessibility state for an Animate modal dialog or sheet.
 * @returns Promise resolving to modal state and optional diagnostic reason.
 */
async function inspectAnimateModal() {
    if (process.platform !== "darwin") {
        return { state: "unavailable", reason: "macOS System Events is unavailable on this platform" };
    }
    try {
        // Bound the accessibility probe so a stalled System Events query cannot hang a smoke run.
        const { stdout } = await execFileAsync("osascript", ["-e", MODAL_QUERY], { timeout: 3000, maxBuffer: 4096 });
        switch (stdout.trim()) {
            case "MODAL":
                return { state: "modal" };
            case "CLEAR":
                return { state: "clear" };
            case "UNKNOWN":
                return { state: "unknown" };
            default:
                return { state: "unavailable", reason: "osascript returned an unexpected response" };
        }
    } catch (error) {
        const reason =
            error?.code === "ETIMEDOUT"
                ? "osascript timed out after 3000 ms"
                : String(error?.stderr || error?.message || error)
                      .trim()
                      .slice(0, 400) || "osascript failed";
        return { state: "unavailable", reason };
    }
}

/** Formats a human-readable hint from the Animate modal diagnostic.
 * @param diagnostic Modal state returned by inspectAnimateModal.
 * @returns Diagnostic hint text.
 */
function modalHint(diagnostic) {
    switch (diagnostic?.state) {
        case "modal":
            return "Animate modal diagnostic: a dialog or sheet was detected; close it manually and retry.";
        case "clear":
            return "Animate modal diagnostic: no dialog or sheet was detected.";
        case "unknown":
            return "Animate modal diagnostic: state unknown (no matching Animate process was found).";
        case "unavailable":
            return `Animate modal diagnostic unavailable: ${diagnostic.reason}`;
        default:
            return "Animate modal diagnostic unavailable: the state could not be determined.";
    }
}

/** Creates and saves a disposable document for saved-path smoke operations.
 * @param runJsfl run_jsfl tool handler.
 * @param fileUri file URI where the temporary FLA will be saved.
 * @param type Animate document type.
 * @param actionScript Optional frame-one ActionScript source for AS3 documents.
 * @returns Promise resolving to the document name and normalized path URI.
 */
async function createSavedDocument(runJsfl, fileUri, type, actionScript) {
    const result = await runJsfl({
        code: `(function () { var doc = null, created = false, existing = []; for (var i = 0; i < fl.documents.length; i++) existing.push(fl.documents[i]); try { fl.createDocument(${JSON.stringify(type)}, 550, 400, 24); doc = fl.getDocumentDOM(); var wasExisting = false; for (var j = 0; j < existing.length; j++) if (existing[j] === doc) wasExisting = true; if (!doc || wasExisting) throw new Error("Animate did not create a new document"); created = true; if (${JSON.stringify(type)} === "timeline" && (doc.type !== "Flash" || String(doc.asVersion).indexOf("3") < 0)) throw new Error("Created document is not AS3"); if (${JSON.stringify(type)} === "htmlcanvas" && doc.type !== "htmlcanvas") throw new Error("Created document is not HTML5 Canvas"); ${actionScript === undefined ? "" : `doc.getTimeline().layers[0].frames[0].actionScript = ${JSON.stringify(actionScript)};`} if (fl.saveDocument(doc, ${JSON.stringify(fileUri)}) !== true) throw new Error("fl.saveDocument returned false"); if (!doc.name || !doc.pathURI) throw new Error("Saved document has no name or pathURI"); return "OK\\t" + doc.name + "\\t" + doc.pathURI; } catch (error) { if (created) return "ERROR\\t" + doc.name + "\\t" + (doc.pathURI || "") + "\\t" + String(error); throw error; } })()`,
    });
    if (result.isError) {
        throw new Error(result.content?.[0]?.text ?? "run_jsfl failed");
    }
    const value = result.structuredContent?.result;
    if (typeof value !== "string") {
        throw new Error("Could not read saved document details from Animate");
    }
    const [status, name, pathURI, ...errorParts] = value.split("\t");
    if (status === "ERROR") {
        const failure = new Error(errorParts.join("\t") || "Could not prepare disposable document");
        try {
            if (pathURI) {
                await closeDocumentByPath(runJsfl, pathURI);
            } else if (name) {
                await closeUnsavedDocumentByName(runJsfl, name);
            }
        } catch (cleanupError) {
            throw new AggregateError([failure, cleanupError], "Disposable document setup and cleanup failed");
        }
        throw failure;
    }
    if (status !== "OK" || !name || !pathURI) {
        throw new Error("Animate returned invalid saved document details");
    }
    return { name, pathURI };
}

/** Creates and saves a disposable AS3 document for saved-path smoke operations.
 * @param runJsfl run_jsfl tool handler.
 * @param fileUri file URI where the temporary FLA will be saved.
 * @param actionScript Frame-one ActionScript source.
 * @returns Promise resolving to the document name and normalized path URI.
 */
export async function createSavedAs3Document(runJsfl, fileUri, actionScript) {
    return createSavedDocument(runJsfl, fileUri, "timeline", actionScript);
}

/** Creates and saves a disposable HTML5 Canvas document.
 * @param runJsfl run_jsfl tool handler.
 * @param fileUri file URI where the temporary FLA will be saved.
 * @returns Promise resolving to the document name and normalized path URI.
 */
export async function createSavedHtmlCanvasDocument(runJsfl, fileUri) {
    return createSavedDocument(runJsfl, fileUri, "htmlcanvas");
}

/** Closes only the document with this exact path URI, discarding edits.
 * @param runJsfl run_jsfl tool handler.
 * @param pathURI Exact URI of the disposable document.
 * @returns Promise resolving when Animate confirms the document is closed.
 */
export async function closeDocumentByPath(runJsfl, pathURI) {
    if (typeof pathURI !== "string" || !pathURI) {
        throw new Error("A document pathURI is required for cleanup");
    }
    const result = await closeDisposableDocument(runJsfl, pathURI, false);
    if (result.path !== pathURI) {
        throw new Error("Animate closed a document other than the exact disposable pathURI");
    }
}

/** Closes only the unique unsaved document with this exact name.
 * @param runJsfl run_jsfl tool handler.
 * @param name Exact unsaved disposable document name.
 * @returns Resolves when Animate confirms the document is closed.
 */
export async function closeUnsavedDocumentByName(runJsfl, name) {
    if (typeof name !== "string" || !name) {
        throw new Error("An exact unsaved disposable document name is required");
    }
    const result = await closeDisposableDocument(runJsfl, name, true);
    if (result.name !== name || result.path !== null) {
        throw new Error("Animate closed a document other than the exact unsaved disposable document");
    }
}

/** Composites a PNG over white and marks non-white foreground pixels.
 * @param png Decoded PNG image.
 * @returns RGB buffer and foreground mask.
 */
export function whiteForeground(png) {
    const rgb = new Uint8Array(png.width * png.height * 3);
    const mask = new Uint8Array(png.width * png.height);
    for (let pixel = 0; pixel < mask.length; pixel++) {
        const offset = pixel * 4;
        const alpha = png.data[offset + 3] / 255;
        for (let channel = 0; channel < 3; channel++) {
            rgb[pixel * 3 + channel] = Math.round(png.data[offset + channel] * alpha + 255 * (1 - alpha));
        }
        mask[pixel] = rgb[pixel * 3] !== 255 || rgb[pixel * 3 + 1] !== 255 || rgb[pixel * 3 + 2] !== 255 ? 1 : 0;
    }
    return { rgb, mask };
}

/** Computes foreground bounds from a binary mask.
 * @param mask Foreground mask.
 * @param width Image width.
 * @param height Image height.
 * @returns Bounds or null for an empty mask.
 */
function maskBounds(mask, width, height) {
    let left = width;
    let top = height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (mask[y * width + x]) {
                left = Math.min(left, x);
                top = Math.min(top, y);
                right = Math.max(right, x);
                bottom = Math.max(bottom, y);
            }
        }
    }
    return right < 0 ? null : { left, top, right, bottom };
}

/** Marks foreground pixels inside a one-pixel contour band.
 * @param mask Foreground mask.
 * @param width Image width.
 * @param height Image height.
 * @returns Boundary mask.
 */
function contourBand(mask, width, height) {
    const boundary = new Uint8Array(mask.length);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = y * width + x;
            if (!mask[index]) {
                continue;
            }
            for (let dy = -1; dy <= 1 && !boundary[index]; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    const nx = x + dx;
                    const ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= width || ny >= height || !mask[ny * width + nx]) {
                        boundary[index] = 1;
                        break;
                    }
                }
            }
        }
    }
    return boundary;
}

/** Compares white-composited foreground masks and interior RGB values.
 * @param expected Animate reference PNG.
 * @param actual Lottie-rendered PNG.
 * @returns Metrics, errors, and a visual difference PNG.
 */
export function compareLottieFrames(expected, actual) {
    const errors = [];
    if (actual.width !== expected.width || actual.height !== expected.height) {
        return {
            errors: [
                `Frame dimensions differ: expected ${expected.width}x${expected.height}, got ${actual.width}x${actual.height}`,
            ],
            metrics: {},
            difference: new PNG({ width: expected.width, height: expected.height }),
        };
    }
    const { rgb: expectedRgb, mask: expectedMask } = whiteForeground(expected);
    const { rgb: actualRgb, mask: actualMask } = whiteForeground(actual);
    const expectedBounds = maskBounds(expectedMask, expected.width, expected.height);
    const actualBounds = maskBounds(actualMask, actual.width, actual.height);
    if (!expectedBounds || !actualBounds) {
        errors.push("Expected and rendered images must both contain a non-white foreground");
    }
    if (expectedBounds && actualBounds) {
        for (const edge of ["left", "top", "right", "bottom"]) {
            if (Math.abs(actualBounds[edge] - expectedBounds[edge]) > 1) {
                errors.push(`${edge} bounds differ by more than one pixel`);
            }
        }
    }
    const expectedBand = contourBand(expectedMask, expected.width, expected.height);
    const actualBand = contourBand(actualMask, actual.width, actual.height);
    const difference = new PNG({ width: expected.width, height: expected.height });
    let interiorPixels = 0;
    let maxChannelDelta = 0;
    let boundaryMaskDifferences = 0;
    for (let pixel = 0; pixel < expectedMask.length; pixel++) {
        const rgbOffset = pixel * 3;
        const pngOffset = pixel * 4;
        let delta = 0;
        for (let channel = 0; channel < 3; channel++) {
            delta = Math.max(delta, Math.abs(expectedRgb[rgbOffset + channel] - actualRgb[rgbOffset + channel]));
        }
        difference.data[pngOffset] = delta;
        difference.data[pngOffset + 1] = 0;
        difference.data[pngOffset + 2] = 0;
        difference.data[pngOffset + 3] = 255;
        maxChannelDelta = Math.max(maxChannelDelta, delta);
        const maskDiffers = expectedMask[pixel] !== actualMask[pixel];
        if (maskDiffers) {
            if (expectedBand[pixel] || actualBand[pixel]) {
                boundaryMaskDifferences++;
            } else {
                errors.push(`Foreground mask differs outside the one-pixel contour band at pixel ${pixel}`);
            }
        } else if (expectedMask[pixel] && !expectedBand[pixel] && !actualBand[pixel]) {
            interiorPixels++;
            if (delta > 3) {
                errors.push(`Interior RGB delta exceeds 3/255 at pixel ${pixel}: ${delta}/255`);
            }
        }
    }
    if (!interiorPixels) {
        errors.push("No interior pixels were available for RGB comparison");
    }
    return {
        errors: [...new Set(errors)],
        metrics: { expectedBounds, actualBounds, interiorPixels, maxChannelDelta, boundaryMaskDifferences },
        difference,
    };
}

/** Runs the shared two-Run close sequence for one exact disposable target.
 * @param runJsfl run_jsfl tool handler.
 * @param target Exact saved path or unsaved name.
 * @param requireUnsaved Whether the target must still be unsaved.
 * @returns The closed document name and path.
 */
async function closeDisposableDocument(runJsfl, target, requireUnsaved) {
    const vars = { __closeDocumentTarget: target, __closeDocumentRequireUnsaved: requireUnsaved };
    const prepared = await runJsfl({ code: jsflRun("document/prepare-close", vars) });
    if (prepared.isError || prepared.structuredContent?.result !== true) {
        throw new Error(prepared.content?.[0]?.text ?? "Animate did not confirm Arrow tool selection before close");
    }
    const result = await runJsfl({ code: jsflRun("document/close-document", vars) });
    if (result.isError) {
        throw new Error(result.content?.[0]?.text ?? "run_jsfl failed while closing disposable document");
    }
    let closed;
    try {
        closed = JSON.parse(result.structuredContent?.result);
    } catch {
        throw new Error("Animate returned invalid close-document details");
    }
    if (!closed || typeof closed.name !== "string" || !(typeof closed.path === "string" || closed.path === null)) {
        throw new Error("Animate returned incomplete close-document details");
    }
    return closed;
}

/** Starts the shared production MCP client on its first request.
 * @returns Promise resolving to the connected MCP client.
 */
function getClient() {
    if (!connecting) {
        client = new Client({ name: "animate-mcp-smoke", version: "1.0.0" });
        clientTransport = new StdioClientTransport({ command: process.execPath, args: [serverPath], env: process.env });
        connecting = client.connect(clientTransport).then(() => {
            refClientProcess(false);
            return client;
        });
        process.once("beforeExit", () => {
            void client?.close();
        });
    }
    return connecting.then(() => client);
}

/** Replaces HOME in string values before recording smoke arguments.
 * @param value Value to sanitize.
 * @returns Sanitized value.
 */
function sanitizeArguments(value) {
    if (typeof value === "string") {
        return process.env.HOME ? value.replaceAll(process.env.HOME, `\${HOME}`) : value;
    }
    if (Array.isArray(value)) {
        return value.map(sanitizeArguments);
    }
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeArguments(item)]));
    }
    return value;
}

/** Describes the value-free type shape of structured tool output.
 * @param value Structured output value.
 * @returns Type shape.
 */
function shapeOf(value) {
    if (value === null) {
        return "null";
    }
    if (Array.isArray(value)) {
        return value.length ? [shapeOf(value[0])] : ["empty"];
    }
    if (typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shapeOf(item)]));
    }
    return typeof value;
}

/** Appends a values-free result shape to the optional smoke recording directory.
 * @param tool Registered tool name.
 * @param args Tool arguments.
 * @param result MCP tool result.
 * @returns Promise resolving when the recording is written.
 */
async function recordResult(tool, args, result) {
    const directory = process.env.SMOKE_RECORD_DIR;
    if (!directory || result.isError) {
        return;
    }
    await mkdir(directory, { recursive: true });
    const entry = {
        tool,
        isError: result.isError ?? false,
        arguments: sanitizeArguments(args),
        shape: shapeOf(result.structuredContent),
    };
    await appendFile(join(directory, `${tool}.jsonl`), `${JSON.stringify(entry)}\n`);
}

/** Registers an Entrance-routed tool and augments timeout errors with modal diagnostics.
 * @param register Tool registration function.
 * @param checkModal Function that reports Animate modal state.
 * @param call Optional Entrance call implementation, primarily for tests.
 * @returns Async handler for the registered tool.
 */
export function toolHandler(register, checkModal = inspectAnimateModal, call) {
    let tool;
    let readOnly;
    register(
        {
            registerTool: (name, config) => {
                tool = name;
                readOnly = config.annotations?.readOnlyHint === true;
            },
        },
        {},
    );
    return async (args) => {
        let name = "execute_write";
        if (tool === "run_jsfl") {
            name = tool;
        } else if (readOnly) {
            name = "execute_readonly";
        }
        const requestArgs = tool === "run_jsfl" ? args : { name: tool, arguments: args };
        const invoke =
            call ??
            (async (entranceName, requestArguments) => {
                const client = await getClient();
                refClientProcess(true);
                try {
                    const result = await client.callTool(
                        { name: entranceName, arguments: requestArguments },
                        undefined,
                        { timeout: 130000 },
                    );
                    await recordResult(
                        tool,
                        tool === "run_jsfl" ? requestArguments : requestArguments.arguments,
                        result,
                    );
                    return result;
                } finally {
                    refClientProcess(false);
                }
            });
        const result = await invoke(name, requestArgs);
        const errorText = result?.content?.find((item) => item?.type === "text" && typeof item.text === "string")?.text;
        if (
            !result?.isError ||
            !/^Run timed out after \d+ ms \(Animate did not run the \.jsfl; on Windows check that \.jsfl files are associated with Animate, or set ANIMATE_MCP_LAUNCH_COMMAND\)$/.test(
                errorText ?? "",
            )
        ) {
            return result;
        }

        let hint;
        try {
            hint = modalHint(await checkModal());
        } catch (error) {
            hint = `Animate modal diagnostic unavailable: ${String(error?.message || error).slice(0, 400)}`;
        }
        const content = Array.isArray(result.content) ? [...result.content] : [];
        const firstTextIndex = content.findIndex((item) => item?.type === "text" && typeof item.text === "string");
        if (firstTextIndex >= 0) {
            const firstText = content[firstTextIndex];
            content[firstTextIndex] = { ...firstText, text: `${firstText.text}\n${hint}` };
        } else {
            content.push({ type: "text", text: hint });
        }
        return { ...result, content };
    };
}
