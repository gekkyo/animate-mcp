import assert from "node:assert/strict";
import { appendFile, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

// Sample ten Classic/Shape span frames and their terminal keyframe, plus eleven Motion frames.
const TWEEN_FRAME_COUNT = 11;
const TWEEN_REGIONS = [
    { layer: "smoke_tween_rotate", top: 0, bottom: 70, type: "motion", reason: "group" },
    { layer: "smoke_tween_nested", top: 70, bottom: 145, type: "motion", reason: "classic" },
    { layer: "smoke_tween_shape", top: 145, bottom: 200, type: "shape", reason: "shape" },
    { layer: "smoke_tween_motion", top: 200, bottom: 265, type: "motion object", reason: "motion-not-supported" },
    { layer: "smoke_tween_plain", top: 265, bottom: Infinity, type: "motion", reason: "bezier" },
];
// Ticket tolerance: position 0.5 px, scale and opacity 1 %.
const TWEEN_POSITION_TOLERANCE = 0.5;
const TWEEN_SCALE_TOLERANCE = 0.01;
const TWEEN_ALPHA_TOLERANCE = 0.01;

/** Builds Classic, Shape and Motion tween fixtures.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @param stage Fixture stage dimensions and frame rate.
 * @returns Tab-delimited readback rows, one per tween layer.
 */
async function createTweenFixture(runValue, pathURI, stage) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active tween smoke document");
        doc.backgroundColor = "#FFFFFF"; doc.width = ${stage.width}; doc.height = ${stage.height}; doc.frameRate = ${stage.frameRate};
        var timeline = doc.getTimeline(), originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar"), operationError = null, restoreError = null, rows = [];
        fill.style = "solid"; fill.color = "#000000"; stroke.style = "noStroke";
        try {
            doc.setCustomFill(fill); doc.setCustomStroke(stroke);
            if (!doc.library.addNewItem("graphic", "tween_box")) throw new Error("Could not create tween_box");
            doc.library.editItem("tween_box");
            doc.addNewRectangle({left: 0, top: 0, right: 40, bottom: 20}, 0, false, true);
            // The toolbar stroke style does not read back as set; verify the drawn rectangle instead (solid black, no stroke).
            var box = doc.getTimeline().layers[0].frames[0].elements[0], rawBox = box.contours ? box : box.shape, boxFills = [];
            for (var boxContour = 0; boxContour < rawBox.contours.length; boxContour++) {
                var contour = rawBox.contours[boxContour], firstEdge = contour.getHalfEdge(), edge = firstEdge, guard = 0;
                if (contour.interior && contour.fill && contour.fill.style === "solid") boxFills.push(String(contour.fill.color));
                while (edge) {
                    var edgeStroke = edge.getEdge().stroke;
                    if (edgeStroke && edgeStroke.style !== "noStroke") throw new Error("Tween box still has a stroke: " + edgeStroke.style);
                    edge = edge.getNext();
                    if (!edge || String(edge.id) === String(firstEdge.id) || guard++ > 128) break;
                }
            }
            if (boxFills.join(",") !== "#000000") throw new Error("Tween box fill readback differs: " + boxFills.join(","));
            doc.exitEditMode();
            timeline = doc.getTimeline();
            timeline.layers[0].name = "smoke_tween_rotate";
            timeline.addNewLayer("smoke_tween_plain", "normal", true);
            timeline.addNewLayer("smoke_tween_nested", "normal", true);
            var specs = [
                {layer: "smoke_tween_rotate", x: 60, y: 20, endX: 380, endY: 35, rotation: 60, scale: 1.5, ease: 25},
                {layer: "smoke_tween_nested", wrapper: "tween_nested", x: 60, y: 95, endX: 360, endY: 110, rotation: 60, scale: 1.5, ease: 0},
                {layer: "smoke_tween_plain", x: 60, y: 285, endX: 380, endY: 300, rotation: 0, scale: 2, ease: -50}
            ];
            for (var specIndex = 0; specIndex < specs.length; specIndex++) {
                var spec = specs[specIndex], index = -1;
                for (var layerIndex = 0; layerIndex < timeline.layers.length; layerIndex++) {
                    if (timeline.layers[layerIndex].name === spec.layer) index = layerIndex;
                }
                if (index < 0) throw new Error("Missing tween layer " + spec.layer);
                var stage = timeline, stageLayer = index;
                if (spec.wrapper) {
                    if (!doc.library.addNewItem("graphic", spec.wrapper)) throw new Error("Could not create tween wrapper");
                    doc.library.editItem(spec.wrapper);
                    timeline = doc.getTimeline();
                    index = 0;
                }
                timeline.currentLayer = index; timeline.currentFrame = 0;
                if (!doc.library.addItemToDocument({x: spec.x, y: spec.y}, "tween_box")) throw new Error("Could not place tween_box");
                timeline.insertKeyframe(${TWEEN_FRAME_COUNT - 1});
                timeline.currentFrame = ${TWEEN_FRAME_COUNT - 1};
                var end = timeline.layers[index].frames[${TWEEN_FRAME_COUNT - 1}].elements[0];
                end.rotation = spec.rotation; end.scaleX = spec.scale; end.scaleY = spec.scale; end.x = spec.endX; end.y = spec.endY;
                timeline.currentLayer = index;
                timeline.createMotionTween(0, ${TWEEN_FRAME_COUNT - 1});
                timeline.layers[index].frames[0].tweenEasing = spec.ease;
                timeline.currentFrame = 5;
                var span = timeline.layers[index].frames[0], middle = timeline.layers[index].frames[5], middleElement = middle.elements[0];
                rows.push(["tween", spec.layer, span.tweenType, span.duration, middle.tweenType, middle.startFrame,
                    middleElement.rotation, middleElement.scaleX, timeline.layers[index].frames[${TWEEN_FRAME_COUNT - 1}].tweenType,
                    span.motionTweenRotate].join("\\t"));
                if (spec.wrapper) {
                    doc.exitEditMode();
                    timeline = stage;
                    timeline.currentLayer = stageLayer; timeline.currentFrame = 0;
                    if (!doc.library.addItemToDocument({x: 0, y: 0}, spec.wrapper)) throw new Error("Could not place tween wrapper");
                    timeline.insertFrames(${TWEEN_FRAME_COUNT - 1}, false, 0);
                    var wrapper = timeline.layers[stageLayer].frames[0].elements[0];
                    wrapper.loop = "loop";
                    wrapper.matrix = {a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0};
                    var lastExposure = timeline.layers[stageLayer].frames[${TWEEN_FRAME_COUNT - 1}];
                    if (wrapper.matrix.tx !== 0 || wrapper.matrix.ty !== 0 || wrapper.firstFrame !== 0 ||
                        wrapper.loop !== "loop" || !lastExposure || lastExposure.startFrame !== 0 || lastExposure.elements.length !== 1) {
                        throw new Error("Unexpected wrapper placement or playback start");
                    }
                }
            }
            var shapeLayer = timeline.addNewLayer("smoke_tween_shape", "normal", true);
            timeline.currentLayer = shapeLayer; timeline.currentFrame = 0;
            doc.addNewRectangle({left:40,top:155,right:70,bottom:175},0,false,true);
            timeline.insertBlankKeyframe(10);
            timeline.currentFrame = 10;
            doc.addNewRectangle({left:200,top:150,right:260,bottom:190},0,false,true);
            timeline.layers[shapeLayer].frames[0].tweenType = "shape";
            var sf = timeline.layers[shapeLayer].frames;
            rows.push(["tween","smoke_tween_shape",sf[0].tweenType,sf[0].duration,sf[5].tweenType,sf[5].startFrame,"","",sf[10].tweenType].join("\\t"));

            var motionLayer = timeline.addNewLayer("smoke_tween_motion", "normal", true);
            timeline.currentLayer = motionLayer; timeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x:60,y:235}, "tween_box")) throw new Error("Could not place Motion target");
            timeline.createMotionObject(0,11);
            timeline.currentFrame = 10;
            var mf = timeline.layers[motionLayer].frames;
            mf[10].elements[0].x = 260;
            rows.push(["tween","smoke_tween_motion",mf[0].tweenType,mf[0].duration,mf[5].tweenType,mf[5].startFrame,"","",mf[10].tweenType].join("\\t"));
            timeline.currentFrame = 0;
        } catch (error) { operationError = String(error); }
        finally {
            try { doc.selectNone(); doc.setCustomFill(originalFill); doc.setCustomStroke(originalStroke); }
            catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        fl.setActiveWindow(doc);
        return rows.join("\\n");
    })()`;
    return String(await runValue(code, "create tween fixtures"));
}

/** Reads document state that a tween export must leave unchanged.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Tab-delimited path, modified flag, open document count, and current frame.
 */
async function readTweenDocumentState(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc) throw new Error("No active document");
        return [doc.pathURI, doc.isModified(), fl.documents.length, doc.getTimeline().currentFrame, doc.pathURI === ${JSON.stringify(pathURI)}].join("\\t");
    })()`;
    return String(await runValue(code, "read tween document state"));
}

/** Saves the exact tween document so Animate's dirty flag clears.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms the save.
 */
async function saveTweenDocument(runValue, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active tween smoke document"); if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false"); return doc.isModified(); })()`;
    assert.equal(await runValue(code, "save tween fixture"), false, "saved tween fixture is no longer modified");
}

/** Measures dark-ink coverage area and centroid inside a horizontal band of a PNG composited over white.
 * @param png Decoded PNG.
 * @param top First row of the band.
 * @param bottom Row after the band.
 * @returns Coverage area in pixels and centroid, or null centroid for an empty band.
 */
function measureInk(png, top, bottom) {
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumYY = 0;
    let sumXY = 0;
    let maxInk = 0;
    for (let y = top; y < bottom; y++) {
        for (let x = 0; x < png.width; x++) {
            const offset = (y * png.width + x) * 4;
            const alpha = png.data[offset + 3] / 255;
            const ink = 1 - (png.data[offset] * alpha + 255 * (1 - alpha)) / 255;
            area += ink;
            maxInk = Math.max(maxInk, ink);
            sumX += ink * (x + 0.5);
            sumY += ink * (y + 0.5);
            sumXX += ink * (x + 0.5) ** 2;
            sumYY += ink * (y + 0.5) ** 2;
            sumXY += ink * (x + 0.5) * (y + 0.5);
        }
    }
    const cx = area > 0 ? sumX / area : null;
    const cy = area > 0 ? sumY / area : null;
    const orientation =
        area > 0
            ? (Math.atan2(2 * (sumXY / area - cx * cy), sumXX / area - cx * cx - (sumYY / area - cy * cy)) * 90) /
              Math.PI
            : null;
    return { area, cx, cy, maxInk, orientation };
}

/** Renders the exported tween animation and compares each frame with Animate's own PNG within ticket tolerance.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param animateFrames Animate reference PNG paths, one per tween frame.
 * @param tweenDir Tween evidence directory.
 * @param logPath Shared smoke log path.
 * @param render Shared offline player and frame rendering helpers.
 * @returns Per-frame, per-region measurements.
 */
async function compareTweenRender(animation, playerBytes, browserPath, animateFrames, tweenDir, logPath, render) {
    await mkdir(join(tweenDir, "lottie-png"), { recursive: true });
    return render.withLottiePlayer(animation, playerBytes, browserPath, async (page) => {
        const records = [];
        for (let frame = 0; frame < TWEEN_FRAME_COUNT; frame++) {
            const rendered = await render.renderLottieFrame(page, frame);
            await writeFile(
                join(tweenDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(animateFrames[frame]));
            for (const { layer, top, bottom, reason } of TWEEN_REGIONS) {
                const animate = measureInk(expected, top, Math.min(bottom, expected.height));
                const lottie = measureInk(rendered, top, Math.min(bottom, rendered.height));
                const record = { frame, layer, animate, lottie };
                records.push(record);
                assert.ok(animate.area > 100, `Animate frame ${frame} shows ${layer}`);
                if (reason === "motion-not-supported") {
                    assert.equal(lottie.area, 0, `unconverted Motion span is omitted at frame ${frame}`);
                    continue;
                }
                assert.ok(lottie.area > 100, `Lottie frame ${frame} shows ${layer}`);
                // The opaque black interiors expose alpha independently of the anti-aliased edges.
                const scale = Math.sqrt(lottie.area / lottie.maxInk / (animate.area / animate.maxInk));
                Object.assign(record, {
                    dx: lottie.cx - animate.cx,
                    dy: lottie.cy - animate.cy,
                    scaleError: Math.abs(scale - 1),
                    alphaError: Math.abs(lottie.maxInk - animate.maxInk),
                    rotationErrorDegrees:
                        animate.orientation === null || lottie.orientation === null
                            ? null
                            : Math.abs(((((lottie.orientation - animate.orientation + 90) % 180) + 180) % 180) - 90),
                });
                await appendFile(logPath, `${JSON.stringify({ event: "tween-comparison", ...record })}\n`);
                assert.ok(
                    Math.hypot(record.dx, record.dy) <= TWEEN_POSITION_TOLERANCE,
                    `${layer} frame ${frame} centroid differs by (${record.dx}, ${record.dy}) px`,
                );
                assert.ok(
                    record.scaleError <= TWEEN_SCALE_TOLERANCE,
                    `${layer} frame ${frame} scale differs by ${record.scaleError}`,
                );
                assert.ok(
                    record.alphaError <= TWEEN_ALPHA_TOLERANCE,
                    `${layer} frame ${frame} opacity differs by ${record.alphaError}`,
                );
                if (layer === "smoke_tween_rotate" || layer === "smoke_tween_nested") {
                    assert.ok(
                        record.rotationErrorDegrees <= 1,
                        `${layer} frame ${frame} rotation differs by ${record.rotationErrorDegrees} degrees`,
                    );
                }
            }
        }
        return records;
    });
}

/** Runs the tween fixtures and compares Animate and Lottie frames.
 * @param options Tween fixture runner settings.
 * @param options.pathURI Exact disposable FLA URI.
 * @param options.tweenDir Directory for tween evidence.
 * @param options.logPath Shared smoke log path.
 * @param options.stage Stage dimensions and frame rate.
 * @param options.browserMetadata Pinned player bytes and browser path.
 * @param options.runValue Fixture JSFL runner.
 * @param options.runExportLottie Lottie tool handler.
 * @param options.requireToolSuccess MCP success assertion.
 * @param options.toolMessage MCP text reader.
 * @param options.captureAnimateFrames Animate PNG capture helper.
 * @param options.withLottiePlayer Shared offline Lottie player loader.
 * @param options.renderLottieFrame Shared Lottie frame renderer.
 */
export async function runTweenComparison({
    pathURI,
    tweenDir,
    logPath,
    stage,
    browserMetadata,
    runValue,
    runExportLottie,
    requireToolSuccess,
    toolMessage,
    captureAnimateFrames,
    withLottiePlayer,
    renderLottieFrame,
}) {
    const tempBefore = new Set(await readdir(await realpath(tmpdir())));
    const tweenReadback = await createTweenFixture(runValue, pathURI, stage);
    await writeFile(join(tweenDir, "tween-readback.tsv"), `${tweenReadback}\n`);
    const tweenRows = tweenReadback.split("\n").map((line) => line.split("\t"));
    assert.equal(tweenRows.length, TWEEN_REGIONS.length, "one readback row per tween layer");
    for (const [
        ,
        layer,
        spanType,
        duration,
        middleType,
        middleStart,
        middleRotation,
        ,
        endType,
        rotateMode,
    ] of tweenRows) {
        const region = TWEEN_REGIONS.find((entry) => entry.layer === layer);
        assert.ok(region, `unknown fixture ${layer}`);
        const isMotion = region.type === "motion object";
        assert.equal(spanType, region.type, `${layer} start kind`);
        assert.ok(isMotion ? Number(duration) >= TWEEN_FRAME_COUNT : Number(duration) === TWEEN_FRAME_COUNT - 1);
        assert.equal(middleType, region.type, `${layer} middle frame is inside the span`);
        assert.equal(Number(middleStart), 0, `${layer} middle frame belongs to the first keyframe's span`);
        assert.equal(endType, isMotion ? region.type : "none");
        if (layer === "smoke_tween_rotate") {
            assert.ok(Number(middleRotation) > 10, "the rotating tween interpolates rotation at frame 6");
            assert.equal(rotateMode, "auto", "stage-level rotating fixture uses automatic rotation");
        }
    }
    const modifiedState = (await readTweenDocumentState(runValue, pathURI)).split("\t");
    assert.equal(modifiedState[1], "true", "the new tween fixture has unsaved edits");
    const exportArgs = { outputDir: join(tweenDir, "lottie"), endFrame: TWEEN_FRAME_COUNT };
    const refused = await runExportLottie(exportArgs);
    assert.equal(refused?.isError, true, "export_lottie refuses a tween span with unsaved edits");
    assert.match(toolMessage(refused), /unsaved edits.*save and run again/i);
    await saveTweenDocument(runValue, pathURI);
    const stateBefore = await readTweenDocumentState(runValue, pathURI);
    const tweenExport = requireToolSuccess(
        await runExportLottie(exportArgs),
        "export_lottie tween fixtures via execute_write",
    );
    assert.equal(tweenExport.frameCount, TWEEN_FRAME_COUNT);
    assert.deepEqual(
        tweenExport.diagnostics.map(({ frame, layer, kind, reason }) => `${layer}:${frame}:${kind}:${reason}`).sort(),
        TWEEN_REGIONS.filter(({ reason }) => reason !== "bezier" && reason !== "group")
            .flatMap(({ layer, reason }) => {
                const motion = reason === "motion-not-supported";
                const count = motion ? TWEEN_FRAME_COUNT : TWEEN_FRAME_COUNT - 1;
                const diagnostic = motion ? "tween" : "tween-baked";
                return Array.from({ length: count }, (_, index) => `${layer}:${index + 1}:${diagnostic}:${reason}`);
            })
            .sort(),
    );
    assert.equal(
        await readTweenDocumentState(runValue, pathURI),
        stateBefore,
        "export left the original document path, saved state, open document count and frame unchanged",
    );
    const leftovers = (await readdir(await realpath(tmpdir()))).filter(
        (name) => name.startsWith("lottie-export-") && !tempBefore.has(name),
    );
    assert.deepEqual(leftovers, [], "the disposable copy is deleted from the OS temp folder");
    const tweenAnimation = JSON.parse(await readFile(tweenExport.path, "utf8"));
    const group = tweenAnimation.layers.flatMap(({ shapes }) => shapes).find(({ ty }) => ty === "gr");
    assert.ok(group, "stage rotating tween exports a vector group");
    const groupTransform = group.it.find(({ ty }) => ty === "tr");
    assert.ok(groupTransform, "stage rotating tween group has a tr");
    for (const property of ["p", "r", "s"]) {
        assert.equal(groupTransform[property].k.length, 2, `${property} has two transform keys`);
    }
    const compactPath = tweenAnimation.layers
        .map(({ shapes }) => shapes.find(({ ty }) => ty === "sh")?.ks.k)
        .find((keys) => keys?.[0]?.s?.[0]?.v?.every(([, y]) => y > 265));
    assert.deepEqual(
        compactPath?.map(({ t }) => t),
        [0, TWEEN_FRAME_COUNT - 1],
        "compact path has two keys",
    );
    assert.equal(compactPath[0].o.y, 1 / 6, "intermediate Classic ease is exported");
    await writeFile(join(tweenDir, "animation.json"), `${JSON.stringify(tweenAnimation, null, 2)}\n`);
    const tweenAnimateFrames = await captureAnimateFrames(pathURI, TWEEN_FRAME_COUNT, join(tweenDir, "animate-png"));
    const tweenComparison = await compareTweenRender(
        tweenAnimation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        tweenAnimateFrames,
        tweenDir,
        logPath,
        { withLottiePlayer, renderLottieFrame },
    );
    await writeFile(join(tweenDir, "tween-comparison.json"), `${JSON.stringify(tweenComparison, null, 2)}\n`);
}
