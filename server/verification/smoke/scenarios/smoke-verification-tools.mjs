// Disposable real-Animate verification smoke test (not in CI): `npm run build && node server/verification/smoke/scenarios/smoke-verification-tools.mjs`.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdtemp, readdir, readFile, rm, stat, unlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PNG } from "pngjs";
import { isAnimateRunning } from "../../../dist/runtime/animate-launcher.js";
import { registerRunJsfl } from "../../../dist/tools/core/run-jsfl.js";
import { registerAuditDocument } from "../../../dist/tools/document/audit-document.js";
import { registerOpenDocument } from "../../../dist/tools/document/open-document.js";
import { registerSaveDocument } from "../../../dist/tools/document/save-document.js";
import { registerCaptureFrame } from "../../../dist/tools/output/capture-frame.js";
import { registerDiffCaptures } from "../../../dist/tools/output/diff-captures.js";
import { registerPreflightPublish } from "../../../dist/tools/output/preflight-publish.js";
import { registerVerifyCanvasOutput } from "../../../dist/tools/output/verify-canvas-output.js";
import { registerVisualRegression } from "../../../dist/tools/output/visual-regression.js";
import { closeDocumentByPath, closeUnsavedDocumentByName, toolHandler } from "../lib/smoke-lib.mjs";

assert.equal(await isAnimateRunning(), true, "Animate must already be running; refusing to launch it");

const openDocument = toolHandler(registerOpenDocument);
const saveDocument = toolHandler(registerSaveDocument);
const auditDocument = toolHandler(registerAuditDocument);
const preflightPublish = toolHandler(registerPreflightPublish);
const verifyCanvasOutput = toolHandler(registerVerifyCanvasOutput);
const visualRegression = toolHandler(registerVisualRegression);
const captureFrame = toolHandler(registerCaptureFrame);
const diffCaptures = toolHandler(registerDiffCaptures);
const runJsfl = toolHandler(registerRunJsfl);
const outDir = await mkdtemp(join(tmpdir(), "animate-mcp-verification-tools-"));
const flaPath = join(outDir, `${basename(outDir)}.fla`);
const as3FlaPath = join(outDir, "verification-as3.fla");
const baselineName = `smoke-${process.pid}-${Date.now()}`;
let savedPath = "";
let as3SavedPath = "";
let documentName = "";
const generatedPaths = new Set();
let failure;

/** Extracts the first text result from a tool response.
 * @param result Tool response.
 * @returns The first text result or an empty string.
 */
const message = (result) => result.content?.find((item) => item.type === "text")?.text ?? "";
/** Asserts success and returns the structured tool payload.
 * @param result Tool response.
 * @param description Operation description.
 * @returns The structured tool payload.
 */
const verifyTool = (result, description) => {
    assert.equal(result.isError, undefined, `${description}: ${message(result)}`);
    assert.ok(result.structuredContent, `${description} returned no structured content`);
    return result.structuredContent;
};
/** Runs JSFL and returns its result after checking for tool errors.
 * @param code JSFL source.
 * @param description Operation description.
 * @returns The JSFL result value.
 */
const runValue = async (code, description) => {
    const result = await runJsfl({ code });
    assert.equal(result.isError, undefined, `${description}: ${message(result)}`);
    return result.structuredContent?.result;
};
/** Asserts that a path does not exist.
 * @param path Path expected to be absent.
 * @returns Nothing.
 */
const missing = async (path) => {
    await assert.rejects(access(path), { code: "ENOENT" });
};

try {
    const created = verifyTool(await openDocument({ type: "htmlcanvas" }), "create disposable Canvas document");
    assert.equal(created.path, null);
    assert.ok(created.name, "open_document returned no document name");
    const saved = verifyTool(
        await saveDocument({ document: created.name, path: flaPath }),
        "save disposable Canvas FLA",
    );
    savedPath = saved.path;
    assert.ok(savedPath, "save_document returned no path");
    documentName = await runValue(
        `(function () { var __docs = fl.documents || [], __matches = []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(savedPath)}) __matches.push(__docs[__i]); if (__matches.length !== 1 || __matches[0].type !== "htmlcanvas") throw new Error("Expected exactly one saved Canvas document"); return __matches[0].name; })()`,
        "locate saved disposable Canvas document",
    );
    assert.ok(documentName, "saved Canvas document has no name");
    const savedFile = await stat(flaPath);
    assert.ok(savedFile.isFile() && savedFile.size > 0, "saved disposable Canvas FLA is empty");

    // Animate applies setActiveWindow after the Run returns, so activate separately before active-document tools.
    await runValue(
        `(function () { var __docs = fl.documents || []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(savedPath)}) { fl.setActiveWindow(__docs[__i]); return true; } throw new Error("Disposable Canvas document not found"); })()`,
        "activate disposable Canvas document",
    );

    const audit = verifyTool(await auditDocument({ document: documentName }), "audit disposable Canvas document");
    assert.equal(typeof audit.document, "string", "audit_document returned no document identity");
    assert.ok(Array.isArray(audit.warnings), "audit_document warnings are not an array");
    for (const category of ["unusedLibraryItems", "emptyKeyframes", "defaultNames"]) {
        assert.ok(Array.isArray(audit.findings?.[category]), `audit_document ${category} is not an array`);
    }
    console.log(`PASS audit_document structured response for ${audit.document}.`);

    const browserResult = await verifyCanvasOutput({ document: documentName });
    const browser = verifyTool(browserResult, "publish and verify disposable Canvas browser output");
    assert.ok(browser.buildResult, "verify_canvas_output returned no publish result");
    assert.equal(
        browser.browserOutput?.ok,
        true,
        `Canvas browser output reported errors: ${JSON.stringify(browser.browserOutput)}`,
    );
    assert.deepEqual(browser.browserOutput.consoleErrors, []);
    assert.deepEqual(browser.browserOutput.pageErrors, []);
    assert.deepEqual(browser.browserOutput.failedRequests, []);
    assert.ok(resultHasScreenshot(browserResult), "verify_canvas_output returned no browser screenshot");
    console.log(`PASS verify_canvas_output: ${browser.htmlPath}; browser output clean.`);

    const captureDir = join(homedir(), ".animate-mcp", "captures");
    const safeName = basename(flaPath, ".fla");
    await missing(join(captureDir, safeName));
    await runValue(
        `(function () { var __docs = fl.documents || []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(savedPath)}) { fl.setActiveWindow(__docs[__i]); return true; } throw new Error("Disposable Canvas document not found"); })()`,
        "activate disposable Canvas document before capture",
    );
    const firstCapture = verifyTool(await captureFrame({ frame: 1 }), "capture initial Canvas frame");
    generatedPaths.add(firstCapture.path);
    assert.equal(firstCapture.frame, 1);
    assert.ok(
        firstCapture.path.startsWith(`${join(captureDir, safeName)}/`),
        "capture_frame did not use its default path",
    );
    const firstInfo = await stat(firstCapture.path);
    assert.ok(firstInfo.isFile() && firstInfo.size > 0, "first capture is empty");

    const shapeCount = await runValue(
        `(function () { var __docs = fl.documents || [], __doc = null; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(savedPath)}) __doc = __docs[__i]; if (!__doc || __doc.type !== "htmlcanvas") throw new Error("Disposable Canvas document not found"); var __timeline = __doc.getTimeline(); __timeline.currentLayer = 0; __timeline.currentFrame = 0; __doc.addNewRectangle({ left: 30, top: 30, right: 180, bottom: 160 }, 0); if (__doc.selectNone) __doc.selectNone(); return __timeline.layers[0].frames[0].elements.length; })()`,
        "add visible shape to disposable Canvas document",
    );
    assert.equal(shapeCount, 1, "disposable Canvas document did not contain the new shape");
    await runValue(
        `(function () { var __docs = fl.documents || []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(savedPath)}) { fl.setActiveWindow(__docs[__i]); return true; } throw new Error("Disposable Canvas document not found"); })()`,
        "reactivate disposable Canvas document before capture",
    );
    const secondCapture = verifyTool(await captureFrame({ frame: 1 }), "capture changed Canvas frame");
    generatedPaths.add(secondCapture.path);
    assert.equal(secondCapture.frame, 1);
    assert.ok(
        secondCapture.path.startsWith(`${join(captureDir, safeName)}/`),
        "second capture did not use default path",
    );
    assert.notEqual(secondCapture.path, firstCapture.path);
    const secondInfo = await stat(secondCapture.path);
    assert.ok(secondInfo.isFile() && secondInfo.size > 0, "second capture is empty");

    const diff = verifyTool(
        await diffCaptures({ before: firstCapture.path, after: secondCapture.path, tolerance: 8 }),
        "diff Canvas captures",
    );
    generatedPaths.add(diff.path);
    assert.ok(diff.changedPixels > 0, "diff_captures found no pixel changes");
    assert.ok(
        diff.boundingBox &&
            diff.boundingBox.width > 0 &&
            diff.boundingBox.height > 0 &&
            diff.boundingBox.x >= 0 &&
            diff.boundingBox.y >= 0,
        "diff_captures returned an invalid changed-pixel bounding box",
    );
    const diffFile = await stat(diff.path);
    assert.ok(diffFile.isFile() && diffFile.size > 0, "diff_captures did not write its red-highlight PNG");
    const diffImage = await readFile(diff.path);
    const decodedDiff = PNG.sync.read(diffImage);
    let hasRedPixel = false;
    for (let offset = 0; offset < decodedDiff.data.length; offset += 4) {
        if (
            decodedDiff.data[offset] === 255 &&
            decodedDiff.data[offset + 1] === 0 &&
            decodedDiff.data[offset + 2] === 0 &&
            decodedDiff.data[offset + 3] === 255
        ) {
            hasRedPixel = true;
            break;
        }
    }
    assert.equal(hasRedPixel, true, "diff PNG contains no opaque red changed pixel");
    console.log(
        `PASS capture_frame/diff_captures: ${firstCapture.path} -> ${secondCapture.path}; ${diff.changedPixels} changed pixels in ${JSON.stringify(diff.boundingBox)}; diff ${diff.path}.`,
    );

    const canvasEntriesBefore = (await readdir(outDir)).sort();
    const canvasPreflight = verifyTool(
        await preflightPublish({ document: documentName }),
        "preflight saved Canvas document",
    );
    assert.equal(canvasPreflight.type, "htmlcanvas");
    assert.equal(canvasPreflight.checks.documentType.status, "pass");
    assert.equal(canvasPreflight.checks.publishFormats.status, "pass");
    assert.deepEqual(canvasPreflight.checks.publishFormats.formats, [
        { name: "SVG Image", enabled: false },
        { name: "JavaScript/HTML", enabled: true },
    ]);
    assert.ok(["pass", "unchecked"].includes(canvasPreflight.checks.outputFiles.status));
    assert.ok(Array.isArray(canvasPreflight.checks.outputFiles.candidates));
    assert.ok(Array.isArray(canvasPreflight.checks.outputFiles.warnings));
    assert.equal(canvasPreflight.checks.compilation.status, "unchecked");
    assert.deepEqual(
        (await readdir(outDir)).sort(),
        canvasEntriesBefore,
        "Canvas preflight wrote files beside the FLA",
    );
    console.log(
        `PASS preflight_publish Canvas: type/status=${canvasPreflight.checks.documentType.status}; formats=${canvasPreflight.checks.publishFormats.status}; outputs=${canvasPreflight.checks.outputFiles.status}; compilation unchecked; no files written.`,
    );

    const unsavedCanvasName = await runValue(
        `(function(){fl.createDocument("htmlcanvas",550,400,24); var d=fl.getDocumentDOM(); fl.setActiveWindow(d); return d.name;})()`,
        "create unsaved Canvas document",
    );
    try {
        const unsavedCanvas = verifyTool(
            await preflightPublish({ document: unsavedCanvasName }),
            "preflight unsaved Canvas document",
        );
        assert.equal(unsavedCanvas.checks.saved.status, "fail");
        console.log("PASS preflight_publish unsaved Canvas: saved check failed as designed.");
    } finally {
        await closeUnsavedDocumentByName(runJsfl, unsavedCanvasName);
        await runValue(
            `(function () { var __docs = fl.documents || []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(savedPath)}) { fl.setActiveWindow(__docs[__i]); return true; } throw new Error("Saved smoke document not found"); })()`,
            "reactivate saved Canvas document",
        );
    }

    const unsavedName = await runValue(
        `(function(){fl.createDocument("timeline",550,400,24); var d=fl.getDocumentDOM(); fl.setActiveWindow(d); return d.name;})()`,
        "create unsaved AS3 document",
    );
    try {
        const unsaved = verifyTool(await preflightPublish({ document: unsavedName }), "preflight unsaved AS3 document");
        assert.equal(unsaved.checks.saved.status, "fail");
        console.log("PASS preflight_publish unsaved AS3: saved check failed as designed.");
    } finally {
        await closeUnsavedDocumentByName(runJsfl, unsavedName);
        await runValue(
            `(function () { var __docs = fl.documents || []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(savedPath)}) { fl.setActiveWindow(__docs[__i]); return true; } throw new Error("Saved smoke document not found"); })()`,
            "reactivate saved Canvas document after unsaved AS3 preflight",
        );
    }

    const as3Created = verifyTool(await openDocument({ type: "timeline" }), "create disposable AS3 document");
    assert.equal(as3Created.path, null, "new AS3 document unexpectedly has a saved path");
    assert.ok(as3Created.name, "open_document returned no AS3 document name");
    const as3Saved = verifyTool(
        await saveDocument({ document: as3Created.name, path: as3FlaPath }),
        "save disposable AS3 FLA",
    );
    as3SavedPath = as3Saved.path;
    assert.ok(as3SavedPath, "save_document returned no AS3 path");
    // Saving renames an untitled document to its FLA stem, so address it by the post-save name.
    const as3Name = await runValue(
        `(function () { var __docs = fl.documents || [], __matches = []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(as3SavedPath)}) __matches.push(__docs[__i]); if (__matches.length !== 1) throw new Error("Expected exactly one saved AS3 document"); return __matches[0].name; })()`,
        "locate saved disposable AS3 document",
    );
    assert.ok(as3Name, "saved AS3 document has no name");
    await runValue(
        `(function () { var __docs = fl.documents || []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(as3SavedPath)}) { fl.setActiveWindow(__docs[__i]); return true; } throw new Error("Disposable AS3 document not found"); })()`,
        "activate disposable AS3 document",
    );
    await runValue(
        `(function () { var __doc = fl.getDocumentDOM(); if (!__doc || __doc.pathURI !== ${JSON.stringify(as3SavedPath)}) throw new Error("Disposable AS3 document is not active"); var __timeline = __doc.getTimeline(); __timeline.insertFrames(1, true, 0); __timeline.currentLayer = 0; __timeline.currentFrame = 0; if (__doc.selectNone) __doc.selectNone(); __doc.addNewRectangle({ left: 40, top: 40, right: 120, bottom: 120 }, 0); if (__timeline.frameCount < 2) throw new Error("Could not create the 2-frame AS3 baseline timeline"); return true; })()`,
        "draw two-frame AS3 baseline content",
    );

    const as3EntriesBefore = (await readdir(outDir)).sort();
    const as3Preflight = verifyTool(await preflightPublish({ document: as3Name }), "preflight saved AS3 document");
    assert.ok(["pass", "fail", "unchecked"].includes(as3Preflight.checks.saved.status));
    assert.ok(["pass", "fail", "unchecked"].includes(as3Preflight.checks.compilation.status));
    assert.equal(as3Preflight.checks.compilation.status, "unchecked");
    assert.ok(Array.isArray(as3Preflight.checks.outputFiles.warnings));
    assert.deepEqual((await readdir(outDir)).sort(), as3EntriesBefore, "AS3 preflight wrote files beside the FLA");
    console.log(
        `PASS preflight_publish AS3: saved ${as3Preflight.checks.saved.status}; compilation unchecked; ${as3Preflight.checks.outputFiles.warnings.length} output warnings; no files written.`,
    );

    // Animate applies setActiveWindow after the Run returns, so reactivate before active-document captures.
    await runValue(
        `(function () { var __docs = fl.documents || []; for (var __i = 0; __i < __docs.length; __i++) if (__docs[__i].pathURI === ${JSON.stringify(as3SavedPath)}) { fl.setActiveWindow(__docs[__i]); return true; } throw new Error("Disposable AS3 document not found"); })()`,
        "reactivate disposable AS3 document before baseline capture",
    );
    const baselineRoot = join(
        homedir(),
        ".animate-mcp",
        "baselines",
        `doc-${createHash("sha256").update(as3SavedPath).digest("hex").slice(0, 24)}`,
    );
    const baselinePath = join(baselineRoot, baselineName);
    const savedBaseline = verifyTool(
        await visualRegression({ action: "save", name: baselineName, range: { start: 1, end: 2 } }),
        "save visual baseline",
    );
    assert.equal(savedBaseline.captures.length, 2);
    const same = verifyTool(
        await visualRegression({ action: "compare", name: baselineName, range: { start: 1, end: 2 } }),
        "compare identical baseline",
    );
    assert.equal(same.passed, true);
    const refused = await visualRegression({ action: "save", name: baselineName, range: { start: 1, end: 2 } });
    assert.equal(refused.isError, true);
    assert.match(message(refused), /already exists/);
    console.log(
        "PASS visual_regression: saved 2-frame baseline; identical compare passed; overwrite refusal enforced.",
    );

    await runValue(
        `(function(){var d=fl.getDocumentDOM(), t=d.getTimeline(); t.currentLayer=t.addNewLayer("visualChange","normal",true); t.currentFrame=0; d.selectNone(); d.addNewRectangle({left:220,top:40,right:330,bottom:160},0); return true;})()`,
        "add changed shape for baseline comparison",
    );
    const changed = verifyTool(
        await visualRegression({ action: "compare", name: baselineName, range: { start: 1, end: 2 } }),
        "compare changed baseline",
    );
    assert.equal(changed.passed, false);
    assert.ok(changed.frames.some((frame) => !frame.passed && frame.diff));
    assert.ok((await stat(changed.frames.find((frame) => frame.diff).diff)).size > 0);
    const overwritten = verifyTool(
        await visualRegression({ action: "save", name: baselineName, range: { start: 1, end: 2 }, overwrite: true }),
        "overwrite visual baseline",
    );
    assert.equal(overwritten.captures.length, 2);
    console.log(
        `PASS visual_regression: modified stage failed compare with diff PNG; overwrite:true replaced baseline at ${baselinePath}.`,
    );
} catch (error) {
    failure = error;
} finally {
    if (as3SavedPath) {
        try {
            await closeDocumentByPath(runJsfl, as3SavedPath);
        } catch (error) {
            failure = failure ? new AggregateError([failure, error], "Smoke and AS3 cleanup failed") : error;
        }
    }
    if (savedPath) {
        try {
            await closeDocumentByPath(runJsfl, savedPath);
        } catch (error) {
            failure = failure ? new AggregateError([failure, error], "Smoke and document cleanup failed") : error;
        }
    }
    for (const path of generatedPaths) {
        try {
            await unlink(path);
        } catch (error) {
            failure = failure ? new AggregateError([failure, error], "Smoke and capture cleanup failed") : error;
        }
    }
    try {
        const baselinesRoot = join(homedir(), ".animate-mcp", "baselines");
        for (const dir of await readdir(baselinesRoot).catch(() => [])) {
            await rm(join(baselinesRoot, dir, baselineName), { recursive: true, force: true });
            await rm(join(baselinesRoot, dir), { recursive: false }).catch(() => {});
        }
        await rm(join(homedir(), ".animate-mcp", "captures", basename(as3FlaPath, ".fla")), {
            recursive: true,
            force: true,
        });
    } catch (error) {
        failure = failure ? new AggregateError([failure, error], "Smoke and baseline cleanup failed") : error;
    }
    try {
        await rm(outDir, { recursive: true });
    } catch (error) {
        failure = failure ? new AggregateError([failure, error], "Smoke and temp cleanup failed") : error;
    }
}

if (failure) {
    throw failure;
}
console.log(`Verification tools smoke passed; disposable FLA ${flaPath} closed and temporary directory removed.`);

/** Checks that a tool response includes a PNG screenshot.
 * @param result Tool response.
 * @returns Whether a non-empty PNG image result exists.
 */
function resultHasScreenshot(result) {
    return result.content?.some((item) => item.type === "image" && item.mimeType === "image/png" && item.data);
}
