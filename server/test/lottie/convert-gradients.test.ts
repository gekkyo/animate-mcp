import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { gradientTransform } from "../../src/tools/lottie/properties.js";
import { extractionWithRows } from "./payload.js";

const gradient = "gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,extend";
const points = "10,20;70,20;70,80;10,80";

/**
 * Builds one gradient S row for the given frame.
 * @param frame Zero-based frame.
 * @returns Wire S row.
 */
const row = (frame: number) => `S|${frame}|0|Shapes|${gradient}|1|${points}`;

test("convert omits a gradient slot that also carries a group tween", () => {
    const result = convert(
        extractionWithRows("/tmp/movie.fla", [row(0), row(1), row(2), "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1"], 0, 2, 3),
    );
    // The Lottie path would need the gradient transform and the tween group transform at once.
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 3, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert shifts a symbol gradient transform by the precomp viewport offset", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            ["A|Sym|Sym|1|10|5", `S|0|0|Inner|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;120;70,extend|1|${points}`],
            0,
            0,
            1,
        ),
    );
    const layer = result.animation.assets[0].layers[0];
    const group = layer.shapes?.find(({ ty }) => ty === "gr");
    assert.ok(group && group.ty === "gr");
    const items = group.it;
    const transform = items.find(({ ty }) => ty === "tr");
    assert.ok(transform && transform.ty === "tr");
    assert.deepEqual(transform.p.k, [130, 75]);
    assert.ok(items.some(({ ty }) => ty === "gf"));
});

test("convert refuses malformed gradient records instead of guessing", () => {
    /**
     * Runs one malformed gradient row through convert and expects a gradient error.
     * @param gradientText Fill field for the row.
     * @param stroke Optional stroke metadata after the points.
     * @returns Nothing.
     */
    const failed = (gradientText: string, stroke = "") =>
        assert.throws(
            () =>
                convert(
                    extractionWithRows(
                        "/tmp/movie.fla",
                        [`S|0|0|Shapes|${gradientText}|1|${points}|${stroke}`],
                        0,
                        0,
                        1,
                    ),
                ),
            /gradient/,
        );
    failed("gf,3,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,extend");
    failed("gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,extend,extra");
    failed("gf,1,#FF0000FF,0,1;0;0;1;0;0,extend");
    failed("gf,1,#FF0000FF;#0000FF,255;0,1;0;0;1;0;0,extend");
    failed("gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;NaN;0,extend");
    failed("gf,1,invalid;#0000FF,0;255,1;0;0;1;0;0,extend");
    failed("gf,1,#FF0000;#0000FF,-1;255,1;0;0;1;0;0,extend");
    failed("gf,1,#FF0000;#0000FF,0;256,1;0;0;1;0;0,extend");
    failed("gf,1,#FF0000;#0000FF,0;255,1;0;0;1;0,extend");
    failed("gf,1,#FF0000FF;#0000FF,;255,1;0;0;1;0;0,extend");
    failed("gf,1,#FF0000FF;#0000FF,0;  ,1;0;0;1;0;0,extend");
    failed("gf,1,#FF0000FF;#0000FF,0;255,1;;0;1;0;0,extend");
    failed("gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1; ;0,extend");
    failed("gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,stretch");
    failed(gradient, "#ff0000|4|square|miter|3");
});

test("convert diagnoses a gradient slot covered by an ease span", () => {
    const result = convert(extractionWithRows("/tmp/movie.fla", [row(0), row(1), row(2), "E|0|2|0|0"], 0, 2, 3));
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 3, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert moves gradient contour vertices into gradient-local coordinates", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [`S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,2;0;0;4;10;20,extend|1|${points}`],
            0,
            0,
            1,
        ),
    );
    const path = result.animation.layers[0].shapes?.find((item) => item.ty === "sh");
    assert.ok(path && path.ty === "sh" && path.ks.a === 1);
    assert.deepEqual(path.ks.k[0].s[0].v, [
        [0, 0],
        [30, 0],
        [30, 15],
        [0, 15],
    ]);
});

test("convert diagnoses a reflected gradient that expands past the stop cap", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [`S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,1e-4;0;0;1;0;0,reflect|1|${points}`],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert diagnoses a reflected gradient whose range is unsafe or too wide", { timeout: 5000 }, () => {
    /**
     * Converts one reflected row whose first vertex is at the given x.
     * @param firstX First vertex x in the row.
     * @returns Converted animation with diagnostics.
     */
    const withFirstX = (firstX: string) =>
        convert(
            extractionWithRows(
                "/tmp/movie.fla",
                [`S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,reflect|1|${firstX},20;70,20;70,80;10,80`],
                0,
                0,
                1,
            ),
        );
    // An unsafe target must be refused before the period loop, not clamped into it.
    const unsafe = withFirstX("1e300");
    assert.deepEqual(unsafe.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(unsafe.animation.layers, []);
    // A safe but huge period count is capped before stop allocation.
    const tooWide = withFirstX("1e15");
    assert.deepEqual(tooWide.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(tooWide.animation.layers, []);
});

test("convert caps a repeated expansion at its actual stop count", () => {
    const points = "0,20;212992,20;212992,80;0,80";
    /**
     * Builds one expanded gradient row over the same straight contour.
     * @param overflow Wire overflow token.
     * @returns Wire S row.
     */
    const row = (overflow: string) => `S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,${overflow}|1|${points}`;
    // The range spans 131 periods: 132 reflected stops fit, while Repeat duplicates each boundary
    // and needs 262, so only the repeat is diagnosed.
    const reflected = convert(extractionWithRows("/tmp/movie.fla", [row("reflect")], 0, 0, 1));
    const paint = reflected.animation.layers[0].shapes?.find(({ ty }) => ty === "gf");
    assert.equal(paint?.ty === "gf" ? paint.g.p : 0, 132);
    const repeated = convert(extractionWithRows("/tmp/movie.fla", [row("repeat")], 0, 0, 1));
    assert.deepEqual(repeated.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(repeated.animation.layers, []);
});

test("convert keeps period expansions at the cap when a boundary rounds just outside", () => {
    /**
     * Builds one expanded gradient row over a straight range.
     * @param overflow Wire overflow token.
     * @param min Left vertex x.
     * @param max Right vertex x.
     * @returns Wire S row.
     */
    const row = (overflow: string, min: string, max: string) =>
        `S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,${overflow}|1|${min},20;${max},20;${max},80;${min},80`;
    /**
     * Converts one expanded row.
     * @param overflow Wire overflow token.
     * @param min Left vertex x.
     * @param max Right vertex x.
     * @returns Converted animation with diagnostics.
     */
    const convertRow = (overflow: string, min: string, max: string) =>
        convert(extractionWithRows("/tmp/movie.fla", [row(overflow, min, max)], 0, 0, 1));
    // 128 periods end at 208896: the doubles land a few ulps outside the boundaries.
    const repeated = convertRow("repeat", "-819.2000000000002", "208896.00000000003");
    const repeatPaint = repeated.animation.layers[0].shapes?.find(({ ty }) => ty === "gf");
    assert.equal(repeatPaint?.ty === "gf" ? repeatPaint.g.p : 0, 256);
    assert.deepEqual(repeated.diagnostics, []);
    // 255 reflected periods end at 416972.8; the upper quotient rounds to 255.00000000000003.
    const reflected = convertRow("reflect", "-819.2", "416972.80000000005");
    const reflectPaint = reflected.animation.layers[0].shapes?.find(({ ty }) => ty === "gf");
    assert.equal(reflectPaint?.ty === "gf" ? reflectPaint.g.p : 0, 256);
    assert.deepEqual(reflected.diagnostics, []);
});

test("convert rejects a period expansion that genuinely passes the cap boundary", () => {
    /**
     * Converts one repeated row beyond a period boundary.
     * @param min Left vertex x.
     * @param max Right vertex x.
     * @returns Converted animation with diagnostics.
     */
    const convertRow = (min: string, max: string) =>
        convert(
            extractionWithRows(
                "/tmp/movie.fla",
                [
                    `S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,repeat|1|${min},20;${max},20;${max},80;${min},80`,
                ],
                0,
                0,
                1,
            ),
        );
    // 1e-4 px past either edge adds a period, so the repeated stop count reaches 258.
    const above = convertRow("-819.2", "208896.0001");
    assert.deepEqual(above.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(above.animation.layers, []);
    const below = convertRow("-819.2001", "208896");
    assert.deepEqual(below.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(below.animation.layers, []);
    // At a large period index, a relative tolerance alone would hide the true fractional period.
    const far = convertRow("1801439850947379.2", "1801439851157094.8");
    assert.deepEqual(far.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(far.animation.layers, []);
});

test("convert diagnoses unsupported spread fill and empty period records", () => {
    const collapsed = "-819.2,20;-819.2,20;-819.2,80;-819.2,80";
    const records = [
        ["gf,2,#FF0000;#0000FF,0;255,1;0;0;1;0;0,repeat", points],
        ["gf,1,#FF0000;#00FF00;#0000FF,0;127;255,1;0;0;1;0;0,reflect", points],
        ["gf,1,#FF0000;#0000FF,0;255,1;0;0;1;0;0,repeat", collapsed],
    ];
    for (const [fill, vertices] of records) {
        const result = convert(extractionWithRows("/tmp/movie.fla", [`S|0|0|Shapes|${fill}|1|${vertices}`], 0, 0, 1));
        assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
        assert.deepEqual(result.animation.layers, []);
    }
});

test("convert rejects a reflected range whose period index is not a safe integer", { timeout: 5000 }, () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,reflect|1|-14757395258967646000,20;-14757395258967640000,20;-14757395258967640000,80;-14757395258967646000,80`,
            ],
            0,
            0,
            1,
        ),
    );
    // These endpoints span only 3 represented periods, so the stop cap alone would let them through;
    // the unsafe period index must be rejected before the loop.
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert diagnoses a non-finite gradient-local range", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [`S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,1e-5;0;0;1;0;0,reflect|1|1e308,20;1,20;1,80;0,80`],
            0,
            0,
            1,
        ),
    );
    // The wire x is finite, but the inverse x scale overflows it; the slot must stay diagnosed.
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert applies the shared 1e-3 gradient shear bound", () => {
    /**
     * Converts one rectangle with the given gradient matrix.
     * @param matrix Matrix fields joined by `;`.
     * @returns Converted animation.
     */
    const withMatrix = (matrix: string) =>
        convert(
            extractionWithRows(
                "/tmp/movie.fla",
                [`S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,${matrix},extend|1|${points}`],
                0,
                0,
                1,
            ),
        ).animation;
    // u=(1,0), v=(c,1): the relative cross term is c, so these straddle the 1e-3 bound.
    assert.ok(withMatrix("1;0;0.0005;1;0;0").layers[0].shapes?.some(({ ty }) => ty === "gf"));
    assert.throws(() => withMatrix("1;0;0.002;1;0;0"), /sheared or degenerate/);
    assert.throws(() => withMatrix("-1;0;0;1;0;0"), /mirrored/);
});

test("convert diagnoses a slot that switches between gradient and solid fill", () => {
    const result = convert(extractionWithRows("/tmp/movie.fla", [row(0), `S|1|0|Shapes|#123456|1|${points}`], 0, 1, 2));
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert diagnoses a gradient that changes between frames", () => {
    const changed = gradient.replace("#0000FF", "#00FF00");
    const result = convert(
        extractionWithRows("/tmp/movie.fla", [row(0), `S|1|0|Shapes|${changed}|1|${points}`], 0, 1, 2),
    );
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert diagnoses a slot that switches from Reflect to Repeat", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [row(0).replace(",extend|", ",reflect|"), row(2).replace(",extend|", ",repeat|")],
            0,
            2,
            3,
        ),
    );
    // The empty middle frame carries no shape, so it must not be reported as a rejected fill.
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 3, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert hides a gradient during an empty slot frame", () => {
    const result = convert(extractionWithRows("/tmp/movie.fla", [row(0), row(2)], 0, 2, 3));
    const paint = result.animation.layers[0].shapes?.find((item) => item.ty === "gf");
    assert.ok(paint && paint.ty === "gf" && paint.o.a === 1);
    assert.deepEqual(
        paint.o.k.map((key) => key.s),
        [[100], [0], [100], [100]],
    );
});

test("convert rejects a degenerate gradient before inverting its matrix", () => {
    assert.throws(
        () =>
            convert(
                extractionWithRows(
                    "/tmp/movie.fla",
                    [`S|0|0|Shapes|gf,1,#FF0000FF;#0000FF,0;255,1;0;0;0;0;0,extend|1|${points}`],
                    0,
                    0,
                    1,
                ),
            ),
        /^Error: Animate returned a degenerate Lottie gradient matrix\.$/,
    );
});

test("gradient transform rejects a determinant that overflows to NaN", () => {
    assert.throws(
        () => gradientTransform({ a: 1e308, b: 1e308, c: 1e308, d: 1e308, tx: 0, ty: 0 }),
        /mirrored, sheared or degenerate/,
    );
});

test("gradient transform rejects zero axes even when the other scale overflows", () => {
    for (const matrix of [
        { a: 0, b: 0, c: 1.7e308, d: 1.7e308, tx: 0, ty: 0 },
        { a: 1.7e308, b: 1.7e308, c: 0, d: 0, tx: 0, ty: 0 },
    ]) {
        assert.throws(() => gradientTransform(matrix), /mirrored, sheared or degenerate/);
    }
});
