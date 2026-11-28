import assert from "node:assert/strict";
import { test } from "node:test";
import type { convert } from "../../src/tools/lottie/convert.js";
import type { LottieAnimatedTransform, LottieContour, LottieGroup } from "../../src/tools/lottie/model.js";
import { groupedTransform } from "../../src/tools/lottie/properties.js";
import type { GroupSpan } from "../../src/tools/lottie/protocol.js";
import {
    animation,
    checkedConvert,
    contourKeys,
    groupedTransformKeys,
    sampleTransform,
    spanAnimation,
} from "./convert-helpers.js";

test("convert emits a G span as a local path inside an animated transform group", () => {
    const result = animation([
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "S|2|0|Layer|16711680|1|20,30;30,30;30,40;20,40",
        "G|0|2|0|25|10|20|30|40|0|1|1|40|50|90|2|0.5|Layer",
    ]);
    const group = result.animation.layers[0].shapes?.find((item): item is LottieGroup => item.ty === "gr");
    assert.ok(group?.it);
    const path = group.it.find((item): item is LottieContour => item.ty === "sh");
    const fill = group.it.find((item) => item.ty === "fl");
    const transform = group.it.find((item): item is LottieAnimatedTransform => item.ty === "tr" && item.p.a === 1);
    assert.equal(path?.ks.a, 0);
    assert.deepEqual(path?.ks.k, {
        c: true,
        v: [
            [0, 0],
            [10, 0],
            [10, 10],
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
    });
    assert.deepEqual(fill, {
        ty: "fl",
        c: { a: 0, k: [1, 0, 0, 1] },
        o: { a: 0, k: 100 },
        r: 1,
        nm: "Fill",
        mn: "ADBE Vector Graphic - Fill",
        hd: false,
    });
    assert.deepEqual(transform?.a.k, [10, 20]);
    assert.deepEqual(
        transform?.p.k.map(({ t, s, e, o, i }) => ({
            t,
            s,
            ...(e ? { e, o, i } : {}),
        })),
        [
            {
                t: 0,
                s: [30, 40],
                e: [40, 50],
                o: { x: 1 / 3, y: (1 + 0.25) / 3 },
                i: { x: 2 / 3, y: (2 + 0.25) / 3 },
            },
            { t: 2, s: [40, 50] },
        ],
    );
    assert.deepEqual(transform?.r.k[0], {
        t: 0,
        s: [0],
        e: [90],
        o: { x: 1 / 3, y: 5 / 12 },
        i: { x: 2 / 3, y: 3 / 4 },
    });
    assert.deepEqual(transform?.s.k[0].s, [100, 100]);
    assert.deepEqual(transform?.s.k[0].e, [200, 50]);
    for (const property of [transform?.p, transform?.s, transform?.r]) {
        assert.ok(property && property.k.length === 2);
        assert.deepEqual(Object.keys(property.k[0]).sort(), ["e", "i", "o", "s", "t"]);
        assert.deepEqual(Object.keys(property.k[1]).sort(), ["s", "t"]);
        assert.deepEqual(property.k[1].s, property.k[0].e);
    }
});

test("convert merges multiple and partial G spans into one animated transform", () => {
    /**
     * Converts test wire rows with a chosen timeline length.
     * @param frameCount Number of zero-based timeline frames.
     * @param rows Extraction records.
     * @param end Last exported frame (defaults to the timeline end).
     * @returns Converted animation.
     */
    const run = (frameCount: number, rows: string[], end = frameCount - 1) =>
        checkedConvert([`META|/tmp/movie.fla|movie.fla|24|550|400|${frameCount}|0|${end}`, ...rows].join("\n"));
    /**
     * Reads the first layer's animated group transform and its static path.
     * @param result Converted animation.
     * @returns Position, scale, and rotation keys.
     */
    const keysOf = (result: ReturnType<typeof convert>) => {
        const group = result.animation.layers[0].shapes?.find((item): item is LottieGroup => item.ty === "gr");
        assert.ok(group);
        const path = group.it.find((item): item is LottieContour => item.ty === "sh");
        assert.equal(path?.ks.a, 0, "a grouped slot holds one local path");
        const transform = group.it.find((item): item is LottieAnimatedTransform => item.ty === "tr" && item.p.a === 1);
        assert.ok(transform);
        return { position: transform.p.k, scale: transform.s.k, rotation: transform.r.k };
    };
    /**
     * Reports each key's time and values.
     * @param keys Transform keyframes.
     * @returns Key summaries without absent values or keys.
     */
    const summary = (keys: { t: number; s: number[]; e?: number[]; h?: number }[]) =>
        keys.map(({ t, s, e, h }) => ({ t, s, ...(e ? { e } : {}), ...(h ? { h } : {}) }));

    // Adjacent spans share their endpoint key: N spans produce N+1 keys for one layer.
    const adjacent = run(6, [
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
        "G|2|5|0|0|0|0|10|0|0|1|1|30|0|0|1|1|Layer",
    ]);
    const shared = keysOf(adjacent);
    assert.deepEqual(summary(shared.position), [
        { t: 0, s: [0, 0], e: [10, 0] },
        { t: 2, s: [10, 0], e: [30, 0] },
        { t: 5, s: [30, 0] },
    ]);
    assert.deepEqual(shared.position[0].o, { x: 1 / 3, y: 1 / 3 });
    assert.deepEqual(shared.position[1].e, shared.position[2].s);
    assert.deepEqual(adjacent.diagnostics, []);

    // A partial range holds the start pose before the first span and the end pose in a gap.
    // The gap key is a hold (`h`): lottie-web ends each segment at the next keyframe's `s`, so
    // `e === s` would still ramp toward the next span's pose.
    const partial = run(8, [
        "S|2|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "G|2|4|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
        "G|5|7|0|0|0|0|20|0|0|1|1|30|0|0|1|1|Layer",
    ]);
    assert.deepEqual(summary(keysOf(partial).position), [
        { t: 0, s: [0, 0], e: [0, 0] },
        { t: 2, s: [0, 0], e: [10, 0] },
        { t: 4, s: [10, 0], h: 1 },
        { t: 5, s: [20, 0], e: [30, 0] },
        { t: 7, s: [30, 0] },
    ]);
    assert.deepEqual(partial.diagnostics, []);

    // Each span continues the previous unwrapped rotation so the shared key cannot spin backwards.
    const wrapped = run(6, [
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "G|0|2|0|0|0|0|0|0|350|1|1|10|0|370|1|1|Layer",
        "G|2|5|0|0|0|0|10|0|10|1|1|30|0|30|1|1|Layer",
    ]);
    assert.deepEqual(summary(keysOf(wrapped).rotation), [
        { t: 0, s: [350], e: [370] },
        { t: 2, s: [370], e: [390] },
        { t: 5, s: [390] },
    ]);

    // A span may end past the exported range; its terminal key still drives the visible frames.
    const clipped = run(
        8,
        ["S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10", "G|0|5|0|0|0|0|0|0|0|1|1|50|90|0|1|1|Layer"],
        3,
    );
    assert.deepEqual(summary(keysOf(clipped).position), [
        { t: 0, s: [0, 0], e: [50, 90] },
        { t: 5, s: [50, 90] },
    ]);
});

test("convert prefers the next span's source pose on a shared adjacent key", () => {
    const result = spanAnimation([
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        // The spans disagree by 0.4 px at the shared frame, inside the 0.5 px group tolerance.
        "G|0|2|0|0|0|0|0|0|0|1|1|10.4|0|0|1|1|Layer",
        "G|2|5|0|0|0|0|10|0|0|1|1|30|0|0|1|1|Layer",
    ]);
    const position = groupedTransformKeys(result).position;
    assert.deepEqual(
        position.map(({ t, s, e, h }) => ({ t, s, ...(e ? { e } : {}), ...(h ? { h } : {}) })),
        [
            { t: 0, s: [0, 0], e: [10.4, 0] },
            { t: 2, s: [10, 0], e: [30, 0] },
            { t: 5, s: [30, 0] },
        ],
    );
});

test("convert refuses adjacent spans whose shared frame disagrees beyond group tolerances", () => {
    /**
     * Converts a first span plus a caller-supplied adjacent span.
     * @param second Second G row.
     * @returns Converted animation, or throws for an inconsistent row set.
     */
    const disagreeing = (second: string) =>
        spanAnimation([
            "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
            "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
            second,
        ]);
    // 2 px breaks the 0.5 px position tolerance; 2 degrees breaks the 1 degree rotation one.
    assert.throws(() => disagreeing("G|2|5|0|0|0|0|12|0|0|1|1|30|0|0|1|1|Layer"), /disagree at shared frame 2/);
    assert.throws(() => disagreeing("G|2|5|0|0|0|0|10|0|2|1|1|30|0|2|1|1|Layer"), /disagree at shared frame 2/);
    // Anchors differ by 1 px, so the spans cannot share the layer-wide pivot fit.
    assert.throws(
        () =>
            spanAnimation([
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
                "G|2|5|0|0|1|0|10|0|0|1|1|30|0|0|1|1|Layer",
            ]),
        /different pivots/,
    );
});

test("convert rejects a slot that carries both compact and group spans", () => {
    assert.throws(
        () =>
            spanAnimation([
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "G|0|5|0|0|0|0|0|0|0|1|1|30|0|0|1|1|Layer",
                "E|0|5|0|0",
            ]),
        /both ease and group spans/,
    );
});

test("convert unwraps a span start to the shortest local join across the 180-degree boundary", () => {
    // The first span ends at 170; the second starts at the same pose written as -170, so it joins at 190.
    const wrapped = spanAnimation([
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "G|0|3|0|0|0|0|0|0|170|1|1|10|0|170|1|1|Layer",
        "G|6|9|0|0|0|0|-170|0|-170|1|1|20|0|-150|1|1|Layer",
    ]);
    const rotation = groupedTransformKeys(wrapped).rotation;
    assert.deepEqual(
        rotation.map(({ t, s, e, h }) => ({ t, s, ...(e ? { e } : {}), ...(h ? { h } : {}) })),
        [
            { t: 0, s: [170], e: [170] },
            { t: 3, s: [170], h: 1 },
            { t: 6, s: [190], e: [210] },
            { t: 9, s: [210] },
        ],
    );
    // An exact half-turn join has two equal-length representatives; both written forms settle on 180.
    for (const start of [180, -180]) {
        const result = spanAnimation([
            "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
            "G|0|3|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
            `G|6|9|0|0|0|0|${start}|0|${start}|1|1|20|0|${start}|1|1|Layer`,
        ]);
        const key = groupedTransformKeys(result).rotation[2];
        assert.deepEqual([key.t, key.s, key.e], [6, [180], [180]]);
    }
});

test("convert holds a gap pose until the next span's key", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|11|0|10",
            "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
            // Two half turns with a gap: 0->40, held, then 100->130.
            "G|0|4|0|0|0|0|0|0|0|1|1|40|0|40|1|1|Layer",
            "G|7|10|0|0|0|0|20|0|100|1|1|30|0|130|1|1|Layer",
        ].join("\n"),
    );
    const group = result.animation.layers[0].shapes?.find((item): item is LottieGroup => item.ty === "gr");
    assert.ok(group);
    const transform = group.it.find((item): item is LottieAnimatedTransform => item.ty === "tr" && item.p.a === 1);
    assert.ok(transform);
    for (const property of [transform.p, transform.r, transform.s]) {
        assert.equal(property.k[1].h, 1, "the gap key is a hold");
        assert.equal(property.k[1].e, undefined, "a hold key carries no end value");
    }
    // lottie-web would ramp 40 -> 100 across the gap without `h`; the hold keeps 40 on frames 5-6.
    assert.deepEqual(
        [4, 5, 6, 7, 8, 9, 10].map((frame) => sampleTransform(transform.r.k, frame)[0]),
        [40, 40, 40, 100, 110, 120, 130],
    );
    // Position holds too, even though the next span starts at another position.
    assert.deepEqual(sampleTransform(transform.p.k, 5), [40, 0]);
    assert.deepEqual(sampleTransform(transform.p.k, 6), [40, 0]);
});

test("convert writes an explicit off-pose hold key between spans", () => {
    const result = spanAnimation([
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
        // A degenerate G row: one pose held on frame 3, 40 px and 15 deg away from either span.
        "G|3|3|0|0|0|0|40|0|15|1.3|1.3|40|0|15|1.3|1.3|Layer",
        "G|4|6|0|0|0|0|100|0|30|1|1|130|0|60|1|1|Layer",
    ]);
    const transform = groupedTransformKeys(result);
    assert.deepEqual(
        transform.position.map(({ t, s, e, h }) => ({ t, s, ...(e ? { e } : {}), ...(h ? { h } : {}) })),
        [
            { t: 0, s: [0, 0], e: [10, 0] },
            { t: 2, s: [10, 0], h: 1 },
            { t: 3, s: [40, 0], h: 1 },
            { t: 4, s: [100, 0], e: [130, 0] },
            { t: 6, s: [130, 0] },
        ],
    );
    assert.deepEqual(
        transform.rotation.map(({ t, s, e, h }) => ({ t, s, ...(e ? { e } : {}), ...(h ? { h } : {}) })),
        [
            { t: 0, s: [0], e: [0] },
            { t: 2, s: [0], h: 1 },
            { t: 3, s: [15], h: 1 },
            { t: 4, s: [30], e: [60] },
            { t: 6, s: [60] },
        ],
    );
    // Frames 2 and 3 hold their own pose; the next span still ramps from its start key.
    assert.deepEqual(sampleTransform(transform.position, 2), [10, 0]);
    assert.deepEqual(sampleTransform(transform.position, 3), [40, 0]);
    assert.deepEqual(sampleTransform(transform.position, 5), [115, 0]);
});

test("convert writes a tail hold key after the last span", () => {
    const result = spanAnimation([
        "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
        "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
        "G|3|3|0|0|0|0|40|0|15|1.3|1.3|40|0|15|1.3|1.3|Layer",
    ]);
    const transform = groupedTransformKeys(result);
    assert.deepEqual(
        transform.position.map(({ t, s, e, h }) => ({ t, s, ...(e ? { e } : {}), ...(h ? { h } : {}) })),
        [
            { t: 0, s: [0, 0], e: [10, 0] },
            { t: 2, s: [10, 0], h: 1 },
            { t: 3, s: [40, 0] },
        ],
    );
    assert.deepEqual(
        transform.rotation.map(({ t, s, e, h }) => ({ t, s, ...(e ? { e } : {}), ...(h ? { h } : {}) })),
        [
            { t: 0, s: [0], e: [0] },
            { t: 2, s: [0], h: 1 },
            { t: 3, s: [15] },
        ],
    );
    // The span end key holds until the tail key, and the tail key holds through the range end.
    assert.deepEqual(sampleTransform(transform.position, 2), [10, 0]);
    assert.deepEqual(sampleTransform(transform.position, 3), [40, 0]);
    assert.deepEqual(sampleTransform(transform.position, 9), [40, 0]);
});

test("convert rejects malformed hold rows", () => {
    // A hold row carries one pose, so its two endpoints must agree.
    assert.throws(
        () =>
            spanAnimation([
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
                "G|3|3|0|0|0|0|40|0|15|1.3|1.3|40.1|0|15|1.3|1.3|Layer",
            ]),
        /hold span with different endpoint poses/,
    );
    // A hold cannot hide inside a real span.
    assert.throws(
        () =>
            spanAnimation([
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "G|0|6|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
                "G|3|3|0|0|0|0|40|0|15|1.3|1.3|40|0|15|1.3|1.3|Layer",
            ]),
        /hold span inside a tween span/,
    );
    // A hold cannot share a span endpoint either.
    for (const hold of [
        "G|0|0|0|0|0|0|40|0|15|1.3|1.3|40|0|15|1.3|1.3|Layer",
        "G|2|2|0|0|0|0|40|0|15|1.3|1.3|40|0|15|1.3|1.3|Layer",
    ]) {
        assert.throws(
            () =>
                spanAnimation([
                    "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                    "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
                    hold,
                ]),
            /hold span inside a tween span/,
        );
    }
    // One hold key per frame.
    assert.throws(
        () =>
            spanAnimation([
                "S|0|0|Layer|16711680|1|0,0;10,0;10,10;0,10",
                "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer",
                "G|3|3|0|0|0|0|40|0|15|1.3|1.3|40|0|15|1.3|1.3|Layer",
                "G|3|3|0|0|0|0|40|0|15|1.3|1.3|40|0|15|1.3|1.3|Layer",
            ]),
        /duplicate hold spans/,
    );
});

test("convert pads changing path vertex counts and preserves hold keys", () => {
    const rows = [
        "S|0|0|Layer|16711680|1|0,0,0,0;1,0,1,0;1,1,1,1;0,1,0,1",
        "S|1|0|Layer|16711680|1|0,0,0,0;1,0,1,0;2,0,2,0;2,1,2,1;1,2,1,2;0,1,0,1",
    ];
    const keys = contourKeys(animation(rows));
    assert.equal(keys[0].s[0].v.length, 6);
    assert.deepEqual(
        keys.slice(0, 2).map(({ t, h }) => ({ t, h })),
        [
            { t: 0, h: 1 },
            { t: 1, h: 1 },
        ],
    );
});

test("groupedTransform validates one hold per frame without rescanning every span", () => {
    // A long end-swap bake writes one degenerate G row per old frame; the hold checks index the
    // real spans once instead of scanning every span and every hold per hold. 20,000 frames is
    // ~14 minutes at 24 fps, far past anything Animate authors, and still must finish.
    const frameCount = 20000;
    /**
     * Builds one degenerate G span at a frame.
     * @param frame Zero-based frame.
     * @returns Hold span record.
     */
    const hold = (frame: number): GroupSpan => ({
        start: frame,
        end: frame,
        slot: "0:0",
        ease: 0,
        item: "Clip",
        anchor: { x: 0, y: 0 },
        startTransform: { x: frame, y: frame / 2, rotation: 0, scaleX: 1, scaleY: 1 },
        endTransform: { x: frame, y: frame / 2, rotation: 0, scaleX: 1, scaleY: 1 },
    });
    const transform = groupedTransform(
        Array.from({ length: frameCount }, (_, frame) => hold(frame)),
        "0:0",
    );
    assert.equal(transform.p.k.length, frameCount);
    assert.deepEqual([transform.p.k[0].t, transform.p.k.at(-1)?.t], [0, frameCount - 1]);
    assert.deepEqual(transform.p.k.at(-1)?.s, [frameCount - 1, (frameCount - 1) / 2]);
});
