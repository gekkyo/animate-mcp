// The MovieClip comparison runs that publish and capture a Canvas document: tween size and edges.
import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";

import { renderLottieFrame, withLottiePlayer } from "../render/player.mjs";
import { createMovieClipEdgeFixture } from "./assertions-edge-fixture.mjs";
import {
    createMovieClipSizeFixture,
    EDGE_HEIGHT,
    MOVIECLIP_FRAME_COUNT,
    MOVIECLIP_FRAME_RATE,
    MOVIECLIP_HEIGHT,
    MOVIECLIP_WIDTH,
    readCreatejsSource,
} from "./assertions-fixtures.mjs";
import { EDGE_INNER_PITCH, measureBand, measureRegionColor, remapStart, sameCenter } from "./assertions-measure.mjs";

// Horizontal bands (row ranges) that hold each edges fixture case. `late` exposes the one-frame
// Graphic from stage frame 4, and `loop` holds the clip inside a three-frame Graphic whose own
// playhead starts at local frame 2: both probe where a nested clip's playhead begins (ticket 01).
// `move` moves the ancestor Graphic on a stage keyframe, which probes whether the playhead continues,
// and `anim` holds the clip in a Graphic whose own tween moves it every frame.
const EDGE_BANDS = {
    nested: { top: 25, bottom: 55 },
    recreate: { top: 105, bottom: 135 },
    late: { top: 195, bottom: 225 },
    loop: { top: 275, bottom: 305 },
    move: { top: 345, bottom: 375 },
    anim: { top: 405, bottom: 435 },
    // z-order, single-frame and play-once probes: `zf`/`zb` share the geometry, one with the clip in
    // front of the overlay and one behind it.
    zf: { top: 465, bottom: 495 },
    zb: { top: 525, bottom: 555 },
    single: { top: 585, bottom: 615 },
    once: { top: 645, bottom: 675 },
    // A seven-frame clip, a clip that vanishes at stage frame 4, and a clip whose bare stop() is a
    // Canvas no-op.
    long: { top: 705, bottom: 735 },
    gone: { top: 765, bottom: 795 },
    bare: { top: 825, bottom: 855 },
    // A clip under a mask layer: the export omits masked content.
    mask: { top: 885, bottom: 915 },
    // gotoAndPlay followed by stop(): Canvas stops, the AIR-measured export keeps playing.
    goto: { top: 945, bottom: 975 },
    // A MovieClip item swapped for another at a keyframe (no tween).
    swap: { top: 990, bottom: 1030 },
    // A three-frame Graphic on its own Classic span, exported from a mid-span range.
    gsub: { top: 1075, bottom: 1105 },
    // The same span rotating 0 -> 20 deg, exported from the same mid-span range.
    grot: { top: 1130, bottom: 1200 },
};

// The z-order bands' overlay covers this stage region, so a sample there separates the two orders.
const EDGE_Z_REGION = { left: 30, right: 130 };

/**
 * Measures the MovieClip tween row against the same span baked by an unsupported rotation mode.
 * @param options Size comparison settings.
 * @param options.document Saved disposable AS3 document.
 * @param options.outputDir Evidence directory.
 * @param options.runValue Fixture JSFL runner.
 * @param options.runExportLottie Lottie tool handler.
 * @param options.requireToolSuccess MCP success assertion.
 * @returns Sizes of the row (asset plus layer) and the baked layer.
 */
export async function runMovieClipTweenSizeComparison({
    document,
    outputDir,
    runValue,
    runExportLottie,
    requireToolSuccess,
}) {
    await createMovieClipSizeFixture(runValue, document.pathURI);
    // The toolbar restore after authoring leaves the document marked modified; save it before export.
    assert.equal(
        await runValue(saveDocumentCode(document.pathURI, "size"), "save MovieClip size fixture"),
        false,
        "saved MovieClip size fixture is no longer modified",
    );
    const lottieDir = join(outputDir, "tween-size-lottie");
    await mkdir(lottieDir, { recursive: true });
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir }),
        "export_lottie MovieClip tween size fixture",
    );
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    /**
     * Lists one layer's diagnostics as kind:reason.
     * @param layerName Exported layer name.
     * @returns Diagnostic tokens for that layer.
     */
    const reasons = (layerName) =>
        exported.diagnostics.filter(({ layer }) => layer === layerName).map(({ kind, reason }) => `${kind}:${reason}`);
    assert.deepEqual(reasons("size_row"), [], "the eligible MovieClip tween exports no bake diagnostic");
    const bakedReasons = reasons("size_baked");
    assert.ok(
        bakedReasons.length > 0 && bakedReasons.every((reason) => reason === "tween-baked:rotation-mode"),
        `the rotation-mode twin bakes every span frame: ${bakedReasons.join(",")}`,
    );
    /**
     * Measures the JSON bytes of one set of root layers plus the shared clip asset.
     * @param layers Root layers to include.
     * @param withAsset Whether to include the MovieClip's shared asset.
     * @returns Serialized byte count.
     */
    const sizeOf = (layers, withAsset) =>
        Buffer.byteLength(
            JSON.stringify({
                layers,
                assets: withAsset ? animation.assets.filter(({ id }) => id === "comp_mc_size") : [],
            }),
        );
    const rowLayers = animation.layers.filter(({ refId }) => refId === "comp_mc_size");
    const bakedLayers = animation.layers.filter(({ refId }) => !refId);
    assert.equal(rowLayers.length, 1, "the eligible tween exports one instance row");
    assert.equal(bakedLayers.length, 1, "the rotation-mode twin exports one baked shape layer");
    const rowBytes = sizeOf(rowLayers, true);
    const bakedBytes = sizeOf(bakedLayers, false);
    const result = {
        frames: 11,
        rowBytes,
        bakedBytes,
        ratio: rowBytes / bakedBytes,
        rowLayers: rowLayers.length,
        bakedLayers: bakedLayers.length,
    };
    await writeFile(join(outputDir, "tween-size.json"), `${JSON.stringify(result, null, 2)}\n`);
    return result;
}

/**
 * Captures the published Canvas movie at deterministic frames.
 * @param htmlPath Published HTML path.
 * @param outputDir Evidence directory for the captured PNGs.
 * @param browserPath Local Chrome executable.
 * @param expectedSize Expected canvas size, defaulting to the main MovieClip fixture's stage.
 * @param options Capture length and frame rate, defaulting to the MovieClip fixture's.
 * @param options.frameCount Frames to capture.
 * @param options.frameRate Published movie frame rate.
 * @returns Captured PNG paths and the canvas size.
 */
async function capturePublishedFrames(
    htmlPath,
    outputDir,
    browserPath,
    expectedSize = { width: MOVIECLIP_WIDTH, height: MOVIECLIP_HEIGHT },
    options = {},
) {
    const frameCount = options.frameCount ?? MOVIECLIP_FRAME_COUNT;
    const frameRate = options.frameRate ?? MOVIECLIP_FRAME_RATE;
    const createjs = await readCreatejsSource();
    const framesDir = join(outputDir, "published-png");
    await mkdir(framesDir, { recursive: true });
    const html = await readFile(htmlPath, "utf8");
    assert.match(html, /canvas/, "published HTML has no canvas container");
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: expectedSize.width, height: expectedSize.height },
            deviceScaleFactor: 1,
            serviceWorkers: "block",
        });
        await page.route("**/*", (route) => {
            const url = route.request().url();
            if (url.startsWith("https://code.createjs.com/")) {
                return route.fulfill({ status: 200, contentType: "application/javascript", body: createjs });
            }
            return url.startsWith("file:") || url.startsWith("data:")
                ? route.continue()
                : route.abort("blockedbyclient");
        });
        await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
        await page.waitForFunction(() => globalThis.stage && globalThis.exportRoot && globalThis.canvas, undefined, {
            timeout: 15000,
        });
        const size = await page.evaluate(() => ({
            width: globalThis.canvas.width,
            height: globalThis.canvas.height,
        }));
        assert.deepEqual(size, expectedSize, "published Canvas size differs from the fixture");
        // The published root and its MovieClips advance one frame per tick (ticket 01 probe).
        await page.evaluate(() => {
            const cjs = globalThis.createjs;
            cjs.Ticker.removeAllEventListeners("tick");
            cjs.Ticker.paused = true;
            globalThis.stage.tickOnUpdate = false;
            /** Resets one clip and every MovieClip below it.
             * @param clip Published MovieClip.
             * @returns Nothing.
             */
            const reset = (clip) => {
                clip.gotoAndPlay(0);
                clip._skipAdvance = false;
                for (const child of clip.children) {
                    if (child instanceof cjs.MovieClip) {
                        reset(child);
                    }
                }
            };
            reset(globalThis.exportRoot);
            globalThis.stage.update();
        });
        const framePaths = [];
        for (let step = 0; step < frameCount; step++) {
            if (step > 0) {
                await page.evaluate((delta) => {
                    globalThis.exportRoot._tick({ delta });
                    globalThis.stage.update();
                }, 1000 / frameRate);
            }
            const dataUrl = await page.evaluate(() => globalThis.canvas.toDataURL("image/png"));
            const framePath = join(framesDir, `frame-${String(step).padStart(2, "0")}.png`);
            await writeFile(framePath, Buffer.from(dataUrl.split(",")[1], "base64"));
            framePaths.push(framePath);
        }
        const scriptLogs = await page.evaluate(() => ({
            order: globalThis.__order || [],
            mirrorReached: globalThis.__mirrorReached || 0,
        }));
        return { framePaths, size, scriptLogs };
    } finally {
        await browser?.close();
    }
}

/**
 * Builds the JSFL that saves the active fixture document and returns its dirty flag.
 * @param pathURI Expected document URI.
 * @param label Fixture label for the error message ("size" or "smoke").
 * @returns JSFL expression that saves the document and reads its dirty flag.
 */
function saveDocumentCode(pathURI, label) {
    return `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected MovieClip ${label} document"); if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false"); return doc.isModified(); })()`;
}

/**
 * Exports the MovieClip edge fixtures and checks each against its published capture: the hoisted
 * nested clips match the published movie (including their playhead origin, ticket 01), and the
 * re-created clip keeps its playhead exactly as the export does.
 * @param options Document, tools and evidence paths for the comparison.
 * @param options.document Disposable Canvas document name and path URI.
 * @param options.outputDir Evidence directory for this comparison.
 * @param options.browserMetadata Player bytes, checksum and browser path.
 * @param options.runValue Runs JSFL and returns its result.
 * @param options.runExportLottie Calls export_lottie through the live entrance.
 * @param options.requireToolSuccess Asserts a successful tool response.
 * @param options.publishDocument Publishes the open document.
 * @param options.logPath Run log path.
 * @returns Readback rows, per-frame band centroids, the playhead-origin readings and the published HTML path.
 */
export async function runMovieClipEdgeComparison(options) {
    const { document, outputDir, browserMetadata, runValue, runExportLottie, requireToolSuccess, publishDocument } =
        options;
    const readback = await createMovieClipEdgeFixture(runValue, document.pathURI);
    // The animated ancestor's tween makes the export require a saved document; save the disposable
    // fixture (the publish output is already written) before exporting it.
    const saved = await runValue(
        `(function () {
            var doc = fl.getDocumentDOM();
            if (!doc || doc.pathURI !== ${JSON.stringify(document.pathURI)}) throw new Error("Unexpected MovieClip edges document");
            if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false");
            return doc.isModified();
        })()`,
        "save MovieClip edges fixture",
    );
    assert.equal(saved, false, "saved MovieClip edges fixture is no longer modified");
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas edges movie",
    );
    assert.equal(published.ok, true, "Canvas edges publish did not report ok:true");
    const stem = (document.pathURI.split("/").at(-1) ?? "").replace(/\.fla$/i, "");
    const htmlPath = join(outputDir, `${stem}.html`);
    assert.ok((await stat(htmlPath).catch(() => null))?.isFile(), `publish wrote no HTML beside the FLA: ${htmlPath}`);
    const lottieDir = join(outputDir, "lottie");
    await mkdir(lottieDir, { recursive: true });
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir }),
        "export_lottie MovieClip edges",
    );
    assert.equal(exported.frameCount, MOVIECLIP_FRAME_COUNT);
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    const capture = await capturePublishedFrames(htmlPath, outputDir, browserMetadata.browserPath, {
        width: MOVIECLIP_WIDTH,
        height: EDGE_HEIGHT,
    });
    const bands = Object.fromEntries(Object.keys(EDGE_BANDS).map((name) => [name, { published: [], lottie: [] }]));
    // The z-order probes need a colour, not a centroid: their overlay covers this region completely.
    const zColors = { zf: { published: [], lottie: [] }, zb: { published: [], lottie: [] } };
    await withLottiePlayer(animation, browserMetadata.playerBytes, browserMetadata.browserPath, async (page) => {
        for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
            const rendered = await renderLottieFrame(page, frame);
            await writeFile(
                join(outputDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(capture.framePaths[frame]));
            for (const [name, band] of Object.entries(EDGE_BANDS)) {
                bands[name].published.push(measureBand(expected, band.top, band.bottom));
                bands[name].lottie.push(measureBand(rendered, band.top, band.bottom));
            }
            for (const [name, band] of Object.entries({ zf: EDGE_BANDS.zf, zb: EDGE_BANDS.zb })) {
                const region = { top: band.top, bottom: band.bottom, ...EDGE_Z_REGION };
                zColors[name].published.push(measureRegionColor(expected, region));
                zColors[name].lottie.push(measureRegionColor(rendered, region));
            }
        }
    });
    /** Measures the horizontal spread of one band's centroids.
     * @param measurements Band measurements in frame order.
     * @param name Band name for the failure message.
     * @returns Difference between the largest and smallest centroid.
     */
    const spread = (measurements, name) => {
        const centers = measurements.map(({ area, cx }) => {
            assert.ok(area > 100, `${name} band has no ink on a compared frame`);
            return cx;
        });
        return Math.max(...centers) - Math.min(...centers);
    };
    // Nested: the published clip advances through its five inner frames and the hoisted row follows it.
    sameCenter(
        bands.nested.published[0].cx,
        bands.nested.lottie[0].cx,
        "nested clip frame 0 must draw the same inner frame in the published movie and the export",
    );
    assert.ok(spread(bands.nested.published, "nested published") >= 30, "published nested clip advances");
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.nested.published[frame].cx,
            bands.nested.lottie[frame].cx,
            `nested clip frame ${frame} must match the published movie`,
        );
    }
    // Re-created: the published movie keeps the clip's playhead across the keyframe, exactly as the
    // export does, so every compared frame matches.
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.recreate.published[frame].cx,
            bands.recreate.lottie[frame].cx,
            `re-created clip frame ${frame} must match the published movie`,
        );
    }
    /**
     * Finds the first stage frame a band shows its clip, asserting the frames before it stay empty.
     * @param measurements Band measurements in frame order.
     * @param name Band name for the failure message.
     * @returns The first visible stage frame.
     */
    const firstVisible = (measurements, name) => {
        const index = measurements.findIndex(({ area }) => area > 100);
        assert.notEqual(index, -1, `${name} band never shows its clip`);
        for (let before = 0; before < index; before++) {
            assert.ok(measurements[before].area < 1, `${name} shows no clip before stage frame ${index}`);
        }
        return index;
    };
    // Playhead-origin probe (ticket 01): a nested clip exposed from stage frame 4 starts on that frame
    // at inner frame 0, not at the ancestor Graphic's own position, and the hoisted row follows it.
    const lateFirst = firstVisible(bands.late.published, "late nested");
    assert.equal(lateFirst, 4, "the nested clip first appears on its exposure start frame");
    const lateOrigin = bands.late.published[lateFirst].cx;
    for (let frame = lateFirst; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        const inner = (frame - lateFirst) % 5;
        sameCenter(
            bands.late.published[frame].cx,
            lateOrigin + inner * EDGE_INNER_PITCH,
            `late nested clip frame ${frame} must show inner frame ${inner}`,
        );
        sameCenter(
            bands.late.lottie[frame].cx,
            bands.late.published[frame].cx,
            `late nested clip frame ${frame} must match the published movie`,
        );
    }
    // An ancestor Graphic moved on a stage keyframe: the published clip keeps its playhead, so the
    // second pose's rows continue the same appearance instead of restarting it.
    const moveOrigin = bands.move.published[0].cx;
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        const shifted = frame >= 4 ? 100 : 0;
        const inner = frame % 5;
        sameCenter(
            bands.move.published[frame].cx,
            moveOrigin + shifted + inner * EDGE_INNER_PITCH,
            `moved nested clip frame ${frame} must show inner frame ${inner} after the ${shifted}px move`,
        );
        sameCenter(
            bands.move.lottie[frame].cx,
            bands.move.published[frame].cx,
            `moved nested clip frame ${frame} must match the published movie`,
        );
    }
    // An animated ancestor: the clip keeps its own playhead while the tween moves it, so the hoisted
    // pose on every frame must follow the published movie.
    assert.ok(spread(bands.anim.published, "anim published") >= 100, "the animated ancestor moves the clip");
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.anim.lottie[frame].cx,
            bands.anim.published[frame].cx,
            `animated ancestor frame ${frame} must match the published movie`,
        );
    }
    /** Compares two measured region colours by their largest channel difference.
     * @param left First colour.
     * @param right Second colour.
     * @returns Largest absolute channel difference.
     */
    const colorError = (left, right) =>
        Math.max(Math.abs(left.red - right.red), Math.abs(left.green - right.green), Math.abs(left.blue - right.blue));
    /** Tells whether a region colour is neutral grey (no hue), within the given tolerance.
     * @param color Measured colour.
     * @param tolerance Allowed channel spread.
     * @returns True when the channels are within the tolerance of each other.
     */
    const isNeutral = (color, tolerance) =>
        Math.max(color.red, color.green, color.blue) - Math.min(color.red, color.green, color.blue) <= tolerance;
    // Z-order (a): with the clip on the ancestor's front layer it draws above the ancestor's other
    // content in both renders. With it behind, the export's single row still draws in front: the
    // published movie keeps the authoring order, so the two differ (measured limitation, below).
    // 6/255 covers the capture's cross-renderer rounding: the same fixture measures within 1 (run
    // 03-18-34) and a 3 px boundary tolerance in compareLottieFrames.
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        assert.ok(
            colorError(zColors.zf.published[frame], zColors.zf.lottie[frame]) <= 6,
            `clip in front of its ancestor's content must match at frame ${frame}: ` +
                `${JSON.stringify(zColors.zf.published[frame])} vs ${JSON.stringify(zColors.zf.lottie[frame])}`,
        );
        // A palette colour differs by at least 17 per channel in this region; the grey overlay by none.
        assert.ok(
            !isNeutral(zColors.zf.published[frame], 4),
            `clip in front must show the clip's colour at frame ${frame}: ` +
                JSON.stringify(zColors.zf.published[frame]),
        );
        // The #404040 overlay over white keeps every channel within 1, so 3 separates it from a hue.
        assert.ok(
            isNeutral(zColors.zb.published[frame], 3),
            `the published clip authored behind the overlay must be hidden at frame ${frame}: ` +
                JSON.stringify(zColors.zb.published[frame]),
        );
        // The two orders differ by roughly 25 per channel, far above the 3/255 capture noise.
        assert.ok(
            colorError(zColors.zb.published[frame], zColors.zb.lottie[frame]) >= 5,
            `a clip authored behind its ancestor's content still draws in front in the export at frame ` +
                `${frame} (known limitation): ${JSON.stringify(zColors.zb.published[frame])} vs ` +
                `${JSON.stringify(zColors.zb.lottie[frame])}`,
        );
    }
    // Playhead origin (b): a single-frame and a play-once ancestor both start the clip at inner frame 0
    // on its first visible stage frame and keep it advancing while it stays visible. The play-once
    // ancestor stops on its last frame at stage frame 3, which must not restart the clip.
    for (const [name, label] of [
        ["single", "single-frame ancestor"],
        ["once", "play-once ancestor"],
    ]) {
        const origin = bands[name].published[0].cx;
        assert.ok(spread(bands[name].published, `${name} published`) >= 30, `${label} lets the clip advance`);
        for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
            sameCenter(
                bands[name].published[frame].cx,
                origin + (frame % 5) * EDGE_INNER_PITCH,
                `${label} frame ${frame} must show inner frame ${frame % 5}`,
            );
            sameCenter(
                bands[name].lottie[frame].cx,
                bands[name].published[frame].cx,
                `${label} frame ${frame} must match the published movie`,
            );
        }
    }
    // A frame script's gotoAndPlay followed by stop(): the Canvas runtime's stop() only sets its paused
    // flag, so the published movie stops on the goto target, while the export follows the AIR-measured
    // rule that a goto's play state wins and keeps alternating. The script order itself is asserted
    // from the published window log below.
    // Measured in the published movie: the target's script runs inside the goto (S1,T,S2), and
    // gotoAndStop(1); play() keeps playing (frame 2 reached). AIR runs the target last and stays stopped.
    assert.deepEqual(
        capture.scriptLogs.order.slice(0, 3),
        ["S1", "T", "S2"],
        "the published goto must run the target script before the remaining source statements",
    );
    assert.ok(capture.scriptLogs.mirrorReached > 0, "the published gotoAndStop(1); play() must keep playing");
    const gotoPublished = bands.goto.published[0].cx;
    const gotoFirst = bands.goto.lottie[0].cx;
    assert.ok(
        bands.goto.published.every(({ area }) => area > 100),
        "Animate shows the goto-then-stop clip on every compared frame",
    );
    // A Canvas numeric goto is the zero-based inner index, so `gotoAndPlay(1)` lands on the same inner
    // frame in the published movie and the export (the first exported frame).
    sameCenter(gotoFirst, gotoPublished, "the numeric goto target must match the published inner frame");
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.goto.published[frame].cx,
            gotoPublished,
            `the published Canvas clip must stay on the goto target at frame ${frame}`,
        );
        sameCenter(
            bands.goto.lottie[frame].cx,
            gotoFirst + (frame % 2) * EDGE_INNER_PITCH,
            `the AIR-measured export must alternate two inner frames at frame ${frame}`,
        );
    }
    assert.ok(
        // The two window-logging probe clips use statements the simulator does not interpret.
        !exported.diagnostics.some(
            ({ kind, layer }) =>
                kind === "frame-script" &&
                !String(layer).startsWith("edge_mc_order") &&
                !String(layer).startsWith("edge_mc_mirror"),
        ),
        `the goto-then-stop script exports without a frame-script fallback: ${JSON.stringify(exported.diagnostics)}`,
    );
    assert.ok(
        // Guards the exclusion above: the window-logging probe must really fall back, not be silently skipped.
        exported.diagnostics.some(
            ({ kind, layer }) => kind === "frame-script" && String(layer).startsWith("edge_mc_order"),
        ),
        `the window-logging order probe reports a frame-script fallback: ${JSON.stringify(exported.diagnostics)}`,
    );
    // A mask ancestor: Animate's published movie renders the clipped clip, while the export omits every
    // mask/masked layer with a `mask` diagnostic (a documented limitation, measured here).
    assert.ok(
        bands.mask.published.some(({ area }) => area > 100),
        "Animate renders the masked clip",
    );
    assert.ok(
        bands.mask.lottie.every(({ area }) => area < 1),
        "the export omits the masked clip",
    );
    assert.ok(
        exported.diagnostics.some(({ kind }) => kind === "mask"),
        "the export reports the mask diagnostic for the masked layer",
    );
    // A seven-frame clip: the published capture advances past five inner frames and wraps at seven, and
    // the exported remap follows it.
    const longOrigin = bands.long.published[0].cx;
    assert.ok(
        spread(bands.long.published, "long published") >= 100,
        "the seven-frame clip advances past five inner frames",
    );
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.long.published[frame].cx,
            longOrigin + (frame % 7) * EDGE_INNER_PITCH,
            `seven-frame clip frame ${frame} must show inner frame ${frame % 7}`,
        );
        sameCenter(
            bands.long.lottie[frame].cx,
            bands.long.published[frame].cx,
            `seven-frame clip frame ${frame} must match the published movie`,
        );
    }
    // A three-frame Graphic on its own Classic span: the published playback and the export agree on
    // every frame (the Graphic restarts at its own keyframe's firstFrame).
    assert.ok(
        spread(bands.gsub.published, "gsub published") >= 30,
        "the pre-range Graphic band advances its inner frames",
    );
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.gsub.lottie[frame].cx,
            bands.gsub.published[frame].cx,
            `pre-range Graphic band frame ${frame} must match the published movie`,
        );
    }
    // The same Graphic span rotating 0 -> 20 deg: the exported row carries the published rotation on
    // every frame, so its centroid follows the published movie.
    assert.ok(
        spread(bands.grot.published, "grot published") >= 20,
        "the rotating pre-range Graphic band moves its pose",
    );
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.grot.lottie[frame].cx,
            bands.grot.published[frame].cx,
            `rotating pre-range Graphic band frame ${frame} must match the published movie`,
        );
    }
    assert.ok(
        !exported.diagnostics.some(({ layer }) => String(layer) === "edge_g_rot_layer"),
        `the rotating pre-range Graphic span exports a row, not a bake: ${JSON.stringify(exported.diagnostics)}`,
    );
    // A clip that vanishes at stage frame 4: both stop drawing it there and show nothing afterwards.
    for (let frame = 0; frame < 4; frame++) {
        assert.ok(bands.gone.published[frame].area > 100, `Animate shows the vanishing clip at frame ${frame}`);
        sameCenter(
            bands.gone.lottie[frame].cx,
            bands.gone.published[frame].cx,
            `vanishing clip frame ${frame} must match the published movie`,
        );
    }
    for (let frame = 4; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        assert.ok(bands.gone.published[frame].area < 1, `Animate hides the vanished clip at frame ${frame}`);
        assert.ok(bands.gone.lottie[frame].area < 1, `the export hides the vanished clip at frame ${frame}`);
    }
    // A bare stop(): the Canvas runtime resolves it to window.stop, so the published clip keeps looping
    // while the export follows Flash semantics and holds on the script frame (known divergence).
    const bareOrigin = bands.bare.published[0].cx;
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.bare.published[frame].cx,
            bareOrigin + (frame % 3) * EDGE_INNER_PITCH,
            `published bare stop frame ${frame} must keep looping`,
        );
        sameCenter(
            bands.bare.lottie[frame].cx,
            bareOrigin + Math.min(frame, 1) * EDGE_INNER_PITCH,
            `export bare stop frame ${frame} must hold inner frame 1`,
        );
    }
    // A clip inside a three-frame Graphic whose own playhead starts at local frame 2 first appears on
    // the first stage frame where that definition's frame actually holds it (stage frame 5, not the
    // exposure start 4), and each separate appearance restarts at inner frame 0.
    const loopFirst = firstVisible(bands.loop.published, "loop nested");
    assert.equal(loopFirst, 5, "the nested clip first appears where its ancestor's frame holds it");
    const loopVisible = bands.loop.published
        .map(({ area }, frame) => (area > 100 ? frame : null))
        .filter((frame) => frame !== null);
    assert.deepEqual(loopVisible, [5, 8, 11], "the three-frame ancestor shows the clip on its local frame 0 only");
    const loopOrigin = bands.loop.published[loopFirst].cx;
    for (const frame of loopVisible) {
        sameCenter(
            bands.loop.published[frame].cx,
            loopOrigin,
            `loop nested clip frame ${frame} must restart at inner frame 0`,
        );
        sameCenter(
            bands.loop.lottie[frame].cx,
            loopOrigin,
            `the export draws inner frame 0 at loop nested frame ${frame}`,
        );
    }
    // A range that starts inside a continuous appearance keeps counting from the appearance start:
    // exporting stage frames 4-11 must show inner 4 for the 5- and 7-frame clips exposed from frame 0.
    const midDir = join(outputDir, "mid-appearance");
    await Promise.all([
        mkdir(join(midDir, "lottie"), { recursive: true }),
        mkdir(join(midDir, "lottie-png"), { recursive: true }),
        mkdir(join(midDir, "difference-png"), { recursive: true }),
    ]);
    const midStartFrame = 5; // 1-based first exported frame: zero-based 4
    const midExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(midDir, "lottie"),
            startFrame: midStartFrame,
            endFrame: MOVIECLIP_FRAME_COUNT,
        }),
        "export_lottie mid-appearance range",
    );
    const midFrameCount = MOVIECLIP_FRAME_COUNT - midStartFrame + 1;
    assert.equal(midExport.frameCount, midFrameCount);
    const midAnimation = JSON.parse(await readFile(midExport.path, "utf8"));
    // Exported layer names are item names, so the probes read the remap starts themselves: a clip
    // whose appearance began before the range shows inner 4, one first exposed on the range start 0.
    const midRemaps = {
        mcStarts: midAnimation.layers.filter(({ refId }) => refId === "comp_edge_mc").map((layer) => remapStart(layer)),
        longStart: remapStart(midAnimation.layers.find(({ refId }) => refId === "comp_edge_mc_long")),
        graphicStart: remapStart(midAnimation.layers.find(({ refId }) => refId === "comp_edge_g_tween")),
        graphicRotStart: remapStart(midAnimation.layers.find(({ refId }) => refId === "comp_edge_g_rot")),
    };
    assert.ok(
        midRemaps.mcStarts.includes(4),
        `a clip whose appearance began at frame 0 shows inner 4 at stage frame 4: ${midRemaps.mcStarts.join(",")}`,
    );
    assert.ok(
        midRemaps.mcStarts.includes(0),
        `a clip first exposed on the range start shows inner 0: ${midRemaps.mcStarts.join(",")}`,
    );
    assert.equal(
        midRemaps.longStart,
        4,
        "the seven-frame clip counts from its appearance start, not from the range start",
    );
    assert.equal(
        midRemaps.graphicStart,
        1,
        "the Graphic counts the range offset once (span firstFrame 0 plus elapsed 4)",
    );
    assert.equal(
        midRemaps.graphicRotStart,
        1,
        "the rotating Graphic counts the range offset once and keeps the rotation",
    );
    // The edge fixture's render comparison is band-based (the authored z-order behind an overlay is a
    // measured divergence), so the mid-range probe compares the same bands frame by frame instead of
    // raw pixels: the clips' inner frames and poses must follow the published movie.
    const midBands = {
        nested: EDGE_BANDS.nested,
        recreate: EDGE_BANDS.recreate,
        late: EDGE_BANDS.late,
        long: EDGE_BANDS.long,
        gsub: EDGE_BANDS.gsub,
        grot: EDGE_BANDS.grot,
        // A span inside a nested symbol that began before the stage range: the Graphic's own 0-2
        // tween is at inner 4 when the range starts at stage frame 4, and its exported definition
        // keeps the full local span while the row picks the range-start playhead.
        anim: EDGE_BANDS.anim,
    };
    const midBandRows = Object.fromEntries(Object.keys(midBands).map((name) => [name, { published: [], lottie: [] }]));
    await withLottiePlayer(midAnimation, browserMetadata.playerBytes, browserMetadata.browserPath, async (page) => {
        for (let frame = 0; frame < midFrameCount; frame++) {
            const rendered = await renderLottieFrame(page, frame);
            await writeFile(
                join(midDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(capture.framePaths[midStartFrame - 1 + frame]));
            for (const [name, band] of Object.entries(midBands)) {
                const published = measureBand(expected, band.top, band.bottom);
                const lottie = measureBand(rendered, band.top, band.bottom);
                assert.ok(
                    published.area > 100 && lottie.area > 100,
                    `${name} band shows its clip at stage frame ${midStartFrame - 1 + frame}`,
                );
                sameCenter(
                    lottie.cx,
                    published.cx,
                    `${name} band at stage frame ${midStartFrame - 1 + frame} must match the published movie`,
                );
                midBandRows[name].published.push(published.cx);
                midBandRows[name].lottie.push(lottie.cx);
            }
        }
    });
    const midAppearance = {
        startFrame: midStartFrame,
        frames: midFrameCount,
        remaps: midRemaps,
        bands: midBandRows,
    };
    await writeFile(join(midDir, "summary.json"), `${JSON.stringify(midAppearance, null, 2)}\n`);
    // A MovieClip item swapped for another at a keyframe (no tween): the published playhead and the
    // export must agree on every frame, and the first frame after the swap records whether it
    // continued from the appearance start or restarted at the new item.
    const swapRow = readback
        .split("\n")
        .find((row) => row.startsWith("swap\t"))
        .split("\t")[1]
        .split(",");
    const [swapFromItem, swapToItem, swapKeyframe, swapTween] = swapRow;
    // The Graphic pre-range band's readback: one item, one Classic span, the exported range length.
    const gsubRow = readback
        .split("\n")
        .find((row) => row.startsWith("gsub\t"))
        .split("\t")[1]
        .split(",");
    assert.deepEqual(gsubRow.slice(0, 2), ["edge_g_tween", "motion"], "the Graphic pre-range band is a Classic span");
    assert.equal(Number(gsubRow[2]), MOVIECLIP_FRAME_COUNT, "the Graphic pre-range layer holds the whole range");
    // The rotating Graphic band's readback: the same span with an authored 20 deg end pose.
    const grotRow = readback
        .split("\n")
        .find((row) => row.startsWith("grot\t"))
        .split("\t")[1]
        .split(",");
    assert.deepEqual(grotRow.slice(0, 2), ["edge_g_rot", "motion"], "the rotating Graphic band is a Classic span");
    assert.ok(
        Math.abs(Number(grotRow[2]) - 20) <= 0.01,
        `the rotating Graphic band's end pose reads back: ${grotRow[2]}`,
    );
    assert.equal(Number(grotRow[3]), MOVIECLIP_FRAME_COUNT, "the rotating Graphic layer holds the whole range");
    assert.equal(swapFromItem, "edge_mc_walk", "the swap band starts on its first clip item");
    assert.equal(swapToItem, "edge_mc_run", "the keyframe swaps to the second clip item");
    assert.equal(swapKeyframe, "4", "the swap sits on its keyframe");
    assert.equal(swapTween, "none", "the swap band has no tween");
    for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
        sameCenter(
            bands.swap.lottie[frame].cx,
            bands.swap.published[frame].cx,
            `swap band frame ${frame} must match the published movie`,
        );
    }
    const swapProbe = {
        from: swapFromItem,
        to: swapToItem,
        keyframe: Number(swapKeyframe),
        publishedInnerAtKeyframe: Math.round(
            (bands.swap.published[Number(swapKeyframe)].cx - bands.swap.published[0].cx) / EDGE_INNER_PITCH,
        ),
    };
    const summary = {
        readback,
        // Ticket 01 playhead-origin readings: the first stage frame each nested clip is visible, and
        // the inner frame it starts on there.
        origin: {
            late: { firstVisibleStageFrame: lateFirst, innerFrame: 0 },
            loop: {
                firstVisibleStageFrame: loopFirst,
                visibleStageFrames: loopVisible,
                innerFrameAtEachAppearance: 0,
            },
            move: { firstVisibleStageFrame: 0, movedAtStageFrame: 4, shiftPixels: 100 },
            anim: { ancestorTweenPixels: 60, ancestorFrames: 3 },
            // Earlier-open probes: a clip past five inner frames, one vanishing mid-range, and one whose
            // bare stop() the Canvas runtime ignores.
            long: { innerFrames: 7, wrapsAtStageFrame: 7 },
            gone: { lastVisibleStageFrame: 3 },
            bare: { publishedLoops: true, exportHoldsInnerFrame: 1 },
            goto: { publishedStopsOnGotoTarget: true, exportKeepsAirGotoState: true },
            mask: { publishedRenders: true, exportOmits: true, diagnostic: "mask" },
        },
        // Z-order probe readings: the mean region colour with the clip in front and behind.
        zOrder: zColors,
        swapProbe,
        bands: Object.fromEntries(
            Object.entries(bands).map(([name, { published: expected, lottie }]) => [
                name,
                { published: expected.map(({ cx }) => cx), lottie: lottie.map(({ cx }) => cx) },
            ]),
        ),
        midAppearance,
    };
    await writeFile(join(outputDir, "edges-comparison.json"), `${JSON.stringify(summary, null, 2)}\n`);
    return {
        htmlPath,
        readback,
        bands: summary.bands,
        origin: summary.origin,
        midAppearance,
        swapProbe: summary.swapProbe,
        animationPath: exported.path,
    };
}

export { capturePublishedFrames, saveDocumentCode };
