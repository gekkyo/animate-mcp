// Real-Animate fixture builders for the long (>240 frame) Lottie smoke (not in CI).
// Each builder runs JSFL in chunks so no single Run draws hundreds of frames, and returns a readback
// that the caller asserts before any export is trusted (docs/animate-quirks.md: Animate may read back
// different values than were written).
import assert from "node:assert/strict";
import {
    assertFixtureReadback,
    LONG_FRAME_COUNT,
    LONG_SYMBOL_LAYER,
    LONG_SYMBOL_NAME,
    RANGE_LEFT,
    RANGE_TIMELINE_FRAMES,
    SYMBOL_LEFT,
} from "./assertions.mjs";

const CHUNK = 50;
// addItemToDocument centers the bounding box of the symbol's frames *together* (run
// verification-runs/lottie-render-2026-11-28T04-06-35-830Z-69715: requested {60,100} gave tx -110.5, ty 87.5 =
// 60 - 170.5, 100 - 12.5, where 170.5 is the center of the union x 10..331 of all 300 frames). The target
// tx puts local x 10 at stage x 40 and the 321 px travel ends at stage x 361, inside the 550 px stage.
const TARGET_TX = 30;
const UNION_CENTER_X = (SYMBOL_LEFT(0) + SYMBOL_LEFT(LONG_FRAME_COUNT - 1) + 22) / 2;
const UNION_CENTER_Y = 12.5;
const TARGET_TY = 87.5;
const PLACE_X = TARGET_TX + UNION_CENTER_X;
const PLACE_Y = TARGET_TY + UNION_CENTER_Y;
const WIDTH = 550;
const HEIGHT = 400;
const FRAME_RATE = 24;

/** Wraps JSFL fixture steps with the document guard and toolbar fill/stroke restore.
 * @param pathURI Exact disposable document URI.
 * @param body JSFL statements; may assign `result` and use `doc`, `fill`, `stroke`.
 * @returns A self-invoking JSFL expression returning `result`.
 */
function fixtureCode(pathURI, body) {
    return `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active long Lottie smoke document");
        var originalFill = doc.getCustomFill("toolbar"), originalStroke = doc.getCustomStroke("toolbar");
        if (!originalFill || !originalStroke) throw new Error("Could not record toolbar fill/stroke");
        var fill = doc.getCustomFill("toolbar"), stroke = doc.getCustomStroke("toolbar");
        var result = null, operationError = null, restoreError = null;
        try {
            fill.style = "solid"; stroke.style = "noStroke"; doc.setCustomStroke(stroke);
            ${body}
        } catch (error) {
            operationError = String(error);
        } finally {
            try { doc.selectNone(); } catch (error) { restoreError = String(error); }
            try { doc.setCustomFill(originalFill); } catch (error) { restoreError = String(error); }
            try { doc.setCustomStroke(originalStroke); } catch (error) { restoreError = String(error); }
        }
        if (restoreError) throw new Error("Toolbar fill/stroke restore failed: " + restoreError);
        if (operationError) throw new Error(operationError);
        return result;
    })()`;
}

/** Runs one fixture step and splits its readback. The JSFL host has no JSON (docs/animate-quirks.md), so a
 * readback is `~`-joined fields (not `#`, which collides with colour codes) and `;`-joined `,` rows.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param code JSFL source.
 * @param operation Operation description.
 * @returns The `~`-separated fields.
 */
async function runFields(runValue, code, operation) {
    return String(await runValue(code, operation)).split("~");
}

/** Parses per-frame readback rows written as `frame,startFrame,left` joined by `;`.
 * @param text Row text from the JSFL readback.
 * @returns Parsed rows.
 */
function parseRows(text) {
    return text
        .split(";")
        .filter(Boolean)
        .map((row) => {
            const [frame, startFrame, left] = row.split(",").map(Number);
            return { frame, startFrame, left };
        });
}

/** JSFL (ES3, no JSON) that reads layer 0's per-frame keyframe start and left edge into `result`.
 * Fields: frameCount, layerCount, frames holding other than one element, rows.
 */
const READ_FRAMES_JSFL = `var readTimeline = doc.getTimeline(), rows = [], badFrames = 0;
            for (var readFrame = 0; readFrame < readTimeline.layers[0].frames.length; readFrame++) {
                var frameObject = readTimeline.layers[0].frames[readFrame];
                if (frameObject.elements.length !== 1) badFrames++;
                rows.push(readFrame + "," + frameObject.startFrame + "," + (frameObject.elements.length ? frameObject.elements[0].left : "NaN"));
            }
            result = [readTimeline.frameCount, readTimeline.layers.length, badFrames, rows.join(";")].join("~");`;

/** Creates the 300-frame Graphic and places it once on a 300-frame stage, looping from inner frame 0.
 * The symbol draws a 22x25 rectangle that moves 1 px per frame, so every inner frame is distinct.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Stage readback: timeline length, instance playback and matrix, symbol length.
 */
export async function createLongSymbolFixture(runValue, pathURI) {
    const name = JSON.stringify(LONG_SYMBOL_NAME);
    await runValue(
        fixtureCode(
            pathURI,
            `doc.backgroundColor = "#FFFFFF"; doc.width = ${WIDTH}; doc.height = ${HEIGHT}; doc.frameRate = ${FRAME_RATE};
            if (!doc.library.addNewItem("graphic", ${name})) throw new Error("Could not create the long symbol");
            doc.library.editItem(${name});
            var inner = doc.getTimeline();
            for (var key = 1; key < ${LONG_FRAME_COUNT}; key++) { inner.currentLayer = 0; inner.insertKeyframe(key); }
            doc.exitEditMode();
            result = true;`,
        ),
        "create the long symbol and its keyframes",
    );
    for (let first = 0; first < LONG_FRAME_COUNT; first += CHUNK) {
        await runValue(
            fixtureCode(
                pathURI,
                `doc.library.editItem(${name});
                var chunkTimeline = doc.getTimeline();
                for (var frame = ${first}; frame < ${Math.min(first + CHUNK, LONG_FRAME_COUNT)}; frame++) {
                    chunkTimeline.currentFrame = frame;
                    fill.color = "#008000"; doc.setCustomFill(fill);
                    var left = ${SYMBOL_LEFT(0)} + frame;
                    doc.addNewRectangle({left: left, top: 0, right: left + 22, bottom: 25}, 0, false, true);
                }
                doc.exitEditMode();
                result = true;`,
            ),
            `draw long symbol frames ${first}-${Math.min(first + CHUNK, LONG_FRAME_COUNT) - 1}`,
        );
    }
    const [symbolFrames, symbolLayers, symbolBadFrames, symbolRows] = await runFields(
        runValue,
        fixtureCode(
            pathURI,
            `doc.library.editItem(${name});\n            ${READ_FRAMES_JSFL}\n            doc.exitEditMode();`,
        ),
        "read back the long symbol",
    );
    assert.equal(Number(symbolFrames), LONG_FRAME_COUNT, "long symbol timeline length");
    assert.equal(Number(symbolLayers), 1, "long symbol layer count");
    assert.equal(Number(symbolBadFrames), 0, "every long symbol frame holds exactly one element");
    assertFixtureReadback(parseRows(symbolRows), LONG_FRAME_COUNT, SYMBOL_LEFT, "long symbol");
    const stageFields = await runFields(
        runValue,
        fixtureCode(
            pathURI,
            `var stageTimeline = doc.getTimeline();
            stageTimeline.layers[0].name = ${JSON.stringify(LONG_SYMBOL_LAYER)};
            stageTimeline.currentLayer = 0;
            stageTimeline.insertFrames(${LONG_FRAME_COUNT - 1}, false, 0);
            stageTimeline.currentFrame = 0;
            if (!doc.library.addItemToDocument({x: ${PLACE_X}, y: ${PLACE_Y}}, ${name})) throw new Error("Could not place the long symbol");
            var stageFrame = stageTimeline.layers[0].frames[0];
            var instance = stageFrame.elements[0];
            instance.loop = "loop"; instance.firstFrame = 0;
            var m = instance.matrix;
            result = [stageTimeline.frameCount, stageTimeline.layers[0].frames.length, stageFrame.startFrame, stageFrame.duration,
                stageFrame.elements.length, instance.instanceType, instance.libraryItem.name,
                instance.libraryItem.timeline.frameCount, instance.loop, instance.firstFrame,
                m.a, m.b, m.c, m.d, m.tx, m.ty].join("~");`,
        ),
        "place the long symbol on the stage",
    );
    const [timelineFrameCount, layerFrames, spanStart, spanDuration, elementCount, instanceType, itemName, itemFrames] =
        stageFields;
    const [loop, firstFrame, ...matrixValues] = stageFields.slice(8);
    const [a, b, c, d, tx, ty] = matrixValues.map(Number);
    const stage = {
        timelineFrameCount: Number(timelineFrameCount),
        layerFrames: Number(layerFrames),
        spanStart: Number(spanStart),
        spanDuration: Number(spanDuration),
        elementCount: Number(elementCount),
        instanceType,
        itemName,
        itemFrames: Number(itemFrames),
        loop,
        firstFrame: Number(firstFrame),
        matrix: { a, b, c, d, tx, ty },
    };
    assert.equal(stage.timelineFrameCount, LONG_FRAME_COUNT, "stage timeline length");
    assert.equal(stage.layerFrames, LONG_FRAME_COUNT, "stage layer length");
    assert.equal(stage.spanStart, 0, "the instance span starts at frame 0");
    assert.equal(stage.spanDuration, LONG_FRAME_COUNT, "one keyframe spans the whole stage");
    assert.equal(stage.elementCount, 1);
    assert.equal(stage.instanceType, "symbol");
    assert.equal(stage.itemName, LONG_SYMBOL_NAME);
    assert.equal(stage.itemFrames, LONG_FRAME_COUNT, "the placed item is the 300-frame symbol");
    assert.equal(stage.loop, "loop");
    assert.equal(stage.firstFrame, 0);
    assert.ok(Math.abs(a - 1) < 1e-3 && Math.abs(d - 1) < 1e-3 && Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3);
    // The placement rule above predicts the matrix; a different tx means the rule (not just the range) changed.
    assert.ok(Math.abs(tx - TARGET_TX) <= 1, `instance tx ${tx} differs from the designed ${TARGET_TX}`);
    assert.ok(Math.abs(ty - TARGET_TY) <= 1, `instance ty ${ty} differs from the designed ${TARGET_TY}`);
    // The rectangle travels to local x = 10 + 299 + 22; it must stay on the 550 px stage and below the top edge.
    assert.ok(
        tx >= 0 && tx + SYMBOL_LEFT(LONG_FRAME_COUNT - 1) + 22 < WIDTH,
        `instance tx ${tx} keeps the travel on stage`,
    );
    assert.ok(ty > 0 && ty + 25 < HEIGHT, `instance ty ${ty} keeps the rectangle on stage`);
    return stage;
}

/** Shears the placed long-symbol instance so it takes the flatten path instead of an Instance row.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves after the skew readback is asserted.
 */
export async function shearLongSymbolInstance(runValue, pathURI) {
    const [skewX, spanDuration] = await runFields(
        runValue,
        fixtureCode(
            pathURI,
            `var shearTimeline = doc.getTimeline();
            var shearInstance = shearTimeline.layers[0].frames[0].elements[0];
            shearInstance.skewX = 20;
            result = [shearInstance.skewX, shearTimeline.layers[0].frames[0].duration].join("~");`,
        ),
        "shear the long symbol instance",
    );
    assert.ok(Math.abs(Number(skewX) - 20) <= 0.5, `skewX readback ${skewX}`);
    assert.equal(Number(spanDuration), LONG_FRAME_COUNT);
}

/** Creates a 320-frame timeline whose one layer holds a raw rectangle that moves 1 px per frame.
 * @param runValue Runs fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves after the frame readback is asserted.
 */
export async function createLongRangeFixture(runValue, pathURI) {
    await runValue(
        fixtureCode(
            pathURI,
            `doc.backgroundColor = "#FFFFFF"; doc.width = ${WIDTH}; doc.height = ${HEIGHT}; doc.frameRate = ${FRAME_RATE};
            var rangeTimeline = doc.getTimeline();
            rangeTimeline.layers[0].name = "smoke_long_range";
            for (var key = 1; key < ${RANGE_TIMELINE_FRAMES}; key++) { rangeTimeline.currentLayer = 0; rangeTimeline.insertKeyframe(key); }
            result = true;`,
        ),
        "create the long range keyframes",
    );
    for (let first = 0; first < RANGE_TIMELINE_FRAMES; first += CHUNK) {
        const last = Math.min(first + CHUNK, RANGE_TIMELINE_FRAMES);
        await runValue(
            fixtureCode(
                pathURI,
                `var drawTimeline = doc.getTimeline();
                drawTimeline.currentLayer = 0;
                for (var frame = ${first}; frame < ${last}; frame++) {
                    drawTimeline.currentFrame = frame;
                    fill.color = "#800000"; doc.setCustomFill(fill);
                    var left = ${RANGE_LEFT(0)} + frame;
                    doc.addNewRectangle({left: left, top: 40, right: left + 60, bottom: 100}, 0, false, true);
                }
                drawTimeline.currentFrame = 0;
                result = true;`,
            ),
            `draw long range frames ${first}-${last - 1}`,
        );
    }
    const [rangeFrames, rangeLayers, rangeBadFrames, rangeRows] = await runFields(
        runValue,
        fixtureCode(pathURI, READ_FRAMES_JSFL),
        "read back the long range fixture",
    );
    assert.equal(Number(rangeFrames), RANGE_TIMELINE_FRAMES, "long range timeline length");
    assert.equal(Number(rangeLayers), 1);
    assert.equal(Number(rangeBadFrames), 0, "every long range frame holds exactly one element");
    assertFixtureReadback(parseRows(rangeRows), RANGE_TIMELINE_FRAMES, RANGE_LEFT, "long range");
}
