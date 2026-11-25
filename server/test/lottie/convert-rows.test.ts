import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import type { LottiePaint } from "../../src/tools/lottie/model.js";
import { animation, assertAnimatedKeys, contourKeys, rectangle } from "./convert-helpers.js";

test("convert rejects malformed extraction metadata and records", () => {
    assert.throws(() => convert("bad"), /saved document/);
    assert.throws(() => animation(["S|9|0|Layer|1|1|0,0;1,0;1,1;0,1"]), /outside the requested frame range/);
});

test("animated-property check rejects a single-key animated property", () => {
    assert.throws(() => assertAnimatedKeys({ a: 1, k: [{ t: 0, s: [1] }] }), /at least two keys/);
});

test("convert parses fill color forms and rejects unsupported colors", () => {
    const fill = animation([rectangle(0, "#12345680")]).animation.layers[0].shapes?.find(
        (item): item is Extract<LottiePaint, { ty: "fl" }> => item.ty === "fl",
    );
    assert.ok(fill && fill.c.a === 1 && Array.isArray(fill.c.k));
    assert.deepEqual(fill.c.k[0].s, [0x12 / 255, 0x34 / 255, 0x56 / 255, 1]);
    assert.throws(() => animation([rectangle(0, "#0000ffgg")]), /Unsupported fill color/);
});

test("convert translates quadratic controls into relative tangents", () => {
    const path = contourKeys(animation([rectangle(0, "16711680", "10,20,10,10;30,20,20,10;20,40,30,30")]))[0].s[0];
    assert.deepEqual(path.o[0], [20 / 3, -20 / 3]);
    assert.deepEqual(path.i[0], [0, -20 / 3]);
});
