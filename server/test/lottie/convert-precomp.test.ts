import assert from "node:assert/strict";
import { test } from "node:test";
import type { LottieAnimatedTransform, LottieContour, LottieGroup } from "../../src/tools/lottie/model.js";
import { animation, checkedConvert, seconds, shapeItems, shapeTransform, spanAnimation } from "./convert-helpers.js";

test("convert zeros a partially visible MovieClip after its raised remap opacity keys", () => {
    const result = animation([
        "I|0|clip|Clip|movieclip|0|0|2|1|0|0|1|0|0|100|0,3",
        "O|0|0|100",
        "O|1|0|75",
        "A|clip|ClipSymbol|4|0|0",
        "S|0|0|Inner|255|1|0,0;20,0;20,10;0,10",
        "S|1|0|Inner|255|1|0,0;20,0;20,10;0,10",
        "S|2|0|Inner|255|1|0,0;20,0;20,10;0,10",
        "S|3|0|Inner|255|1|0,0;20,0;20,10;0,10",
    ]);
    const instance = result.animation.layers.find(({ ty }) => ty === 0);
    assert.ok(instance);
    assert.deepEqual(instance.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], h: 1 },
            { t: 1, s: [75], h: 1 },
            { t: 2, s: [0] },
        ],
    });
});

test("convert zeros a constant-alpha MovieClip after its raised remap opacity", () => {
    const result = animation([
        "I|0|clip|Clip|movieclip|0|0|2|1|0|0|1|0|0|50|0,3",
        "A|clip|ClipSymbol|4|0|0",
        "S|0|0|Inner|255|1|0,0;20,0;20,10;0,10",
        "S|1|0|Inner|255|1|0,0;20,0;20,10;0,10",
        "S|2|0|Inner|255|1|0,0;20,0;20,10;0,10",
        "S|3|0|Inner|255|1|0,0;20,0;20,10;0,10",
    ]);
    const instance = result.animation.layers.find(({ ty }) => ty === 0);
    assert.ok(instance);
    assert.deepEqual(instance.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [50], h: 1 },
            { t: 2, s: [0] },
        ],
    });
});

test("convert emits one shared precomp asset per symbol and a precomp layer per instance", () => {
    const result = animation([
        "I|0|outer|Outer|loop|0|0|3|1|0|0|1|50|100|100",
        "A|outer|OuterSymbol|1|0|0",
        "S|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10",
    ]);
    const path = {
        c: true,
        v: [
            [0, 0],
            [20, 0],
            [20, 10],
            [0, 10],
        ],
        i: [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
        ],
        o: [
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
        ],
    };
    const expected = {
        v: "5.12.2",
        fr: 24,
        ip: 0,
        op: 3,
        w: 550,
        h: 400,
        nm: "movie",
        ddd: 0,
        assets: [
            {
                id: "comp_outer",
                nm: "OuterSymbol",
                fr: 24,
                w: 550,
                h: 400,
                layers: [
                    {
                        ddd: 0,
                        ind: 1,
                        ty: 4,
                        nm: "Rectangle",
                        sr: 1,
                        ks: {
                            o: { a: 0, k: 100 },
                            r: { a: 0, k: 0 },
                            p: { a: 0, k: [0, 0, 0] },
                            a: { a: 0, k: [0, 0, 0] },
                            s: { a: 0, k: [100, 100, 100] },
                        },
                        ao: 0,
                        shapes: [
                            {
                                ty: "sh",
                                ks: {
                                    a: 1,
                                    k: [
                                        { t: 0, s: [path], h: 1 },
                                        { t: 1, s: [path] },
                                    ],
                                },
                                nm: "Contour",
                                mn: "ADBE Vector Shape - Group",
                                hd: false,
                            },
                            {
                                ty: "fl",
                                c: {
                                    a: 1,
                                    k: [
                                        { t: 0, s: [0, 0, 1, 1], h: 1 },
                                        { t: 1, s: [0, 0, 1, 1] },
                                    ],
                                },
                                o: {
                                    a: 1,
                                    k: [
                                        { t: 0, s: [100], h: 1 },
                                        { t: 1, s: [100] },
                                    ],
                                },
                                r: 1,
                                nm: "Fill",
                                mn: "ADBE Vector Graphic - Fill",
                                hd: false,
                            },
                            {
                                ty: "tr",
                                p: { a: 0, k: [0, 0] },
                                a: { a: 0, k: [0, 0] },
                                s: { a: 0, k: [100, 100] },
                                r: { a: 0, k: 0 },
                                o: { a: 0, k: 100 },
                                sk: { a: 0, k: 0 },
                                sa: { a: 0, k: 0 },
                                nm: "Transform",
                            },
                        ],
                        ip: 0,
                        op: 1,
                        st: 0,
                        bm: 0,
                    },
                ],
            },
        ],
        layers: [
            {
                ddd: 0,
                ind: 1,
                ty: 0,
                nm: "Outer",
                sr: 1,
                ks: {
                    o: { a: 0, k: 100 },
                    r: { a: 0, k: 0 },
                    p: { a: 0, k: [50, 100, 0] },
                    a: { a: 0, k: [0, 0, 0] },
                    s: { a: 0, k: [100, 100, 100] },
                },
                ao: 0,
                refId: "comp_outer",
                w: 550,
                h: 400,
                // A one-frame asset must freeze: otherwise the precomp renders only at frame 0.
                tm: { a: 0, k: 0.001 / 24 },
                ip: 0,
                op: 3,
                st: 0,
                bm: 0,
            },
        ],
    };
    const wrappedLayer: { shapes: unknown } = expected.assets[0].layers[0];
    const shapes = wrappedLayer.shapes;
    wrappedLayer.shapes = [
        {
            ty: "gr",
            it: shapes,
            nm: "Group",
            np: 3,
            cix: 2,
            bm: 0,
            ix: 1,
            mn: "ADBE Vector Group",
            hd: false,
        },
    ];
    assert.deepEqual(result.animation, expected);
    assert.deepEqual(result.diagnostics, []);
});

test("convert nests precomp references for symbols containing symbols", () => {
    const result = animation([
        "I|0|outer|Outer|loop|0|0|3|1|0|0|1|50|100|100",
        "A|outer|OuterSymbol|2|0|0",
        "S|0|0|OuterLayer|255|1|0,0;20,0;20,10;0,10",
        "I|1|inner|Inner|loop|0|0|2|2|0|0|2|40|20|100",
        "A|inner|InnerSymbol|1|0|0",
        "S|0|0|InnerLayer|#00ff0080|1|0,0;5,0;5,5;0,5",
    ]);
    assert.deepEqual(
        result.animation.assets.map(({ id, nm }) => [id, nm]),
        [
            ["comp_outer", "OuterSymbol"],
            ["comp_inner", "InnerSymbol"],
        ],
    );
    // The nested instance is a precomp layer inside the outer asset, not a vector group.
    assert.deepEqual(
        result.animation.assets[0].layers.map(({ nm, ty, refId }) => [nm, ty, refId]),
        [
            ["Rectangle", 4, undefined],
            ["Inner", 0, "comp_inner"],
        ],
    );
    assert.deepEqual(result.animation.assets[0].layers[1].tm, { a: 0, k: 0.001 / 24 });
    assert.equal(result.animation.layers[0].refId, "comp_outer");
    // A two-frame asset loops inside a three-frame stage: 0, 1, 0.
    const rootTm = result.animation.layers[0].tm;
    assert.ok(rootTm?.a === 1);
    assert.deepEqual(
        rootTm.k.map(({ t, s }) => [t, s]),
        [
            [0, [seconds(0)]],
            [1, [seconds(1)]],
            [2, [seconds(0)]],
        ],
    );
});

test("convert carries Graphic firstFrame and playback as a precomp time remap", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|6|0|5",
            "I|0|sym|Loop|loop|1|0|6|1|0|0|1|0|0|100",
            "I|1|sym|Once|once|2|0|6|1|0|0|1|0|0|100",
            "I|2|sym|Single|single|3|0|6|1|0|0|1|0|0|100",
            "A|sym|Sym|4|0|0",
            "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        ].join("\n"),
    );
    /**
     * Reads one instance layer's playback remap for assertions.
     * @param index Layer index in the root comp.
     * @returns Time keys, or the static remap value.
     */
    const remap = (index: number) => {
        const tm = result.animation.layers[index].tm;
        assert.ok(tm);
        return tm.a === 1 ? tm.k.map(({ t, s }) => [t, s]) : tm;
    };
    // Loop from frame 1: 1, 2, 3, 0, 1, 2 over six stage frames.
    assert.deepEqual(remap(0), [
        [0, [seconds(1)]],
        [2, [seconds(3)]],
        [3, [seconds(0)]],
        [5, [seconds(2)]],
    ]);
    // Play once from frame 2: 2, 3, then holds the last frame.
    assert.deepEqual(remap(1), [
        [0, [seconds(2)]],
        [1, [seconds(3)]],
        [5, [seconds(3)]],
    ]);
    // Single frame 3, with the same sub-frame bias as an animated remap.
    assert.deepEqual(remap(2), { a: 0, k: 3.001 / 24 });
    // The asset itself stays in symbol-local frames.
    assert.equal(result.animation.assets[0].layers[0].op, 4);
    // lottie-web clamps a remap value equal to the layer op, so op rises above the symbol frame.
    const clamped = animation([
        "I|0|sym|Sym|single|3|0|3|1|0|0|1|0|0|100",
        "A|sym|Sym|4|0|0",
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
    ]);
    assert.equal(clamped.animation.layers[0].op, 4);
});

test("convert clips a partially exposed instance to its visible range", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|6|0|5",
            "I|0|sym|Sym|loop|0|2|5|1|0|0|1|0|0|100",
            "A|sym|Sym|3|0|0",
            "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        ].join("\n"),
    );
    const layer = result.animation.layers[0];
    assert.equal(layer.ty, 0);
    assert.equal(layer.refId, "comp_sym");
    // The row's visible range becomes the precomp layer's ip/op; the definition stays shared.
    assert.equal(layer.ip, 2);
    assert.equal(layer.op, 5);
    assert.equal(result.animation.assets.length, 1);
    // Playback starts at the appearance frame: symbol frames 0, 1, 2 across parent frames 2-4.
    const tm = layer.tm;
    assert.ok(tm?.a === 1);
    assert.deepEqual(
        tm.k.map(({ t, s }) => [t, s]),
        [
            [0, [seconds(0)]],
            [2, [seconds(0)]],
            [4, [seconds(2)]],
            [5, [seconds(0)]],
        ],
    );
    // No opacity channel is needed while the remap stays inside the visible range.
    assert.deepEqual(layer.ks.o, { a: 0, k: 100 });
    assert.throws(
        () =>
            animation([
                "I|0|sym|Sym|loop|0|0|9|1|0|0|1|0|0|100",
                "A|sym|Sym|3|0|0",
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
            ]),
        /invalid Lottie symbol instance/,
    );
});

test("convert hides precomp frames when a remap raises the layer op past the visible range", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|6|0|5",
            "I|0|sym|Sym|single|4|0|1|1|0|0|1|0|0|100",
            "A|sym|Sym|5|0|0",
            "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        ].join("\n"),
    );
    const layer = result.animation.layers[0];
    assert.equal(layer.ip, 0);
    // lottie-web clamps a remap value at the layer op, so op rises above symbol frame 4.
    assert.equal(layer.op, 5);
    // The frames past the one-frame exposure stay hidden.
    assert.deepEqual(layer.ks.o, {
        a: 1,
        k: [
            { t: 0, s: [100], h: 1 },
            { t: 1, s: [0] },
        ],
    });
});

test("convert biases a constant time remap at a non-24 frame rate", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|25|550|400|3|0|2",
            "I|0|sym|Sym|single|3|0|3|1|0|0|1|0|0|100",
            "A|sym|Sym|4|0|0",
            "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        ].join("\n"),
    );
    const layer = result.animation.layers[0];
    assert.deepEqual(layer.tm, { a: 0, k: 3.001 / 25 });
});

test("convert converts a symbol's inner E and G spans in its own timeline", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|6|0|5",
            "I|0|sym|Sym|loop|1|0|6|1|0|0|1|0|0|100",
            "A|sym|Sym|4|0|0",
            "S|0|0|Tween|16711680|1|0,0;10,0;10,10;0,10",
            "S|1|0|Tween|16711680|1|10,0;20,0;20,10;10,10",
            "S|2|0|Tween|16711680|1|20,0;30,0;30,10;20,10",
            "S|3|0|Tween|16711680|1|30,0;40,0;40,10;30,10",
            "E|0|3|0|0",
            "S|0|1|Spin|16711680|1|0,0;10,0;10,10;0,10",
            "G|0|3|1|0|0|0|0|0|0|1|1|30|0|90|1|1|Layer",
        ].join("\n"),
    );
    const asset = result.animation.assets[0];
    assert.equal(asset.id, "comp_sym");
    assert.equal(asset.layers.length, 2);
    // The compact E path keeps two symbol-local keys.
    const tween = shapeItems(asset.layers[0]).find((item): item is LottieContour => item.ty === "sh");
    assert.deepEqual(tween?.ks.a === 1 ? tween.ks.k.map(({ t }) => t) : [], [0, 3]);
    // The rotating G span animates its group transform in symbol-local frames.
    const spin = asset.layers[1].shapes?.find((item): item is LottieGroup => item.ty === "gr");
    const transform = spin?.it.find((item): item is LottieAnimatedTransform => item.ty === "tr" && item.p.a === 1);
    assert.deepEqual(
        transform?.r.k.map(({ t, s, e }) => [t, s, e]),
        [
            [0, [0], [90]],
            [3, [90], undefined],
        ],
    );
    // The instance remaps stage time to the symbol timeline (stored in seconds, as lottie-web reads it).
    assert.deepEqual(result.animation.layers[0].tm, {
        a: 1,
        k: [
            { t: 0, s: [seconds(1)], o: { x: 1 / 3, y: 1 / 3 }, i: { x: 2 / 3, y: 2 / 3 } },
            { t: 2, s: [seconds(3)], o: { x: 1 / 3, y: 1 / 3 }, i: { x: 2 / 3, y: 2 / 3 } },
            { t: 3, s: [seconds(0)], o: { x: 1 / 3, y: 1 / 3 }, i: { x: 2 / 3, y: 2 / 3 } },
            { t: 5, s: [seconds(2)] },
        ],
    });
    assert.deepEqual(result.diagnostics, []);
});

test("convert applies a G span on an instance slot to the precomp layer transform", () => {
    const result = spanAnimation([
        "I|0|sym|Sym|loop|0|0|10|1|0|0|1|0|0|100",
        "G|0|5|0|0|10|20|30|40|0|1|1|50|60|90|1|1|sym",
        "A|sym|Sym|1|0|0",
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
    ]);
    const layer = result.animation.layers[0];
    assert.equal(layer.ty, 0);
    assert.equal(layer.refId, "comp_sym");
    // The pivot and the eased world positions become the layer transform, not a vector group.
    assert.deepEqual(layer.ks.a.a === 0 ? layer.ks.a.k : layer.ks.a, [10, 20]);
    const position = layer.ks.p as { a: 1; k: { t: number; s: number[]; e?: number[] }[] };
    assert.deepEqual(
        position.k.map(({ t, s, e }) => [t, s, e]),
        [
            [0, [30, 40], [50, 60]],
            [5, [50, 60], undefined],
        ],
    );
    const rotation = layer.ks.r as { a: 1; k: { t: number; s: number[]; e?: number[] }[] };
    assert.deepEqual(
        rotation.k.map(({ t, s, e }) => [t, s, e]),
        [
            [0, [0], [90]],
            [5, [90], undefined],
        ],
    );
    assert.deepEqual(result.animation.layers[0].shapes, undefined, "the instance layer carries no vector path");
    assert.deepEqual(result.diagnostics, []);
});

test("convert applies a non-rotating G span to a precomp layer with constant rotation", () => {
    // The JSFL routes a non-rotating Classic span on a nested Graphic here: the origin pivot makes
    // the eased position exact, and rotation stays one value.
    const result = spanAnimation([
        "I|0|sym|Sym|loop|0|0|10|1|0|0|1|0|0|100",
        "G|0|5|0|0|0|0|30|40|0|1|1|50|40|0|1|1|sym",
        "A|sym|Sym|1|0|0",
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
    ]);
    const layer = result.animation.layers[0];
    assert.equal(layer.ty, 0);
    assert.equal(layer.refId, "comp_sym");
    assert.deepEqual(layer.ks.a.a === 0 ? layer.ks.a.k : layer.ks.a, [0, 0]);
    const position = layer.ks.p as { a: 1; k: { t: number; s: number[]; e?: number[] }[] };
    assert.deepEqual(
        position.k.map(({ t, s, e }) => [t, s, e]),
        [
            [0, [30, 40], [50, 40]],
            [5, [50, 40], undefined],
        ],
    );
    const rotation = layer.ks.r as { a: 1; k: { t: number; s: number[]; e?: number[] }[] };
    assert.deepEqual(
        rotation.k.map(({ t, s, e }) => [t, s, e]),
        [
            [0, [0], [0]],
            [5, [0], undefined],
        ],
    );
    assert.deepEqual(result.diagnostics, []);
});

test("convert refuses a slot shared by a contour and an instance", () => {
    assert.throws(
        () =>
            spanAnimation([
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "I|0|sym|Sym|loop|0|0|10|1|0|0|1|0|0|100",
                "G|0|5|0|0|0|0|0|0|0|1|1|30|0|0|1|1|sym",
                "A|sym|Sym|1|0|0",
                "S|0|0|Other|16711680|1|0,0;10,0;10,10;0,10",
            ]),
        /both a contour and a symbol instance in Lottie slot 0:0/,
    );
});

test("convert shifts a symbol asset by its viewport offset and compensates the instance anchor", () => {
    const result = animation([
        "I|0|sym|Sym|loop|0|0|3|1|0|0|1|50|100|100",
        "A|sym|Sym|1|20|10",
        "S|0|0|Layer|16711680|1|-20,-10;10,-10;10,10;-20,10",
    ]);
    const asset = result.animation.assets[0];
    // The asset grows by the offset and its top-level content moves into the viewport.
    assert.equal(asset.w, 570);
    assert.equal(asset.h, 410);
    // The wrapper transform stays neutral; the shape layer position carries the viewport shift.
    assert.equal(asset.layers[0].shapes?.[0]?.ty, "gr");
    assert.deepEqual(shapeTransform(asset.layers[0])?.p.k, [20, 10]);
    assert.deepEqual(asset.layers[0].ks.p.k, [0, 0, 0]);
    // The instance anchor takes the same shift, so the rendered position is unchanged.
    const layer = result.animation.layers[0];
    assert.deepEqual(layer.ks.a.k, [20, 10, 0]);
    assert.deepEqual(layer.ks.p.k, [50, 100, 0]);
    assert.equal(layer.w, 570);
    assert.equal(layer.h, 410);
});

test("convert shifts a G-animated instance anchor by the symbol viewport offset", () => {
    const result = spanAnimation([
        "I|0|sym|Sym|loop|0|0|10|1|0|0|1|0|0|100",
        "G|0|5|0|0|10|20|30|40|0|1|1|50|60|90|1|1|sym",
        "A|sym|Sym|1|20|10",
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
    ]);
    const layer = result.animation.layers[0];
    // The pivot moves by the offset while the eased world position keys stay in parent space.
    assert.deepEqual(layer.ks.a.k, [30, 30]);
    const position = layer.ks.p as { a: 1; k: { t: number; s: number[] }[] };
    assert.deepEqual(
        position.k.map(({ t, s }) => [t, s]),
        [
            [0, [30, 40]],
            [5, [50, 60]],
        ],
    );
    assert.deepEqual(shapeTransform(result.animation.assets[0].layers[0])?.p.k, [20, 10]);
});

test("convert composes parent and child viewport offsets in a nested definition", () => {
    const result = animation([
        "I|0|outer|Outer|loop|0|0|3|1|0|0|1|0|0|100",
        "A|outer|Outer|1|10|5",
        "I|0|inner|Inner|loop|0|0|1|1|0|0|1|0|0|100",
        "A|inner|Inner|1|20|7",
        "S|0|0|Layer|16711680|1|-20,-10;10,-10;10,10;-20,10",
    ]);
    const outer = result.animation.assets[0];
    const inner = result.animation.assets[1];
    // The parent asset shifts its nested instance position, and the anchor compensates the child.
    assert.deepEqual(outer.layers[0].ks.p.k, [10, 5, 0]);
    assert.deepEqual(outer.layers[0].ks.a.k, [20, 7, 0]);
    assert.equal(outer.w, 560);
    assert.equal(outer.h, 405);
    // The child's wrapper transform stays neutral and the layer position carries its own offset.
    assert.deepEqual(shapeTransform(inner.layers[0])?.p.k, [20, 7]);
    assert.deepEqual(inner.layers[0].ks.p.k, [0, 0, 0]);
    assert.equal(inner.w, 570);
    assert.equal(inner.h, 407);
    // The root instance compensates only the outer definition's offset.
    assert.deepEqual(result.animation.layers[0].ks.a.k, [10, 5, 0]);
});

test("convert accepts Animate's rounded rotation matrices and rejects real shear", () => {
    // A real Animate rotation at scale ~1.3 reads back with cross-term rounding whose relative
    // magnitude is ~7.7e-6: above the old 1e-6 bound, below the unified 1e-4 bound.
    const rounded = animation([
        "I|0|sym|Sym|loop|0|0|3|0.3311004638671875|1.254852294921875|-1.2558746337890625|0.33135986328125|50|100|100",
        "A|sym|Sym|1|0|0",
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
    ]);
    assert.equal(
        rounded.animation.layers[0].ks.r.k,
        (Math.atan2(1.254852294921875, 0.3311004638671875) * 180) / Math.PI,
    );
    // Non-isotropic scale with a ~1-degree shear: the relative shear (1.7e-2) stays above 1e-4.
    assert.throws(
        () =>
            animation([
                "I|0|sym|Sym|loop|0|0|3|100|0|0.0001745|0.01|50|100|100",
                "A|sym|Sym|1|0|0",
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
            ]),
        /sheared Lottie symbol matrix/,
    );
});
