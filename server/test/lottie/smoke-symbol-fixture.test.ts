import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { addTransformedSymbolFixture } from "../../verification/smoke/lib/lottie/render/fixtures.mjs";

type Paint = Record<string, unknown>;
type FakeElement = { elementType: string; [key: string]: unknown };
type FakeFrame = { startFrame: number; actionScript: string; elements: FakeElement[] };
type FakeLayer = { name: string; frames: FakeFrame[] };
type FakeTimeline = {
    currentLayer: number;
    currentFrame: number;
    layers: FakeLayer[];
    addNewLayer: (name: string) => number;
    insertKeyframe: (index: number) => void;
    insertFrames: (count: number) => void;
};

/** Clones a toolbar paint so the fixture cannot mutate the fake by reference.
 * @param paint Toolbar paint.
 * @returns Shallow copy.
 */
function clonePaint(paint: Paint): Paint {
    return { ...paint };
}

/** Returns a frame, padding the layer with blank frames up to the index.
 * @param layer Timeline layer.
 * @param index Zero-based frame index.
 * @returns Frame at the index.
 */
function frameAt(layer: FakeLayer, index: number): FakeFrame {
    while (layer.frames.length <= index) {
        layer.frames.push({ startFrame: layer.frames.length, actionScript: "", elements: [] });
    }
    return layer.frames[index];
}

/** Creates an empty fake timeline with one layer.
 * @returns Fake timeline.
 */
function createTimeline(): FakeTimeline {
    const timeline: FakeTimeline = {
        currentLayer: 0,
        currentFrame: 0,
        layers: [{ name: "layer0", frames: [] }],
        addNewLayer(name) {
            timeline.layers.push({ name, frames: [] });
            return timeline.layers.length - 1;
        },
        insertKeyframe(index) {
            frameAt(timeline.layers[timeline.currentLayer], index).startFrame = index;
        },
        insertFrames(count) {
            frameAt(timeline.layers[timeline.currentLayer], count);
        },
    };
    return timeline;
}

/** Builds a raw shape whose edges expose the toolbar paint the fixture reads back.
 * @param fill Fill paint used to draw.
 * @param stroke Stroke paint used to draw.
 * @returns Shape element.
 */
function shapeElement(fill: Paint, stroke: Paint): FakeElement {
    const edge = { stroke: clonePaint(stroke) };
    const halfEdge = { getEdge: () => edge };
    // The fixture reads contours[0]; a real filled rectangle also has an interior contour.
    return {
        elementType: "shape",
        contours: [
            { interior: false, getHalfEdge: () => halfEdge },
            { interior: true, fill: clonePaint(fill), getHalfEdge: () => halfEdge },
        ],
    };
}

/** Builds a placed instance whose matrix follows its scale fields.
 * @param name Library item name.
 * @param itemType Library item type.
 * @param x Stage x.
 * @param y Stage y.
 * @returns Instance element.
 */
function instanceElement(name: string, itemType: string, x: number, y: number): FakeElement {
    const element: FakeElement = {
        elementType: "instance",
        instanceType: "symbol",
        libraryItem: { name, itemType },
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        loop: "loop",
        firstFrame: 0,
    };
    Object.defineProperty(element, "matrix", {
        get: () => ({ a: element.scaleX, b: 0, c: 0, d: element.scaleY, tx: x, ty: y }),
    });
    return element;
}

/** Builds a fake Animate document that can run the whole transformed-symbol fixture.
 * @param options Failure injection options.
 * @param options.failItem Library item name `addNewItem` rejects.
 * @param options.failFill Locks the toolbar fill so setting it throws.
 * @param options.failSelect Makes `selectNone` throw.
 * @returns Fake document, `fl` global, toolbar state and settler call logs.
 */
function createFixtureDocument(options: { failItem?: string; failFill?: boolean; failSelect?: boolean } = {}) {
    const stage = createTimeline();
    const items = new Map<string, { itemType: string; timeline: FakeTimeline }>();
    let current = stage;
    let toolbarFill: Paint = { style: "solid", color: "#123456" };
    let toolbarStroke: Paint = { style: "solid", color: "#654321", thickness: 2 };
    const fillCalls: Paint[] = [];
    const strokeCalls: Paint[] = [];
    /** Reads the layer the next drawing call writes to.
     * @returns Current layer of the open timeline.
     */
    function currentLayer(): FakeLayer {
        return current.layers[current.currentLayer];
    }
    const doc = {
        pathURI: "file:///fixture.fla",
        getTimeline: () => current,
        getCustomFill: () => clonePaint(toolbarFill),
        getCustomStroke: () => clonePaint(toolbarStroke),
        setCustomFill(paint: Paint) {
            if (options.failFill) {
                throw new Error("toolbar fill is locked");
            }
            toolbarFill = clonePaint(paint);
            fillCalls.push(clonePaint(paint));
        },
        setCustomStroke(paint: Paint) {
            toolbarStroke = clonePaint(paint);
            strokeCalls.push(clonePaint(paint));
        },
        selectNone() {
            if (options.failSelect) {
                throw new Error("selection is locked");
            }
        },
        exitEditMode() {
            current = stage;
        },
        addNewRectangle(_bounds: unknown, _roundness: unknown, suppressFill: boolean, suppressStroke: boolean) {
            frameAt(currentLayer(), current.currentFrame).elements.push(
                shapeElement(
                    suppressFill ? { style: "noFill" } : toolbarFill,
                    suppressStroke ? { style: "noStroke" } : toolbarStroke,
                ),
            );
        },
        addNewOval() {
            frameAt(currentLayer(), current.currentFrame).elements.push(shapeElement(toolbarFill, toolbarStroke));
        },
        addNewText() {
            frameAt(currentLayer(), current.currentFrame).elements.push({ elementType: "text", setTextString() {} });
        },
        library: {
            addNewItem(itemType: string, name: string) {
                if (name === options.failItem) {
                    return false;
                }
                items.set(name, { itemType, timeline: createTimeline() });
                return true;
            },
            editItem(name: string) {
                const item = items.get(name);
                if (!item) {
                    throw new Error(`Unknown Library item ${name}`);
                }
                current = item.timeline;
            },
            addItemToDocument(position: { x: number; y: number }, name: string) {
                const item = items.get(name);
                if (!item) {
                    return false;
                }
                frameAt(currentLayer(), current.currentFrame).elements.push(
                    instanceElement(name, item.itemType, position.x, position.y),
                );
                return true;
            },
        },
    };
    return {
        fl: { getDocumentDOM: () => doc },
        doc,
        get toolbarFill() {
            return toolbarFill;
        },
        get toolbarStroke() {
            return toolbarStroke;
        },
        fillCalls,
        strokeCalls,
    };
}

test("stroked smoke symbol replaces inherited gradient paint and checks its edge", async () => {
    let source = "";
    await addTransformedSymbolFixture(async (code: string) => {
        source = code;
        return true;
    }, "file:///fixture.fla");
    const start = source.indexOf("function makeGraphic(");
    const end = source.indexOf("        /** Creates a symbol containing an oval", start);
    assert.ok(start >= 0 && end > start);
    const fill = { style: "solid", color: "#000000" };
    const stroke = { style: "solid", color: "#000000", thickness: 1, shapeFill: { style: "linearGradient" } };
    const inner = { currentLayer: 0, currentFrame: 0, layers: [{ frames: [{ elements: [] as unknown[] }] }] };
    const doc = {
        library: { addNewItem: () => true, editItem: () => {} },
        getTimeline: () => inner,
        getCustomFill: () => ({ ...fill }),
        setCustomFill: () => {},
        setCustomStroke: () => {},
        addNewRectangle: () => {
            inner.layers[0].frames[0].elements = [
                {
                    contours: [{ getHalfEdge: () => ({ getEdge: () => ({ stroke }) }) }],
                },
            ];
        },
        exitEditMode: () => {},
    };
    runInNewContext(`${source.slice(start, end)}\nmakeGraphic("test", 1, "#000000", true);`, {
        doc,
        fill,
        stroke,
    });
    assert.equal(stroke.shapeFill.style, "solid");
    assert.equal(stroke.color, "#FF0000");
});

test("transformed symbol fixture restores the toolbar paint on success", async () => {
    const fixture = createFixtureDocument();
    const result = await addTransformedSymbolFixture(
        async (code: string) => runInNewContext(code, { fl: fixture.fl }),
        "file:///fixture.fla",
    );
    assert.equal(result, "shape\tinstance:lottie_loop");
    assert.deepEqual(fixture.toolbarFill, { style: "solid", color: "#123456" });
    assert.deepEqual(fixture.toolbarStroke, { style: "solid", color: "#654321", thickness: 2 });
    assert.deepEqual(fixture.fillCalls.at(-1), { style: "solid", color: "#123456" });
    assert.deepEqual(fixture.strokeCalls.at(-1), { style: "solid", color: "#654321", thickness: 2 });
});

test("transformed symbol fixture restores the toolbar paint after an exception", async () => {
    const fixture = createFixtureDocument({ failItem: "lottie_once" });
    await assert.rejects(
        addTransformedSymbolFixture(
            async (code: string) => runInNewContext(code, { fl: fixture.fl }),
            "file:///fixture.fla",
        ),
        /Could not create lottie_once/,
    );
    assert.deepEqual(fixture.toolbarFill, { style: "solid", color: "#123456" });
    assert.deepEqual(fixture.toolbarStroke, { style: "solid", color: "#654321", thickness: 2 });
});

test("transformed symbol fixture reports a toolbar restore failure", async () => {
    const fixture = createFixtureDocument({ failFill: true });
    await assert.rejects(
        addTransformedSymbolFixture(
            async (code: string) => runInNewContext(code, { fl: fixture.fl }),
            "file:///fixture.fla",
        ),
        /Toolbar fill\/stroke restore failed: Error: toolbar fill is locked/,
    );
    // The locked fill must not skip the stroke restore.
    assert.deepEqual(fixture.strokeCalls.at(-1), { style: "solid", color: "#654321", thickness: 2 });
    assert.deepEqual(fixture.toolbarStroke, { style: "solid", color: "#654321", thickness: 2 });
});

test("transformed symbol fixture restores fill and stroke when deselecting fails", async () => {
    const fixture = createFixtureDocument({ failSelect: true });
    await assert.rejects(
        addTransformedSymbolFixture(
            async (code: string) => runInNewContext(code, { fl: fixture.fl }),
            "file:///fixture.fla",
        ),
        /Toolbar fill\/stroke restore failed: Error: selection is locked/,
    );
    assert.deepEqual(fixture.fillCalls.at(-1), { style: "solid", color: "#123456" });
    assert.deepEqual(fixture.strokeCalls.at(-1), { style: "solid", color: "#654321", thickness: 2 });
    assert.deepEqual(fixture.toolbarFill, { style: "solid", color: "#123456" });
    assert.deepEqual(fixture.toolbarStroke, { style: "solid", color: "#654321", thickness: 2 });
});
