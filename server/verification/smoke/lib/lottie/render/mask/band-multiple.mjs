// @ts-check
// multiple mask band of the real-Animate Lottie smoke scenario (not in CI).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { createSavedHtmlCanvasDocument, whiteForeground } from "../../../smoke-lib.mjs";
import { CONTOUR_HELPERS_JS } from "../../movieclip/assertions-fixtures.mjs";
import { capturePublishedFrames } from "../../movieclip/assertions-runs.mjs";
import { assertTweenDocumentUnchanged, readLottieDocumentState } from "../../tween/assertions.mjs";
import { FRAME_RATE, HEIGHT, WIDTH } from "../fixtures.mjs";
import { requireToolSuccess, shapeItems } from "../harness.mjs";
import { renderAndCompare } from "../player.mjs";
import { MASK_JSFL_HELPERS, pathBounds, readbackRows, rowRectAt, sameRect, saveMaskDocument } from "./shared.mjs";

/**
 * @typedef {{ left: number, top: number, right: number, bottom: number }} Rect
 * @typedef {{ x: number, y: number }} Point
 * @typedef {[number, number]} PointPair
 * @typedef {{ a: number, b: number, c: number, d: number, tx: number, ty: number }} Matrix
 * @typedef {PointPair[]} Quad
 * @typedef {{ v: PointPair[] }} Path
 * @typedef {{ t: number, s: Path[], h?: number }} PathKey
 * @typedef {{ ty: string, ks: { a: 0, k: Path } | { a: 1, k: PathKey[] } }} ShapeItem
 * @typedef {{ inv: boolean, mode: string, pt: { a: 0, k: Path } | { a: 1, k: PathKey[] }, o: { k: number }, x: { k: number } }} LottieMask
 * @typedef {{ hasMask?: boolean, masksProperties: LottieMask[] }} LottieLayer
 * @typedef {{ layers: LottieLayer[] }} LottieAnimation
 * @typedef {{ diagnostics: Array<{ kind: string }>, frameCount: number, path: string, ok?: boolean, [key: string]: unknown }} ExportResult
 * @typedef {{ frames: Array<{ frame: number, metrics: unknown, status: string }> }} RenderResult
 * @typedef {(code: string, description: string) => Promise<unknown>} RunValue
 * @typedef {{
 *   runJsfl: (args: { code: string }) => Promise<unknown>,
 *   runValue: RunValue,
 *   runExportLottie: (args: { outputDir: string }) => Promise<unknown>,
 *   publishDocument: (args: { document: string }) => Promise<unknown>,
 *   browserMetadata: { browserPath: string, playerBytes: Uint8Array },
 *   outputDir: string,
 *   logPath: string,
 *   document?: { name: string, pathURI: string },
 *   maskDocuments: Array<{ name: string, pathURI: string }>,
 * }} MaskContext
 * @typedef {{ inside: PointPair, startOnly: PointPair, outside: PointPair }} InstanceProbes
 * @typedef {{ turn: { start: Quad, end: Quad }, probes: InstanceProbes }} InstancePoses
 * @typedef {{ enters: Point, clipped: Point }} MovingProbes
 * @typedef {{ start: Quad, end: Quad, probes: MovingProbes }} MovingPoses
 */

export const MASK_MULTIPLE_DOCUMENT_NAME = "lottie-mask-multiple-smoke";

/** Exported frames of the multiple-pair mask fixture. */
export const MASK_MULTIPLE_FRAMES = 2;

/**
 * One static mask stack per entry: a mask window over one masked raw rectangle. The first two are
 * independent pairs; the last two share the third mask layer (one mask over two masked layers).
 * Stack order is top to bottom in the document.
 * @type {{ maskName: string, maskedName: string, mask: Rect, masked: Rect, color: string }[]}
 */
export const MASK_MULTIPLE_STACK = [
    {
        maskName: "mask_a",
        maskedName: "masked_a",
        mask: { left: 40, top: 40, right: 180, bottom: 160 },
        masked: { left: 20, top: 20, right: 200, bottom: 180 },
        color: "#0000FF",
    },
    {
        maskName: "mask_b",
        maskedName: "masked_b",
        mask: { left: 220, top: 40, right: 360, bottom: 160 },
        masked: { left: 200, top: 20, right: 380, bottom: 180 },
        color: "#FF0000",
    },
    {
        maskName: "mask_c",
        maskedName: "masked_c1",
        mask: { left: 40, top: 220, right: 360, bottom: 340 },
        masked: { left: 20, top: 200, right: 200, bottom: 360 },
        color: "#00AA00",
    },
    {
        maskName: "mask_c",
        maskedName: "masked_c2",
        mask: { left: 40, top: 220, right: 360, bottom: 340 },
        masked: { left: 210, top: 200, right: 380, bottom: 360 },
        color: "#FF00FF",
    },
];

/**
 * One covered probe inside each mask window and one on the same masked shape outside the window.
 * The fill is the masked layer's solid color, which the published and lottie-web probes expect.
 * @type {{ label: string, fill: string, inside: Point, clipped: Point }[]}
 */
export const MASK_MULTIPLE_PROBES = [
    { label: "a", fill: "#0000FF", inside: { x: 80, y: 80 }, clipped: { x: 30, y: 30 } },
    { label: "b", fill: "#FF0000", inside: { x: 260, y: 80 }, clipped: { x: 370, y: 30 } },
    { label: "c1", fill: "#00AA00", inside: { x: 80, y: 280 }, clipped: { x: 30, y: 210 } },
    { label: "c2", fill: "#FF00FF", inside: { x: 300, y: 280 }, clipped: { x: 370, y: 210 } },
];

/**
 * Builds one disposable Canvas document with three mask stacks: two independent pairs and one mask
 * over two masked layers, all static. Every layer draws its one shape at frame 0.
 * @param {string} pathURI Exact disposable document URI.
 * @returns {string} JSFL expression that creates the fixture and returns its readback rows.
 */
export function buildMultipleMaskFixtureCode(pathURI) {
    // The document stack top to bottom: each mask layer once, directly above its masked layers.
    /** @type {{ name: string, type: string, rect: Rect, color: string }[]} */
    const topDown = [];
    for (const entry of MASK_MULTIPLE_STACK) {
        if (!topDown.some((layer) => layer.name === entry.maskName)) {
            topDown.push({ name: entry.maskName, type: "mask", rect: entry.mask, color: "#00FF00" });
        }
        topDown.push({ name: entry.maskedName, type: "normal", rect: entry.masked, color: entry.color });
    }
    // Layers are built bottom to top: each new layer is inserted above the previous one.
    const buildOrder = [...topDown].reverse();
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected multiple mask document");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        if (!fill || !stroke) throw new Error("Could not record toolbar styles");
        var originalFillStyle = fill.style, originalFillColor = fill.color, originalStrokeStyle = stroke.style;
        var timeline = doc.getTimeline(), operationError = null, restoreError = null;
${CONTOUR_HELPERS_JS}
${MASK_JSFL_HELPERS}
        var TAB = String.fromCharCode(9), LF = String.fromCharCode(10), FRAMES = ${MASK_MULTIPLE_FRAMES};
        var BUILD = ${JSON.stringify(buildOrder)};
        /** Extends one stage layer to the exported frame count.
         * @param layerName Layer name.
         * @returns Nothing.
         */
        function holdLayer(layerName) {
            var live = doc.getTimeline(), index = findLayer(layerName);
            var frames = live.layers[index].frames.length;
            live.currentLayer = index;
            if (frames < FRAMES) live.insertFrames(FRAMES - frames, false, 0);
        }
        /** Reads the post-restore fixture rows; the caller runs it after the toolbar restore.
         * @returns Tab-delimited layer, shape and document rows.
         */
        var readFixtureRows = function () {
            var stage = doc.getTimeline(), rows = [];
            for (var index = 0; index < stage.layers.length; index++) {
                var layer = stage.layers[index];
                var parentName = "";
                try {
                    parentName = layer.parentLayer ? String(layer.parentLayer.name) : "";
                } catch (parentError) {
                    parentName = "unreadable";
                }
                rows.push(["layer", index, layer.name, String(layer.layerType), parentName,
                    String(layer.frames.length)].join(TAB));
                var element = layer.frames[0] && layer.frames[0].elements ? layer.frames[0].elements[0] : null;
                var bounds = shapeBounds(layer.name, element);
                var contour = solidContour(element, layer.name);
                rows.push(["shape", layer.name, bounds.left, bounds.top, bounds.right, bounds.bottom,
                    edgeCount(contour, layer.name), String(contour.fill.style),
                    String(contour.fill.color)].join(TAB));
            }
            rows.push(["document", String(doc.backgroundColor), String(doc.width), String(doc.height)].join(TAB));
            return rows.join(LF);
        };
        try {
            doc.backgroundColor = "#FFFFFF";
            doc.width = ${WIDTH};
            doc.height = ${HEIGHT};
            doc.frameRate = ${FRAME_RATE};
            timeline.currentFrame = 0;
            timeline.currentLayer = 0;
            timeline.layers[0].name = BUILD[0].name;
            drawRect(BUILD[0].rect, BUILD[0].color);
            for (var buildIndex = 1; buildIndex < BUILD.length; buildIndex++) {
                var entry = BUILD[buildIndex], live = doc.getTimeline();
                live.currentLayer = findLayer(BUILD[buildIndex - 1].name);
                live.currentFrame = 0;
                live.addNewLayer(entry.name, entry.type, true);
                var addedIndex = findLayer(entry.name);
                if (addedIndex < 0) throw new Error("mask layer was not inserted: " + entry.name);
                live.currentLayer = addedIndex;
                live.currentFrame = 0;
                drawRect(entry.rect, entry.color);
            }
            // Animate does not mark the layer below a new mask as masked; set every masked layer here,
            // top down, because a layer only accepts "masked" when the layer above is a mask or masked layer.
            for (var markIndex = BUILD.length - 1; markIndex >= 0; markIndex--) {
                if (BUILD[markIndex].type !== "mask") {
                    timeline.layers[findLayer(BUILD[markIndex].name)].layerType = "masked";
                }
            }
            for (var holdIndex = 0; holdIndex < BUILD.length; holdIndex++) holdLayer(BUILD[holdIndex].name);
        } catch (error) {
            operationError = String(error);
        } finally {
            try {
                // setCustomFill/setCustomStroke act on the current selection (docs/animate-quirks.md).
                doc.selectNone();
                fill.style = originalFillStyle;
                fill.color = originalFillColor;
                stroke.style = originalStrokeStyle;
                doc.setCustomFill(fill);
                doc.setCustomStroke(stroke);
            } catch (error) {
                restoreError = String(error);
            }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        // Read back after the restore so a recolor from the toolbar restore is not missed.
        var result = readFixtureRows();
        // Keep a non-empty selection and a known current layer for the export-state comparison.
        timeline = doc.getTimeline();
        var selectionIndex = findLayer("masked_a");
        timeline.currentLayer = selectionIndex;
        timeline.currentFrame = 0;
        doc.selectNone();
        doc.selection = [timeline.layers[selectionIndex].frames[0].elements[0]];
        if (!doc.selection || doc.selection.length !== 1) {
            throw new Error("multiple mask fixture selection readback differs");
        }
        return result;
    })()`;
}

/**
 * Tells whether one point lies inside a rectangle (edges inclusive).
 * @param {Rect} rect Rectangle to test.
 * @param {Point} point Tested point.
 * @returns {boolean} True inside the rectangle.
 */
export function insideRect(rect, point) {
    return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

/**
 * Asserts the multiple-pair mask readback: layer order, types, parent stacks, frame count and every
 * drawn shape's bounds and fill, before any export spends a live run.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {void}
 */
export function assertMultipleMaskReadback(readback) {
    const rows = readbackRows(readback);
    const documentRow = rows("document")[0];
    assert.ok(documentRow, "the multiple mask fixture document reads back");
    assert.equal(documentRow[1]?.toUpperCase(), "#FFFFFF", "the fixture background reads back white");
    assert.equal(documentRow[2], String(WIDTH), "the fixture stage width reads back");
    assert.equal(documentRow[3], String(HEIGHT), "the fixture stage height reads back");
    const layers = rows("layer");
    assert.deepEqual(
        layers.map((row) => row[2]),
        ["mask_a", "masked_a", "mask_b", "masked_b", "mask_c", "masked_c1", "masked_c2"],
        "the fixture layers stack top to bottom",
    );
    /** @type {Record<string, string>} */
    const expectedParents = {
        mask_a: "",
        masked_a: "mask_a",
        mask_b: "",
        masked_b: "mask_b",
        mask_c: "",
        masked_c1: "mask_c",
        masked_c2: "mask_c",
    };
    /** @type {Record<string, string>} */
    const expectedTypes = {
        mask_a: "mask",
        masked_a: "masked",
        mask_b: "mask",
        masked_b: "masked",
        mask_c: "mask",
        masked_c1: "masked",
        masked_c2: "masked",
    };
    for (const layer of layers) {
        const name = layer[2];
        assert.equal(layer[3], expectedTypes[name], `${name} reads back its layer type`);
        assert.equal(layer[4], expectedParents[name], `${name} reads back its parent`);
        assert.equal(layer[5], String(MASK_MULTIPLE_FRAMES), `${name} holds every exported frame`);
    }
    for (const entry of [
        MASK_MULTIPLE_STACK[0],
        MASK_MULTIPLE_STACK[1],
        MASK_MULTIPLE_STACK[2],
        MASK_MULTIPLE_STACK[3],
    ]) {
        const maskRow = rows("shape").find((row) => row[1] === entry.maskName);
        const maskedRow = rows("shape").find((row) => row[1] === entry.maskedName);
        assert.ok(maskRow && maskedRow, `${entry.maskedName} and its mask read back`);
        assert.ok(
            sameRect(rowRectAt(maskRow, 2), entry.mask, 0.01),
            `${entry.maskName} bounds read back as ${JSON.stringify(rowRectAt(maskRow, 2))}`,
        );
        assert.equal(maskRow[6], "4", `${entry.maskName} is one closed rectangle`);
        assert.equal(maskRow[7], "solid", `${entry.maskName} fill is solid`);
        assert.ok(
            sameRect(rowRectAt(maskedRow, 2), entry.masked, 0.01),
            `${entry.maskedName} bounds read back as ${JSON.stringify(rowRectAt(maskedRow, 2))}`,
        );
        assert.equal(maskedRow[6], "4", `${entry.maskedName} is one closed rectangle`);
        assert.equal(maskedRow[7], "solid", `${entry.maskedName} fill is solid`);
        assert.equal(maskedRow[8]?.toLowerCase(), entry.color.toLowerCase(), `${entry.maskedName} keeps its fill`);
    }
}

/**
 * Pre-checks every pixel probe against the readback rectangles before a live capture is spent:
 * each inside probe must be covered by its mask and content, each clipped probe by content only.
 * @param {string} readback Tab-delimited fixture readback rows.
 * @returns {void}
 */
export function assertMultipleMaskProbes(readback) {
    const rows = readbackRows(readback);
    for (const probe of MASK_MULTIPLE_PROBES) {
        const entry = MASK_MULTIPLE_STACK.find((candidate) => candidate.maskedName === `masked_${probe.label}`);
        assert.ok(entry, `probe ${probe.label} names a fixture stack`);
        const maskRow = rows("shape").find((row) => row[1] === entry.maskName);
        const maskedRow = rows("shape").find((row) => row[1] === entry.maskedName);
        assert.ok(maskRow && maskedRow, `${entry.maskedName} has mask and content rows`);
        const maskRect = rowRectAt(maskRow, 2);
        const maskedRect = rowRectAt(maskedRow, 2);
        assert.ok(insideRect(maskRect, probe.inside), `probe ${probe.label} lies inside its mask window`);
        assert.ok(insideRect(maskedRect, probe.inside), `probe ${probe.label} lies on its masked shape`);
        assert.ok(insideRect(maskedRect, probe.clipped), `probe ${probe.label} clipped point lies on content`);
        assert.ok(!insideRect(maskRect, probe.clipped), `probe ${probe.label} clipped point leaves the window`);
    }
}

/**
 * Asserts one captured multiple-mask frame: every window shows its own color, and each masked shape
 * is clipped outside its window.
 * @param {import("pngjs").PNG} png Decoded PNG.
 * @param {string} label Capture label used in failures.
 * @returns {void}
 */
export function assertMultipleMaskFramePng(png, label) {
    const { rgb } = whiteForeground(png);
    /**
     * Reads one probe pixel.
     * @param {Point} point Probe point.
     * @returns {number[]} RGB triplet.
     */
    const at = (point) => {
        const offset = (png.width * point.y + point.x) * 3;
        return [rgb[offset], rgb[offset + 1], rgb[offset + 2]];
    };
    /**
     * Converts one hex color to an RGB triplet.
     * @param {string} hex Color like "#0000FF".
     * @returns {number[]} RGB triplet.
     */
    const rgbOf = (hex) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
    for (const probe of MASK_MULTIPLE_PROBES) {
        assert.deepEqual(at(probe.inside), rgbOf(probe.fill), `${label} covers probe ${probe.label}`);
        assert.deepEqual(at(probe.clipped), [255, 255, 255], `${label} clips probe ${probe.label}`);
    }
}

/**
 * Asserts the exported multiple-pair masks: one Lottie layer per masked shape, each carrying its
 * stack's static window (the two layers under mask_c share that window).
 * @param {LottieAnimation} animation Exported Lottie JSON.
 * @returns {void}
 */
export function assertMultipleMaskJson(animation) {
    assert.equal(animation.layers.length, 4, "one Lottie layer per masked shape");
    const expectedMasks = [
        MASK_MULTIPLE_STACK[0].mask,
        MASK_MULTIPLE_STACK[1].mask,
        MASK_MULTIPLE_STACK[2].mask,
        MASK_MULTIPLE_STACK[2].mask,
    ];
    for (const [index, layer] of animation.layers.entries()) {
        assert.equal(layer.hasMask, true, `layer ${index} carries hasMask`);
        const property = layer.masksProperties[0];
        assert.equal(property.pt.a, 0, `layer ${index} mask is static`);
        assert.ok(
            sameRect(pathBounds(property.pt.k), expectedMasks[index], 1),
            `layer ${index} mask matches its window`,
        );
        const content = /** @type {ShapeItem[]} */ (shapeItems(layer)).find((item) => item.ty === "sh");
        assert.ok(content, `layer ${index} keeps its contour`);
        const contentPath = content.ks.a === 0 ? content.ks.k : content.ks.k[0].s[0];
        assert.ok(
            sameRect(pathBounds(contentPath), MASK_MULTIPLE_STACK[index].masked, 1),
            `layer ${index} content matches its masked rectangle`,
        );
    }
}

/**
 * Builds one disposable Canvas document with two independent mask pairs and one mask over two
 * masked layers, asserts its readback and probes, exports it, checks the per-layer masks, publishes
 * it, and compares the published clip with lottie-web on every frame.
 * @param {MaskContext} ctx Shared scenario context.
 * @param {string} maskDir Mask section evidence directory.
 * @returns {Promise<void>} Resolves when the multiple-pair case is recorded.
 */
export async function runMaskMultipleCase(ctx, maskDir) {
    const { runJsfl, runValue, runExportLottie, publishDocument, browserMetadata, logPath } = ctx;
    const multipleDir = join(maskDir, "multiple");
    await Promise.all([
        mkdir(join(multipleDir, "lottie"), { recursive: true }),
        mkdir(join(multipleDir, "lottie-png"), { recursive: true }),
        mkdir(join(multipleDir, "difference-png"), { recursive: true }),
    ]);
    const document = await createSavedHtmlCanvasDocument(
        runJsfl,
        pathToFileURL(join(multipleDir, `${MASK_MULTIPLE_DOCUMENT_NAME}.fla`)).href,
    );
    ctx.maskDocuments.push(document);
    const readback = String(
        await runValue(buildMultipleMaskFixtureCode(document.pathURI), "create multiple stage mask fixture"),
    );
    await writeFile(join(multipleDir, "fixture-readback.tsv"), `${readback}\n`);
    assertMultipleMaskReadback(readback);
    assertMultipleMaskProbes(readback);
    await saveMaskDocument(runValue, document.pathURI);
    const stateBefore = await readLottieDocumentState(runValue, document.pathURI);
    /** @type {ExportResult} */
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: join(multipleDir, "lottie") }),
        "export_lottie multiple stage masks",
    );
    assert.equal(exported.frameCount, MASK_MULTIPLE_FRAMES, "the multiple mask fixture exports every frame");
    assert.ok(
        !exported.diagnostics.some(({ kind }) => kind === "mask"),
        `the supported mask stacks report no mask diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animationPath = exported.path;
    const animation = JSON.parse(await readFile(animationPath, "utf8"));
    assertMultipleMaskJson(animation);
    await assertTweenDocumentUnchanged(runValue, document.pathURI, stateBefore);
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas multiple mask movie",
    );
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const htmlPath = join(multipleDir, `${MASK_MULTIPLE_DOCUMENT_NAME}.html`);
    assert.ok(
        (await readFile(htmlPath).catch(() => null)) !== null,
        `publish wrote no HTML beside the FLA: ${htmlPath}`,
    );
    const capture = await capturePublishedFrames(
        htmlPath,
        multipleDir,
        browserMetadata.browserPath,
        { width: WIDTH, height: HEIGHT },
        { frameCount: MASK_MULTIPLE_FRAMES, frameRate: FRAME_RATE },
    );
    /** @type {RenderResult} */
    const renderResult = await renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir: multipleDir,
            renderedDir: join(multipleDir, "lottie-png"),
            differenceDir: join(multipleDir, "difference-png"),
            logPath,
            frameCount: MASK_MULTIPLE_FRAMES,
        },
    );
    for (const frame of [0, MASK_MULTIPLE_FRAMES - 1]) {
        assertMultipleMaskFramePng(
            PNG.sync.read(await readFile(capture.framePaths[frame])),
            `the published Canvas movie (frame ${frame})`,
        );
        assertMultipleMaskFramePng(
            PNG.sync.read(
                await readFile(join(multipleDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
            ),
            `the lottie-web render (frame ${frame})`,
        );
    }
    await writeFile(
        join(multipleDir, "summary.json"),
        `${JSON.stringify(
            {
                status: "pass",
                readback,
                animationPath,
                publishedHtml: htmlPath,
                frames: renderResult.frames.map(({ frame, metrics, status }) => ({ frame, status, metrics })),
            },
            null,
            2,
        )}\n`,
    );
    console.log(
        `Two independent masks and one mask over two masked layers read back, exported and compared on ${MASK_MULTIPLE_FRAMES} frames (${multipleDir}).`,
    );
}
