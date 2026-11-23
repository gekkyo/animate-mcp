// The MovieClip switch and main-fixture comparisons against the rendered Lottie frames.
import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";

import { renderLottieFrame, withLottiePlayer } from "../render/player.mjs";
import { buildTweenRecord, measureInk } from "../tween/assertions.mjs";
import {
    createMovieClipFixture,
    createMovieClipSwitchFixture,
    MOVIECLIP_FRAME_COUNT,
    MOVIECLIP_FRAME_RATE,
    MOVIECLIP_TWEEN_BANDS,
    SWITCH_BANDS,
    SWITCH_FRAME_COUNT,
    SWITCH_HEIGHT,
    SWITCH_RANGE_END,
    SWITCH_RANGE_START,
    SWITCH_WIDTH,
} from "./assertions-fixtures.mjs";
import { EDGE_INNER_PITCH, measureBand, remapStart, sameCenter } from "./assertions-measure.mjs";
import { capturePublishedFrames, saveDocumentCode } from "./assertions-runs.mjs";

/**
 * Exports the behavior-switch fixture from its switch frame and compares it with the published
 * capture: both switch bands must keep counting their playhead from the appearance start (a same-item
 * Graphic -> MovieClip write and an item swap), and a single-frame band records whether Graphic
 * playback settings apply to a MovieClip item.
 * @param options Document, tools and evidence paths for the comparison.
 * @param options.document Disposable Canvas document name and path URI.
 * @param options.outputDir Evidence directory for this comparison.
 * @param options.browserMetadata Player bytes, checksum and browser path.
 * @param options.runValue Runs JSFL and returns its result.
 * @param options.runExportLottie Calls export_lottie through the live entrance.
 * @param options.requireToolSuccess Asserts a successful tool response.
 * @param options.publishDocument Publishes the open document.
 * @param options.renderAndCompare Renders Lottie frames and compares them to the reference images.
 * @param options.logPath Run log path.
 * @returns Readback rows, band centroids, the exported remap starts and the published HTML path.
 */
export async function runMovieClipSwitchComparison(options) {
    const { document, outputDir, browserMetadata, runValue, runExportLottie, requireToolSuccess, publishDocument } =
        options;
    // The switch span needs a saved document, like the other Canvas fixtures.
    const readback = await createMovieClipSwitchFixture(runValue, document.pathURI);
    await writeFile(join(outputDir, "fixture-readback.tsv"), `${readback}\n`);
    const swapRow = readback
        .split("\n")
        .find((row) => row.startsWith("swap\t"))
        .split("\t")[1]
        .split(",");
    const [
        swapPrefixName,
        swapPrefixType,
        swapClipName,
        swapClipItemType,
        swapClipTypeAfter,
        swapStart,
        swapTween,
        swapFirstFrame,
        swapLoop,
    ] = swapRow;
    assert.equal(swapPrefixName, "g_switch", "the prefix holds the Graphic item");
    assert.equal(swapPrefixType, "graphic", "the Graphic prefix reports Graphic behavior");
    assert.equal(swapClipName, "mc_switch", "the keyframe holds the MovieClip item");
    assert.equal(swapClipItemType, "movie clip", "the runtime class of the switched item is a MovieClip");
    assert.equal(swapStart, "5", "the switch is on the tween keyframe");
    assert.equal(swapTween, "motion", "the switch sits on a Classic tween span");
    const symbolRow = readback
        .split("\n")
        .find((row) => row.startsWith("symbol\t"))
        .split("\t")[1]
        .split(",");
    const [
        symbolItem,
        symbolBefore,
        symbolAfter,
        symbolKeyType,
        symbolPrefixType,
        symbolPrefixStart,
        symbolKeyStart,
        symbolTweenType,
    ] = symbolRow;
    assert.equal(symbolItem, "mc_symbol", "one item holds both the prefix and the keyframe");
    assert.equal(symbolBefore, "movie clip", "the item reports MovieClip behavior before the write");
    assert.equal(symbolAfter, "graphic", "the prefix behavior write is accepted (same item, Graphic)");
    assert.equal(symbolPrefixType, "graphic", "the prefix frames keep the written Graphic behavior");
    assert.equal(symbolKeyType, "movie clip", "the keyframe returns the same item to MovieClip behavior");
    assert.equal(symbolPrefixStart, "0", "the Graphic behavior covers the prefix from frame 0");
    assert.equal(symbolKeyStart, "5", "the MovieClip behavior starts on the tween keyframe");
    assert.equal(symbolTweenType, "motion", "the switch keyframe sits on a Classic tween");
    const singleRow = readback
        .split("\n")
        .find((row) => row.startsWith("single\t"))
        .split("\t")[1]
        .split(",");
    const [singleItem, singleSymbolType, singleLoop, singleFirstFrame, singleWriteError] = singleRow;
    assert.equal(singleItem, "mc_single", "the single-frame band holds its MovieClip item");
    assert.equal(singleSymbolType, "graphic", "the Graphic behavior write is accepted for the single band");
    assert.ok(
        (singleLoop === "single frame" || singleLoop === "undefined") &&
            (singleFirstFrame === "1" || singleFirstFrame === "undefined"),
        `the single-frame write readback is measured, not assumed: loop=${singleLoop} firstFrame=${singleFirstFrame} ` +
            `${singleWriteError}`,
    );
    assert.equal(
        await runValue(saveDocumentCode(document.pathURI, "switch"), "save MovieClip switch fixture"),
        false,
        "saved MovieClip switch fixture is no longer modified",
    );
    // Read the saved document back: the same item/behavior/playback must still be there before publish.
    const savedSingle = String(
        await runValue(
            `(function () {
                var doc = fl.getDocumentDOM();
                if (!doc || doc.pathURI !== ${JSON.stringify(document.pathURI)}) throw new Error("Unexpected switch document");
                var timeline = doc.getTimeline();
                for (var index = 0; index < timeline.layers.length; index++) {
                    if (timeline.layers[index].name !== "mc_layer_switch_single") continue;
                    var frame = timeline.layers[index].frames[0];
                    var element = frame && frame.elements && frame.elements[0];
                    if (!element) throw new Error("Single band lost its element");
                    return [element.libraryItem.name, String(element.symbolType), String(element.loop),
                        String(element.firstFrame)].join("\t");
                }
                throw new Error("Single band layer missing");
            })()`,
            "read saved single-frame band",
        ),
    );
    assert.deepEqual(
        savedSingle.split("\t"),
        ["mc_single", singleSymbolType, singleLoop, singleFirstFrame],
        "the saved document keeps the single-frame band readback",
    );
    const published = requireToolSuccess(
        await publishDocument({ document: document.name }),
        "publish Canvas switch movie",
    );
    assert.equal(published.ok, true, "Canvas switch publish did not report ok:true");
    const stem = (document.pathURI.split("/").at(-1) ?? "").replace(/\.fla$/i, "");
    const htmlPath = join(outputDir, `${stem}.html`);
    assert.ok((await stat(htmlPath).catch(() => null))?.isFile(), `publish wrote no HTML beside the FLA: ${htmlPath}`);
    const lottieDir = join(outputDir, "lottie");
    await mkdir(lottieDir, { recursive: true });
    await mkdir(join(outputDir, "lottie-png"), { recursive: true });
    await mkdir(join(outputDir, "difference-png"), { recursive: true });
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir, startFrame: SWITCH_RANGE_START, endFrame: SWITCH_RANGE_END }),
        "export_lottie MovieClip switch fixture",
    );
    const exportedFrames = SWITCH_RANGE_END - SWITCH_RANGE_START + 1;
    assert.equal(exported.frameCount, exportedFrames);
    assert.ok(
        !exported.diagnostics.some(({ layer }) => String(layer).startsWith("mc_layer_switch")),
        `the switch layers export without a bake diagnostic: ${JSON.stringify(exported.diagnostics)}`,
    );
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    const capture = await capturePublishedFrames(htmlPath, outputDir, browserMetadata.browserPath, {
        width: SWITCH_WIDTH,
        height: SWITCH_HEIGHT,
    });
    // The export starts at the switch, so exported frame 0 is published stage frame 5.
    const firstStageFrame = SWITCH_RANGE_START - 1;
    const renderResult = await options.renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths.slice(firstStageFrame),
        {
            outputDir,
            renderedDir: join(outputDir, "lottie-png"),
            differenceDir: join(outputDir, "difference-png"),
            logPath: options.logPath,
            frameCount: exportedFrames,
        },
    );
    /**
     * Reads the remap start of the root layer referencing one precomp.
     * @param refId Precomp asset id.
     * @returns Local frame, or null when no layer references it.
     */
    const remapStartOf = (refId) => remapStart(animation.layers.find(({ refId: id }) => id === refId));
    /**
     * Measures the published band on every stage frame and the rendered band on the exported frames.
     * @param band Band rows.
     * @returns Published and Lottie measurements, aligned on the exported frames.
     */
    const measureSwitchBand = async (band) => {
        const publishedMeasurements = [];
        for (let stageFrame = 0; stageFrame < SWITCH_FRAME_COUNT; stageFrame++) {
            const png = PNG.sync.read(await readFile(capture.framePaths[stageFrame]));
            publishedMeasurements.push(measureBand(png, band.top, band.bottom));
        }
        const lottieMeasurements = [];
        for (let frame = 0; frame < exportedFrames; frame++) {
            const png = PNG.sync.read(
                await readFile(join(outputDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
            );
            lottieMeasurements.push(measureBand(png, band.top, band.bottom));
        }
        return { published: publishedMeasurements, lottie: lottieMeasurements };
    };
    const swapBand = await measureSwitchBand(SWITCH_BANDS.swap);
    const symbolBand = await measureSwitchBand(SWITCH_BANDS.symbol);
    /**
     * Reads the inner frame a band shows on one stage frame, relative to stage frame 0.
     * @param measurements Published band measurements.
     * @param stageFrame Zero-based stage frame.
     * @returns Inner frame index.
     */
    const innerFrameAt = (measurements, stageFrame) =>
        Math.round((measurements[stageFrame].cx - measurements[0].cx) / EDGE_INNER_PITCH);
    // (a) The item swap: the published clip continues the playhead from the appearance start instead
    // of restarting at the switch, and the export's remap starts on the same inner frame.
    assert.ok(
        swapBand.published.every(({ area }) => area > 100),
        "the published switch clip draws on every frame",
    );
    const swapInnerAtSwitch = innerFrameAt(swapBand.published, firstStageFrame);
    assert.equal(
        swapInnerAtSwitch,
        firstStageFrame % 3,
        "the published clip continues from its appearance start at the switch keyframe",
    );
    assert.equal(
        remapStartOf("comp_mc_switch"),
        swapInnerAtSwitch,
        "the exported MovieClip keeps the playhead a Graphic prefix already advanced",
    );
    for (let frame = 0; frame < exportedFrames; frame++) {
        sameCenter(
            swapBand.lottie[frame].cx,
            swapBand.published[firstStageFrame + frame].cx,
            `switch clip exported frame ${frame} must match the published movie`,
        );
    }
    // (b) The per-frame symbolType write: the published movie ignores it, so the clip keeps the item's
    // MovieClip playback, and the export must show the same inner frame the published movie does.
    const symbolInnerAtSwitch = innerFrameAt(symbolBand.published, firstStageFrame);
    assert.equal(
        symbolInnerAtSwitch,
        firstStageFrame % 3,
        "the published MovieClip ignores the per-instance behavior write and keeps ticking",
    );
    assert.equal(
        remapStartOf("comp_mc_symbol"),
        symbolInnerAtSwitch,
        "the exported clip must follow the item behavior the published movie plays",
    );
    for (let frame = 0; frame < exportedFrames; frame++) {
        sameCenter(
            symbolBand.lottie[frame].cx,
            symbolBand.published[firstStageFrame + frame].cx,
            `symbolType clip exported frame ${frame} must match the published movie`,
        );
    }
    // (c) The single-frame band lives on the prefix frames before the switch, so the whole timeline is
    // exported. The published prefix either holds inner 1 (Graphic playback applies) or ticks the
    // item's MovieClip; the export must show the same thing.
    const fullDir = join(outputDir, "full");
    await Promise.all([
        mkdir(join(fullDir, "lottie"), { recursive: true }),
        mkdir(join(fullDir, "lottie-png"), { recursive: true }),
    ]);
    const fullExport = requireToolSuccess(
        await runExportLottie({ outputDir: join(fullDir, "lottie") }),
        "export_lottie switch fixture full range",
    );
    assert.equal(fullExport.frameCount, SWITCH_FRAME_COUNT);
    const fullAnimation = JSON.parse(await readFile(fullExport.path, "utf8"));
    const singlePrefixFrames = SWITCH_RANGE_START - 1;
    const singlePublished = [];
    const singleLottie = [];
    await withLottiePlayer(fullAnimation, browserMetadata.playerBytes, browserMetadata.browserPath, async (page) => {
        for (let frame = 0; frame < singlePrefixFrames; frame++) {
            const rendered = await renderLottieFrame(page, frame);
            await writeFile(
                join(fullDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(capture.framePaths[frame]));
            singlePublished.push(measureBand(expected, SWITCH_BANDS.single.top, SWITCH_BANDS.single.bottom));
            singleLottie.push(measureBand(rendered, SWITCH_BANDS.single.top, SWITCH_BANDS.single.bottom));
        }
    });
    const singleProbe = {
        readback: {
            symbolType: singleSymbolType,
            loop: singleLoop,
            firstFrame: singleFirstFrame,
            writeError: singleWriteError,
        },
        published: singlePublished.map(({ cx }) => cx),
        lottie: singleLottie.map(({ cx }) => cx),
        publishedStatic:
            Math.max(...singlePublished.map(({ cx }) => cx)) - Math.min(...singlePublished.map(({ cx }) => cx)) < 5,
    };
    await writeFile(join(fullDir, "single-probe.json"), `${JSON.stringify(singleProbe, null, 2)}\n`);
    for (let frame = 0; frame < singlePrefixFrames; frame++) {
        sameCenter(
            singleLottie[frame].cx,
            singlePublished[frame].cx,
            `single-frame band frame ${frame} must match the published movie`,
        );
    }
    const summary = {
        readback,
        range: { startFrame: SWITCH_RANGE_START, endFrame: SWITCH_RANGE_END, firstStageFrame },
        symbolTypeWrite: {
            before: symbolBefore,
            after: symbolAfter,
            prefixReadback: symbolPrefixType,
            accepted: symbolPrefixType === "graphic",
        },
        swapReadback: {
            prefixSymbolType: swapPrefixType,
            itemType: swapClipItemType,
            symbolTypeAfterSpan: swapClipTypeAfter,
            firstFrame: swapFirstFrame,
            loop: swapLoop,
        },
        remapStarts: { swap: remapStartOf("comp_mc_switch"), symbol: remapStartOf("comp_mc_symbol") },
        singleProbe,
        publishedInnerAtSwitch: { swap: swapInnerAtSwitch, symbol: symbolInnerAtSwitch },
        bands: {
            swap: {
                published: swapBand.published.map(({ cx }) => cx),
                lottie: swapBand.lottie.map(({ cx }) => cx),
            },
            symbol: {
                published: symbolBand.published.map(({ cx }) => cx),
                lottie: symbolBand.lottie.map(({ cx }) => cx),
            },
        },
        frames: renderResult.frames,
    };
    await writeFile(join(outputDir, "switch-comparison.json"), `${JSON.stringify(summary, null, 2)}\n`);
    return {
        htmlPath,
        readback,
        symbolTypeWrite: summary.symbolTypeWrite,
        publishedInnerAtSwitch: summary.publishedInnerAtSwitch,
        singleProbe: summary.singleProbe,
        bands: summary.bands,
        animationPath: exported.path,
    };
}

/**
 * Exports the fixture, captures its published movie and compares both against lottie-web.
 * @param options Document, tools and evidence paths for the comparison.
 * @param options.document Disposable Canvas document name and path URI.
 * @param options.outputDir Evidence directory for this comparison.
 * @param options.browserMetadata Player bytes, checksum and browser path.
 * @param options.runValue Runs JSFL and returns its result.
 * @param options.runExportLottie Calls export_lottie through the live entrance.
 * @param options.requireToolSuccess Asserts a successful tool response.
 * @param options.publishDocument Publishes the open document.
 * @param options.renderAndCompare Renders Lottie frames and compares them to the reference images.
 * @param options.logPath Run log path.
 * @returns Comparison result, captured frames and the published HTML path.
 */
export async function runMovieClipComparison(options) {
    const { document, outputDir, browserMetadata, runValue, runExportLottie, requireToolSuccess, publishDocument } =
        options;
    await createMovieClipFixture(runValue, document.pathURI);
    // The Classic tween spans need a saved document; publish also reads the saved fixture.
    assert.equal(
        await runValue(saveDocumentCode(document.pathURI, "smoke"), "save MovieClip fixture"),
        false,
        "saved MovieClip fixture is no longer modified",
    );
    const published = requireToolSuccess(await publishDocument({ document: document.name }), "publish Canvas movie");
    assert.equal(published.ok, true, "Canvas publish did not report ok:true");
    const stem = (document.pathURI.split("/").at(-1) ?? "").replace(/\.fla$/i, "");
    const htmlPath = join(outputDir, `${stem}.html`);
    assert.ok((await stat(htmlPath).catch(() => null))?.isFile(), `publish wrote no HTML beside the FLA: ${htmlPath}`);
    const lottieDir = join(outputDir, "lottie");
    await mkdir(lottieDir, { recursive: true });
    const exported = requireToolSuccess(
        await runExportLottie({ outputDir: lottieDir }),
        "export_lottie MovieClip fixture",
    );
    assert.equal(exported.frameCount, MOVIECLIP_FRAME_COUNT);
    const animation = JSON.parse(await readFile(exported.path, "utf8"));
    // The added cases must exercise what the pixel comparison assumes: the wrap Graphic's and the
    // label jumps' playheads are visible in the exported time remaps.
    /**
     * Reads one layer's time-remap keys as local frame numbers.
     * @param layer Exported precomp layer, or undefined.
     * @returns Frame-pair keys, or null for a static remap.
     */
    const remapFrames = (layer) => {
        const keys = layer?.tm?.k;
        return Array.isArray(keys) ? keys.map(({ t, s }) => [t, Math.round(s[0] * MOVIECLIP_FRAME_RATE)]) : null;
    };
    const wrapLayer = animation.layers.find((layer) => layer.refId === "comp_g_wrap");
    assert.equal(wrapLayer?.ip, 8, "the partially exposed Graphic starts at stage frame 8");
    assert.deepEqual(
        remapFrames(wrapLayer),
        [
            [0, 0],
            [8, 0],
            [10, 2],
            [11, 0],
        ],
        "the partially exposed Graphic wraps from inner frame 2 back to 0",
    );
    assert.deepEqual(
        remapFrames(animation.layers.find((layer) => layer.refId === "comp_mc_goto_play"))?.slice(0, 4),
        [
            [0, 3],
            [1, 4],
            [2, 3],
            [3, 4],
        ],
        "gotoAndPlay(label) jumps to inner frame 3 and keeps playing",
    );
    // A held playhead exports as a static remap value, not a key list.
    const gotoStop = animation.layers.find((layer) => layer.refId === "comp_mc_goto_stop");
    assert.equal(
        Array.isArray(gotoStop?.tm?.k) ? null : Math.round(gotoStop?.tm?.k * MOVIECLIP_FRAME_RATE),
        3,
        "gotoAndStop(label) holds inner frame 3",
    );
    const capture = await capturePublishedFrames(htmlPath, outputDir, browserMetadata.browserPath);
    const renderResult = await options.renderAndCompare(
        animation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths,
        {
            outputDir,
            renderedDir: join(outputDir, "lottie-png"),
            differenceDir: join(outputDir, "difference-png"),
            logPath: options.logPath,
            frameCount: MOVIECLIP_FRAME_COUNT,
        },
    );
    // The tween bands: measured in the published capture and the lottie render of the same band, so a
    // tween-keyframe restart or a wrong G pose shows as px, scale or rotation error.
    const tweenLayers = animation.layers.filter(({ refId }) => String(refId).startsWith("comp_mc_tween_"));
    assert.equal(tweenLayers.length, 4, "three tween bands plus the z-under band export as instance rows");
    for (const layer of tweenLayers) {
        assert.equal(
            animation.assets.filter(({ id }) => id === layer.refId).length,
            1,
            `${layer.refId} has one shared precomp`,
        );
    }
    assert.ok(
        !exported.diagnostics.some(({ layer }) => String(layer).startsWith("mc_layer_tween_")),
        `tweened MovieClips export without diagnostics: ${JSON.stringify(exported.diagnostics)}`,
    );
    // The two-span band is the only tween row with more than its endpoint keys.
    const twospanLayer = tweenLayers.find(({ refId }) => refId === "comp_mc_tween_twospan");
    const twospanRemap = remapFrames(twospanLayer);
    /** Reads the remap's inner frame at one parent frame.
     * @param frame Zero-based parent frame.
     * @returns Inner frame, or undefined when the remap has no key there.
     */
    const innerAt = (frame) => twospanRemap?.find(([time]) => time === frame)?.[1];
    assert.deepEqual(
        [0, 6, 7, 11].map(innerAt),
        [0, 6, 0, 4],
        "the two-span tween keeps one 7-frame playhead through its mid keyframe",
    );
    const rotateLayer = tweenLayers.find(({ refId }) => refId === "comp_mc_tween_rotate");
    const rotationValues = [0, 1].map((index) => {
        const value = rotateLayer?.ks?.r?.k?.[index]?.s;
        return Array.isArray(value) ? value[0] : value;
    });
    assert.ok(
        Math.abs(rotationValues[0]) <= 0.5 && Math.abs(rotationValues[1] - 20) <= 0.5,
        `the rotating tween exports one G rotation 0 -> 20, got ${rotationValues.join(" -> ")}`,
    );
    assert.ok((twospanLayer?.ks?.p?.k?.length ?? 0) >= 3, "the two-span tween exports one G key per keyframe");
    const tweenBandRecords = [];
    for (const band of MOVIECLIP_TWEEN_BANDS.filter(({ hidden }) => !hidden)) {
        const region = { ...band, layer: `mc_tween_${band.name}`, reason: "group" };
        for (let frame = 0; frame < MOVIECLIP_FRAME_COUNT; frame++) {
            const published = PNG.sync.read(await readFile(capture.framePaths[frame]));
            const rendered = PNG.sync.read(
                await readFile(join(outputDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
            );
            const record = buildTweenRecord(
                frame,
                region,
                measureInk(published, band.top, band.bottom),
                measureInk(rendered, band.top, band.bottom),
            );
            tweenBandRecords.push(record);
            assert.ok(
                Math.abs(record.dx) <= 0.5 && Math.abs(record.dy) <= 0.5,
                `${band.name} frame ${frame} position differs by ${record.dx}/${record.dy} px`,
            );
            assert.ok(
                record.scaleError <= 0.01,
                `${band.name} frame ${frame} scale differs by ${record.scaleError * 100}%`,
            );
            if (band.rotation) {
                assert.ok(record.inkInsideBand, `${band.name} frame ${frame} ink leaves its band`);
                assert.ok(
                    record.rotationErrorDegrees <= 1,
                    `${band.name} frame ${frame} rotation differs by ${record.rotationErrorDegrees} degrees`,
                );
            }
        }
    }
    await writeFile(join(outputDir, "tween-bands.json"), `${JSON.stringify(tweenBandRecords, null, 2)}\n`);
    /**
     * Compares one exported sub-range's tween bands against the published capture.
     * @param directory Evidence directory holding the rendered frames.
     * @param label Failure label for the range.
     * @param firstFrame 1-based first exported frame.
     * @param frameCount Exported frame count.
     * @returns Per-frame band records.
     */
    const compareTweenBands = async (directory, label, firstFrame, frameCount) => {
        const records = [];
        for (const band of MOVIECLIP_TWEEN_BANDS.filter(({ hidden }) => !hidden)) {
            const region = { ...band, layer: `mc_tween_${band.name}`, reason: "group" };
            for (let frame = 0; frame < frameCount; frame++) {
                const published = PNG.sync.read(await readFile(capture.framePaths[firstFrame - 1 + frame]));
                const rendered = PNG.sync.read(
                    await readFile(join(directory, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`)),
                );
                const record = buildTweenRecord(
                    frame,
                    region,
                    measureInk(published, band.top, band.bottom),
                    measureInk(rendered, band.top, band.bottom),
                );
                records.push(record);
                assert.ok(
                    Math.abs(record.dx) <= 0.5 && Math.abs(record.dy) <= 0.5,
                    `${label} ${band.name} frame ${frame} position differs by ${record.dx}/${record.dy} px`,
                );
                assert.ok(
                    record.scaleError <= 0.01,
                    `${label} ${band.name} frame ${frame} scale differs by ${record.scaleError * 100}%`,
                );
                if (band.rotation) {
                    assert.ok(
                        record.rotationErrorDegrees <= 1,
                        `${label} ${band.name} frame ${frame} rotation differs by ${record.rotationErrorDegrees} degrees`,
                    );
                }
            }
        }
        return records;
    };
    // A sub-range that starts inside every tween span: the pre-range spans must take their row/G path
    // (no classic bake) and every exported frame must match the published movie.
    const subRangeDir = join(outputDir, "sub-range");
    await Promise.all([
        mkdir(join(subRangeDir, "lottie"), { recursive: true }),
        mkdir(join(subRangeDir, "lottie-png"), { recursive: true }),
        mkdir(join(subRangeDir, "difference-png"), { recursive: true }),
    ]);
    const subRangeStart = 5; // 1-based first exported frame: zero-based 4, inside the 0-10 spans
    const subExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(subRangeDir, "lottie"),
            startFrame: subRangeStart,
            endFrame: MOVIECLIP_FRAME_COUNT,
        }),
        "export_lottie MovieClip sub-range",
    );
    const subFrames = MOVIECLIP_FRAME_COUNT - subRangeStart + 1;
    assert.equal(subExport.frameCount, subFrames);
    assert.ok(
        !subExport.diagnostics.some(({ layer }) => String(layer).startsWith("mc_layer_tween_")),
        `pre-range tween spans export rows, not classic bakes: ${JSON.stringify(subExport.diagnostics)}`,
    );
    const subAnimation = JSON.parse(await readFile(subExport.path, "utf8"));
    /**
     * Reads one root layer's time-remap start from the sub-range export.
     * @param refId Precomp asset id.
     * @returns Local frame, or null when no layer references it.
     */
    const subRemap = (refId) => remapStart(subAnimation.layers.find((layer) => layer.refId === refId));
    assert.equal(subRemap("comp_mc_tween_move"), 4, "the 7-frame clip keeps its appearance playhead at frame 4");
    assert.equal(subRemap("comp_mc_loop"), 1, "the 3-frame loop counts from its appearance start");
    const subResult = await options.renderAndCompare(
        subAnimation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths.slice(subRangeStart - 1),
        {
            outputDir: subRangeDir,
            renderedDir: join(subRangeDir, "lottie-png"),
            differenceDir: join(subRangeDir, "difference-png"),
            logPath: options.logPath,
            frameCount: subFrames,
        },
    );
    const subBandRecords = await compareTweenBands(subRangeDir, "sub-range", subRangeStart, subFrames);
    const subRange = {
        startFrame: subRangeStart,
        frames: subFrames,
        remaps: { tweenMove: subRemap("comp_mc_tween_move"), loop: subRemap("comp_mc_loop") },
        bytes: Buffer.byteLength(JSON.stringify(subAnimation)),
        bands: subBandRecords,
        comparison: subResult.frames,
    };
    await writeFile(join(subRangeDir, "summary.json"), `${JSON.stringify(subRange, null, 2)}\n`);
    // A range that starts exactly on an existing span keyframe: the two-span layer's first span ends
    // at that keyframe and its second span starts there, so the boundary is neither pre-range nor
    // in-range. The published frames at and after the keyframe must still match.
    const keyframeDir = join(outputDir, "keyframe-range");
    await Promise.all([
        mkdir(join(keyframeDir, "lottie"), { recursive: true }),
        mkdir(join(keyframeDir, "lottie-png"), { recursive: true }),
        mkdir(join(keyframeDir, "difference-png"), { recursive: true }),
    ]);
    const keyframeRangeStart = 7; // 1-based first exported frame: zero-based 6, the two-span mid keyframe
    const keyframeExport = requireToolSuccess(
        await runExportLottie({
            outputDir: join(keyframeDir, "lottie"),
            startFrame: keyframeRangeStart,
            endFrame: MOVIECLIP_FRAME_COUNT,
        }),
        "export_lottie MovieClip keyframe range",
    );
    const keyframeFrames = MOVIECLIP_FRAME_COUNT - keyframeRangeStart + 1;
    assert.equal(keyframeExport.frameCount, keyframeFrames);
    assert.ok(
        !keyframeExport.diagnostics.some(({ layer }) => String(layer).startsWith("mc_layer_tween_")),
        `a keyframe at the range start exports rows, not bakes: ${JSON.stringify(keyframeExport.diagnostics)}`,
    );
    const keyframeAnimation = JSON.parse(await readFile(keyframeExport.path, "utf8"));
    const keyframeRemap = remapStart(keyframeAnimation.layers.find(({ refId }) => refId === "comp_mc_tween_twospan"));
    assert.equal(keyframeRemap, 6, "the two-span clip keeps counting through the keyframe at the range start");
    const keyframeResult = await options.renderAndCompare(
        keyframeAnimation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        capture.framePaths.slice(keyframeRangeStart - 1),
        {
            outputDir: keyframeDir,
            renderedDir: join(keyframeDir, "lottie-png"),
            differenceDir: join(keyframeDir, "difference-png"),
            logPath: options.logPath,
            frameCount: keyframeFrames,
        },
    );
    const keyframeBandRecords = await compareTweenBands(
        keyframeDir,
        "keyframe-range",
        keyframeRangeStart,
        keyframeFrames,
    );
    const keyframeRange = {
        startFrame: keyframeRangeStart,
        frames: keyframeFrames,
        remaps: { twospan: keyframeRemap },
        bytes: Buffer.byteLength(JSON.stringify(keyframeAnimation)),
        bands: keyframeBandRecords,
        comparison: keyframeResult.frames,
    };
    await writeFile(join(keyframeDir, "summary.json"), `${JSON.stringify(keyframeRange, null, 2)}\n`);
    return {
        htmlPath,
        published: capture.framePaths,
        animationPath: exported.path,
        diagnostics: exported.diagnostics,
        frames: renderResult.frames,
        tweenBands: tweenBandRecords,
        subRange,
        keyframeRange,
        playerVersion: renderResult.playerVersion,
    };
}

/**
 * Summarizes the exported MovieClip layers and assets for the smoke summary.
 * @param animation Exported Lottie animation.
 * @returns Layer and remap facts used for the summary.
 */
export function movieClipSummary(animation) {
    return {
        movieLayers: animation.layers
            .filter((layer) => layer.refId?.startsWith("comp_mc_"))
            .map((layer) => ({ name: layer.nm, refId: layer.refId, ip: layer.ip, op: layer.op })),
        assets: animation.assets.map(({ id }) => id),
    };
}
