import assert from "node:assert/strict";
import { test } from "node:test";
import { animation, checkedConvert, contourKeys, seconds } from "./convert-helpers.js";

test("convert surfaces symbol diagnostics in their symbol-local frames", () => {
    const result = animation([
        "I|0|sym|Sym|loop|0|0|3|1|0|0|1|0|0|100",
        "A|sym|Sym|1|0|0",
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "D|0|Layer|tween-baked|classic",
    ]);
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Layer", kind: "tween-baked", reason: "classic" }]);
});

test("convert replays a MovieClip's simulated playhead as a precomp time remap", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|6|0|5",
            "I|0|sym|Loop|movieclip|0|0|6|1|0|0|1|0|0|100|0,1,2,0,1,2",
            "I|1|sym|Stop|movieclip|0|0|6|1|0|0|1|0|0|100|0,1,2,2,2,2",
            "A|sym|Sym|3|0|0",
            "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        ].join("\n"),
    );
    /**
     * Reads one instance layer's playback remap for assertions.
     * @param index Layer index in the root comp.
     * @returns Time keys.
     */
    const remap = (index: number) => {
        const tm = result.animation.layers[index].tm;
        assert.ok(tm?.a === 1);
        return tm.k.map(({ t, s }) => [t, s]);
    };
    // Runtime looping over the three-frame definition: 0, 1, 2, 0, 1, 2.
    assert.deepEqual(remap(0), [
        [0, [seconds(0)]],
        [2, [seconds(2)]],
        [3, [seconds(0)]],
        [5, [seconds(2)]],
    ]);
    // A stop() on the definition's third frame holds that frame.
    assert.deepEqual(remap(1), [
        [0, [seconds(0)]],
        [2, [seconds(2)]],
        [5, [seconds(2)]],
    ]);
    // The shared definition stays in its own local frames.
    assert.equal(result.animation.assets[0].layers[0].op, 3);
});

test("convert orders stage contours and symbol instances by sibling index", () => {
    const result = animation([
        "S|0|1|Stage|16711680|1|0,0;10,0;10,10;0,10",
        "I|0|outer|Outer|loop|0|0|3|1|0|0|1|50|100|100",
        "A|outer|OuterSymbol|1|0|0",
        "S|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10",
    ]);
    assert.deepEqual(
        result.animation.layers.map(({ nm, ind }) => [nm, ind]),
        [
            ["Outer", 3],
            ["Rectangle", 2],
        ],
    );
});

test("convert refuses sheared, degenerate and cyclic symbol instances", () => {
    /**
     * Places one instance and defines the symbol it references.
     * @param instance Stage instance row.
     * @returns Wire rows after the metadata.
     */
    const rows = (instance: string) => [
        instance,
        "A|outer|OuterSymbol|1|0|0",
        "S|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10",
    ];
    assert.throws(
        () => animation(rows("I|0|outer|Outer|loop|0|0|3|1|0.5|0|1|0|0|100")),
        /sheared Lottie symbol matrix/,
    );
    assert.throws(
        () => animation(rows("I|0|outer|Outer|loop|0|0|3|0|0|0|1|0|0|100")),
        /degenerate Lottie symbol matrix/,
    );
    assert.throws(
        () =>
            animation([
                "I|0|loop|Loop|loop|0|0|1|1|0|0|1|0|0|100",
                "A|loop|LoopSymbol|1|0|0",
                "I|0|loop|Self|loop|0|0|1|1|0|0|1|0|0|100",
            ]),
        /cyclic Lottie symbol/,
    );
});

test("five instances of one symbol share a precomp at or below 13% of the baked size", () => {
    const frameCount = 60;
    const rows = [`META|/tmp/movie.fla|movie.fla|24|550|400|${frameCount}|0|${frameCount - 1}`];
    // Baked baseline: five instances per frame, two of them rotating and translating.
    const corners = [
        [0, 0],
        [40, 0],
        [40, 20],
        [0, 20],
    ];
    for (let frame = 0; frame < frameCount; frame++) {
        for (let index = 0; index < 5; index++) {
            let rotation = 0;
            let tx = 0;
            if (index === 0) {
                rotation = 15 * (frame / (frameCount - 1));
                tx = frame * 2;
            } else if (index === 2) {
                rotation = 30 * (frame / (frameCount - 1));
                tx = frame * 3;
            }
            const radians = (rotation * Math.PI) / 180;
            const ty = index * 80;
            const points = corners.map(([x, y]) => [
                x * Math.cos(radians) - y * Math.sin(radians) + tx,
                x * Math.sin(radians) + y * Math.cos(radians) + ty,
            ]);
            rows.push(`S|${frame}|${index}|Layer|16711680|1|${points.map((point) => point.join(",")).join(";")}`);
        }
    }
    const bakedBytes = Buffer.byteLength(JSON.stringify(checkedConvert(rows.join("\n")).animation));
    // Hierarchy: one shared asset and five instance rows, two carrying a two-key group transform.
    const hierarchyRows = [`META|/tmp/movie.fla|movie.fla|24|550|400|${frameCount}|0|${frameCount - 1}`];
    for (let index = 0; index < 5; index++) {
        hierarchyRows.push(`I|${index}|sym|Instance${index}|loop|0|0|${frameCount}|1|0|0|1|0|${index * 80}|100`);
    }
    hierarchyRows.push(
        "G|0|59|0|0|0|0|0|0|0|1|1|118|0|15|1|1|sym",
        "G|0|59|2|0|0|0|0|0|0|1|1|177|0|30|1|1|sym",
        "A|sym|Sym|1|0|0",
        "S|0|0|Layer|16711680|1|0,0;40,0;40,20;0,20",
    );
    const hierarchy = checkedConvert(hierarchyRows.join("\n")).animation;
    const hierarchyBytes = Buffer.byteLength(JSON.stringify(hierarchy));
    assert.equal(hierarchy.assets.length, 1, "one shared precomp asset");
    assert.equal(hierarchy.layers.filter(({ refId }) => refId === "comp_sym").length, 5, "all five instances share it");
    assert.ok(
        hierarchyBytes <= bakedBytes * 0.13,
        `five-instance hierarchy ${hierarchyBytes} B is above 13% of baked ${bakedBytes} B`,
    );
});

test("non-rotating Classic span keeps its compact path under the 1,262 B baseline", () => {
    const rows = ["META|/tmp/movie.fla|movie.fla|24|550|400|60|0|59"];
    for (let frame = 0; frame < 60; frame++) {
        const x = 10 + frame * 20;
        rows.push(
            `S|${frame}|0|Layer|16711680|1|${x},20;${x + 60 + frame},20;${x + 60 + frame},${60 + frame};${x},${60 + frame}`,
        );
    }
    rows.push("E|0|59|0|0");
    const result = checkedConvert(rows.join("\n"));
    assert.deepEqual(
        contourKeys(result).map(({ t }) => t),
        [0, 59],
    );
    const bytes = Buffer.byteLength(JSON.stringify(result.animation));
    // Each shape layer now carries one gr wrapper.
    assert.ok(bytes <= 1262, `E-row output grew to ${bytes} B`);
});
