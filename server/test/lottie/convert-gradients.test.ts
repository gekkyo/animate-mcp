import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";
import { gradientTransform } from "../../src/tools/lottie/properties.js";
import { shapeItems } from "./convert-helpers.js";
import { extractionWithRows } from "./payload.js";

const gradient = "gf,1,#FF0000FF;#0000FF,0;255,1;0;0;1;0;0,extend";
const points = "10,20;70,20;70,80;10,80";

/**
 * Builds one gradient S row for the given frame.
 * @param frame Zero-based frame.
 * @returns Wire S row.
 */
const row = (frame: number) => `S|${frame}|0|Shapes|${gradient}|1|${points}`;

/**
 * Reads the static path vertices from each slice group of the first layer.
 * @param result Converted animation and diagnostics.
 * @returns One vertex list per slice group, in layer order.
 */
function slicePaths(result: ReturnType<typeof convert>): [number, number][][] {
    return (result.animation.layers[0]?.shapes ?? [])
        .filter(({ ty }) => ty === "gr")
        .map((group) => {
            if (group.ty !== "gr") {
                throw new Error("expected a slice group");
            }
            const path = group.it.find((item) => item.ty === "sh");
            if (path?.ty !== "sh" || path.ks.a !== 0) {
                throw new Error("expected a static slice path");
            }
            return path.ks.k.v;
        });
}

/**
 * Computes a closed polygon's signed shoelace area.
 * @param vertices Polygon vertices in order.
 * @returns Signed area (positive for counter-clockwise in screen coordinates).
 */
function polygonArea(vertices: [number, number][]): number {
    let sum = 0;
    for (let index = 0; index < vertices.length; index += 1) {
        const [x0, y0] = vertices[index];
        const [x1, y1] = vertices[(index + 1) % vertices.length];
        sum += x0 * y1 - x1 * y0;
    }
    return sum / 2;
}

/**
 * Checks that a polygon is strictly convex with one consistent edge-cross sign.
 * @param vertices Polygon vertices in order.
 * @returns True only for an ordered convex polygon with no collinear edge trio.
 */
function isConvex(vertices: [number, number][]): boolean {
    let sign = 0;
    for (let index = 0; index < vertices.length; index += 1) {
        const first = vertices[index];
        const second = vertices[(index + 1) % vertices.length];
        const third = vertices[(index + 2) % vertices.length];
        const cross = (second[0] - first[0]) * (third[1] - second[1]) - (second[1] - first[1]) * (third[0] - second[0]);
        if (cross === 0) {
            return false;
        }
        const next = cross > 0 ? 1 : -1;
        if (sign === 0) {
            sign = next;
        } else if (sign !== next) {
            return false;
        }
    }
    return true;
}

test("convert omits a gradient slot that also carries a group tween", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [row(0), row(1), row(2), "G|0|2|0|0|0|0|0|0|0|1|1|10|0|0|1|1|Layer"],
            0,
            2,
            3,
        ),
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
    const group = layer.shapes?.[0];
    assert.ok(group && group.ty === "gr");
    const items = group.it;
    const transform = items.find(({ ty }) => ty === "tr");
    assert.ok(transform && transform.ty === "tr");
    assert.deepEqual(transform.p.k, [130, 75]);
    assert.deepEqual(layer.ks.p.k, [0, 0, 0]);
    assert.ok(items.some(({ ty }) => ty === "gf"));
});

test("convert shifts each three-stop slice group by the precomp viewport offset", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "A|Sym|Sym|1|10|5",
                "S|0|0|Inner|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect|1|-1000,20;1000,20;1000,80;-1000,80",
            ],
            0,
            0,
            1,
        ),
    );
    const groups = result.animation.assets[0].layers[0].shapes ?? [];
    assert.equal(groups.length, 3);
    for (const group of groups) {
        if (group.ty !== "gr") {
            throw new Error("expected slice group");
        }
        const transform = group.it.find((item) => item.ty === "tr");
        assert.ok(transform && transform.ty === "tr");
        assert.deepEqual(transform.p.k, [10, 5]);
    }
});

test("convert shifts a single-period three-stop slice by the precomp viewport offset", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "A|Sym|Sym|1|10|5",
                "S|0|0|Inner|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect|1|-0.5,0;100,0;100,100;-0.5,100",
            ],
            0,
            0,
            1,
        ),
    );
    const layer = result.animation.assets[0].layers[0];
    assert.deepEqual(layer.ks.p.k, [0, 0, 0]);
    const groups = layer.shapes ?? [];
    assert.equal(groups.length, 1);
    const group = groups[0];
    assert.ok(group && group.ty === "gr");
    const transform = group.it.find((item) => item.ty === "tr");
    assert.ok(transform && transform.ty === "tr");
    assert.deepEqual(transform.p.k, [10, 5]);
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
    const path = shapeItems(result.animation.layers[0]).find((item) => item.ty === "sh");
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
    const paint = shapeItems(reflected.animation.layers[0]).find(({ ty }) => ty === "gf");
    assert.equal(paint?.ty === "gf" ? paint.g.p : 0, 132);
    const repeated = convert(extractionWithRows("/tmp/movie.fla", [row("repeat")], 0, 0, 1));
    assert.deepEqual(repeated.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(repeated.animation.layers, []);
});

test("convert emits native three-stop slices for an axis-aligned three-stop reflection", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect|1|-1000,20;1000,20;1000,80;-1000,80",
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    assert.equal(result.animation.layers.length, 1);
    const groups = result.animation.layers[0].shapes?.filter(({ ty }) => ty === "gr");
    assert.equal(groups?.length, 3);
    const expected = [
        {
            start: -2457.6,
            end: -819.2,
            middle: 127 / 255,
            colors: [
                [0, 0, 1],
                [0, 1, 0],
                [1, 0, 0],
            ],
            slice: [-1000, -819.2],
        },
        {
            start: -819.2,
            end: 819.2,
            middle: 128 / 255,
            colors: [
                [1, 0, 0],
                [0, 1, 0],
                [0, 0, 1],
            ],
            slice: [-819.2, 819.2],
        },
        {
            start: 819.2,
            end: 2457.6,
            middle: 127 / 255,
            colors: [
                [0, 0, 1],
                [0, 1, 0],
                [1, 0, 0],
            ],
            slice: [819.2, 1000],
        },
    ];
    for (const [index, group] of (groups ?? []).entries()) {
        assert.ok(group && group.ty === "gr");
        const [path, paint, transform] = group.it;
        if (path.ty !== "sh" || paint.ty !== "gf" || transform.ty !== "tr") {
            throw new Error(`unexpected slice items for group ${index}`);
        }
        assert.ok(Math.abs(paint.s.k[0] - expected[index].start) < 1e-9);
        assert.ok(Math.abs(paint.e.k[0] - expected[index].end) < 1e-9);
        assert.equal(paint.g.p, 3);
        const values = paint.g.k.k;
        for (const [stop, color] of expected[index].colors.entries()) {
            let position = 1;
            if (stop === 0) {
                position = 0;
            } else if (stop === 1) {
                position = expected[index].middle;
            }
            assert.ok(Math.abs(values[stop * 4] - position) < 1e-12, `group ${index} stop ${stop}`);
            assert.deepEqual(values.slice(stop * 4 + 1, stop * 4 + 4), color);
        }
        if (path.ks.a !== 0) {
            throw new Error(`unexpected animated slice path for group ${index}`);
        }
        const xs = path.ks.k.v.map(([x]) => x);
        assert.ok(Math.abs(Math.min(...xs) - expected[index].slice[0]) < 1e-9);
        assert.ok(Math.abs(Math.max(...xs) - expected[index].slice[1]) < 1e-9);
        assert.equal(path.ks.k.c, true);
    }
});

test("convert keeps a period slice that is only sub-pixel in gradient-local units", () => {
    /**
     * Converts one reflected row with a gradient matrix scaled 1e6.
     * @param points Contour points in stage coordinates.
     * @returns Converted animation with diagnostics.
     */
    const convertPoints = (points: string) =>
        convert(
            extractionWithRows(
                "/tmp/movie.fla",
                [
                    `S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1000000;0;0;1000000;-819200000;0,reflect|1|${points}`,
                ],
                0,
                0,
                1,
            ),
        );
    // The tail overlap is 5e-7 gradient-local units, but the matrix scale makes it 0.5 stage px:
    // skipping it would leave the visible 0..0.5 column unpainted.
    const visible = convertPoints("-100,0;0.5,0;0.5,100;-100,100");
    assert.deepEqual(visible.diagnostics, []);
    const visibleGroups = visible.animation.layers[0].shapes?.filter(({ ty }) => ty === "gr");
    assert.equal(visibleGroups?.length, 2);
    const lastGroup = visibleGroups?.at(-1);
    assert.ok(lastGroup && lastGroup.ty === "gr");
    const lastPath = lastGroup.it.find((item) => item.ty === "sh");
    if (lastPath?.ty !== "sh") {
        throw new Error("expected a slice path");
    }
    if (lastPath.ks.a !== 0) {
        throw new Error("expected a static slice path");
    }
    const xs = lastPath.ks.k.v.map(([x]) => x);
    assert.ok(Math.abs(Math.min(...xs) - 819.2) < 1e-9);
    assert.ok(Math.abs(Math.max(...xs) - 819.2000005) < 1e-9);
    // The reported row's dropped overlap lies below the viewport, but it is still a real period
    // intersection and must not be lost.
    const review = convertPoints("-0.5,0;100,0;100,100;-0.5,100");
    assert.deepEqual(review.diagnostics, []);
    assert.equal(review.animation.layers[0].shapes?.filter(({ ty }) => ty === "gr").length, 2);
});

test("convert rejects an unrepresentable period boundary instead of leaving a gap", () => {
    const periodIndex = 1e15;
    const period = 1638.4;
    const left = -819.2 + periodIndex * period;
    const scale = 2e-6;
    const width = 256 * scale;
    const matrix = { a: scale, b: 0, c: 0, d: scale, tx: -scale * left, ty: 0 };
    const points = `-${width / 2},0;${width / 2},0;${width / 2},0.0001;-${width / 2},0.0001`;
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "I|0|sym|Sym|loop|0|0|1|10000|0|0|10000|0|0|100",
                "A|sym|Sym|1|0|0",
                `S|0|0|Inner|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,${matrix.a};${matrix.b};${matrix.c};${matrix.d};${matrix.tx};${matrix.ty},reflect|1|${points}`,
            ],
            0,
            0,
            1,
        ),
    );
    // At this period index the boundary ulp is 256 local units, so the two adjacent clip bands
    // cannot share an exact edge. The converter must diagnose, not emit a 5.12 px nested gap.
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Inner", kind: "non-solid-fill" }]);
});

test("convert keeps a visible sliver at a large period index", () => {
    const periodIndex = 1_000_000;
    const boundary = -819.2 + periodIndex * 1638.4;
    const scale = 1_000_000;
    const tx = -scale * boundary;
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,${scale};0;0;${scale};${tx};0,reflect|1|-1.6,0;1.6,0;1.6,100;-1.6,100`,
            ],
            0,
            0,
            1,
        ),
    );
    // The stage shape is 3.2 px wide and straddles the boundary by 1.6 px on each side. A period
    // quotient snap would round both sides to the same integer and delete this visible shape.
    assert.deepEqual(result.diagnostics, []);
    const paths = slicePaths(result);
    assert.equal(paths.length, 2);
    const firstX = paths[0].map(([x]) => x);
    const secondX = paths[1].map(([x]) => x);
    assert.ok(Math.min(...firstX) < boundary);
    assert.ok(Math.max(...secondX) > boundary);
    assert.ok(Math.max(...firstX) >= boundary - 1e-9);
    assert.ok(Math.min(...secondX) <= boundary + 1e-9);
});

test("convert keeps a two-stop reflection as one expanded gradient", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            ["S|0|0|Shapes|gf,1,#FF0000;#0000FF,0;255,1;0;0;1;0;0,reflect|1|-1000,20;1000,20;1000,80;-1000,80"],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    const shapes = shapeItems(result.animation.layers[0]);
    assert.equal(shapes.filter(({ ty }) => ty === "gr").length, 0);
    const paint = shapes.find(({ ty }) => ty === "gf");
    assert.ok(paint && paint.ty === "gf");
    assert.equal(paint.g.p, 4);
});

test("convert keeps a three-stop Extend gradient as one native gradient", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,extend|1|-1000,20;1000,20;1000,80;-1000,80",
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    const shapes = shapeItems(result.animation.layers[0]);
    assert.equal(shapes.filter(({ ty }) => ty === "gr").length, 0);
    const paint = shapes.find(({ ty }) => ty === "gf");
    assert.ok(paint && paint.ty === "gf");
    assert.equal(paint.g.p, 3);
});

test("convert clips a static tilt at an extreme gradient scale", () => {
    const gradient = "gf,1,#FF0000;#00FF00;#0000FF,0;128;255,10000000;0;0;10000000;-8192000000;0,reflect";
    /**
     * Converts one reflected row at the extreme matrix scale.
     * @param points Contour points in stage coordinates.
     * @returns Converted animation with diagnostics.
     */
    const convertPoints = (points: string) =>
        convert(extractionWithRows("/tmp/movie.fla", [`S|0|0|Shapes|${gradient}|1|${points}`], 0, 0, 1));
    // A 9 px stage tilt is only 9e-7 in gradient-local units, but the period clip must keep the
    // tilted edge instead of snapping it to the old axis-aligned bounds.
    const stagePoints: [number, number][] = [
        [-100, 0],
        [100, 9],
        [100, 91],
        [-100, 100],
    ];
    const tilted = convertPoints(stagePoints.map(([x, y]) => `${x},${y}`).join(";"));
    assert.deepEqual(tilted.diagnostics, []);
    const paths = slicePaths(tilted);
    assert.equal(paths.length, 2);
    const expectedArea = Math.abs(polygonArea(stagePoints)) / 1e14;
    const actualArea = paths.reduce((sum, path) => sum + Math.abs(polygonArea(path)), 0);
    assert.ok(Math.abs(actualArea - expectedArea) <= expectedArea * 1e-6);
    for (const path of paths) {
        assert.ok(isConvex(path));
    }
    // The period boundary crosses the top edge at stage y=4.5 (local 4.5e-7) and the bottom edge at
    // stage y=95.5 (local 9.55e-6); both clipped paths must meet at those exact intersections.
    const boundaryYs = [...paths[0], ...paths[1]].filter(([x]) => Math.abs(x - 819.2) < 1e-9).map(([, y]) => y);
    assert.ok(boundaryYs.some((y) => Math.abs(y - 4.5e-7) < 1e-12));
    assert.ok(boundaryYs.some((y) => Math.abs(y - 9.55e-6) < 1e-12));
    // The same scale still accepts an exactly axis-aligned rectangle and sub-pixel wire noise.
    const aligned = convertPoints("-100,0;100,0;100,100;-100,100");
    assert.deepEqual(aligned.diagnostics, []);
    assert.equal(slicePaths(aligned).length, 2);
    const noise = convertPoints("-100,0;100,0.0005;100,99.9995;-100,100");
    assert.deepEqual(noise.diagnostics, []);
});

test("convert diagnoses a visible contour change at an extreme gradient scale", () => {
    const gradient = "gf,1,#FF0000;#00FF00;#0000FF,0;128;255,10000000;0;0;10000000;-8192000000;0,reflect";
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|${gradient}|1|-100,0;100,0;100,100;-100,100`,
                `S|1|0|Shapes|${gradient}|1|-100,0;100,9;100,91;-100,100`,
            ],
            0,
            1,
            2,
        ),
    );
    // The frames share the same bounds, so a bounds-only check used to freeze the first contour.
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert slices a 30-degree rotated three-stop gradient", () => {
    const angle = Math.PI / 6;
    const scale = 0.06103515625;
    const matrix = {
        a: scale * Math.cos(angle),
        b: scale * Math.sin(angle),
        c: -scale * Math.sin(angle),
        d: scale * Math.cos(angle),
        tx: 180,
        ty: 100,
    };
    const corners: [number, number][] = [
        [50, 50],
        [310, 50],
        [310, 150],
        [50, 150],
    ];
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    const local = corners.map(([x, y]): [number, number] => {
        const dx = x - matrix.tx;
        const dy = y - matrix.ty;
        return [(matrix.d * dx - matrix.c * dy) / determinant, (-matrix.b * dx + matrix.a * dy) / determinant];
    });
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,${matrix.a};${matrix.b};${matrix.c};${matrix.d};${matrix.tx};${matrix.ty},reflect|1|${corners.map(([x, y]) => `${x},${y}`).join(";")}`,
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    const paths = slicePaths(result);
    assert.equal(paths.length, 3);
    const expectedArea = Math.abs(polygonArea(local));
    const actualArea = paths.reduce((sum, path) => sum + Math.abs(polygonArea(path)), 0);
    assert.ok(Math.abs(actualArea - expectedArea) <= expectedArea * 1e-9);
    const winding = Math.sign(polygonArea(local));
    for (const path of paths) {
        assert.ok(isConvex(path));
        assert.equal(Math.sign(polygonArea(path)), winding);
    }
    const groups = result.animation.layers[0].shapes?.filter(({ ty }) => ty === "gr") ?? [];
    assert.equal(groups.length, 3);
    for (const group of groups) {
        if (group.ty !== "gr") {
            throw new Error("expected a slice group");
        }
        const transform = group.it.find((item) => item.ty === "tr");
        if (transform?.ty !== "tr" || transform.p.a !== 0) {
            throw new Error("expected a static group transform");
        }
        assert.deepEqual(transform, gradientTransform(matrix));
    }
    // Zero overlap: adjacent clipped bands meet exactly on the period boundary.
    for (let index = 0; index + 1 < paths.length; index += 1) {
        const right = Math.max(...paths[index].map(([x]) => x));
        const left = Math.min(...paths[index + 1].map(([x]) => x));
        assert.ok(Math.abs(right - left) < 1e-9);
    }
    // The new clip path stays one layer with one group per period; no wrapper or mask blow-up.
    assert.equal(result.animation.layers.length, 1);
    assert.ok(Buffer.byteLength(JSON.stringify(result.animation)) < 4096);
});

test("convert clips a tiny rotated gradient without snapping", () => {
    const scale = 0.06103515625;
    const corners: [number, number][] = [
        [50, 50],
        [310, 50],
        [310, 150],
        [50, 150],
    ];
    for (const angle of [1e-4, 1e-7]) {
        const matrix = {
            a: scale * Math.cos(angle),
            b: scale * Math.sin(angle),
            c: -scale * Math.sin(angle),
            d: scale * Math.cos(angle),
            tx: 180,
            ty: 100,
        };
        const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
        const local = corners.map(([x, y]): [number, number] => [
            (matrix.d * (x - matrix.tx) - matrix.c * (y - matrix.ty)) / determinant,
            (-matrix.b * (x - matrix.tx) + matrix.a * (y - matrix.ty)) / determinant,
        ]);
        const result = convert(
            extractionWithRows(
                "/tmp/movie.fla",
                [
                    `S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,${matrix.a};${matrix.b};${matrix.c};${matrix.d};${matrix.tx};${matrix.ty},reflect|1|${corners.map(([x, y]) => `${x},${y}`).join(";")}`,
                ],
                0,
                0,
                1,
            ),
        );
        assert.deepEqual(result.diagnostics, [], `angle ${angle}`);
        const paths = slicePaths(result);
        assert.equal(paths.length, 3, `angle ${angle}`);
        const expectedArea = Math.abs(polygonArea(local));
        const actualArea = paths.reduce((sum, path) => sum + Math.abs(polygonArea(path)), 0);
        assert.ok(Math.abs(actualArea - expectedArea) <= expectedArea * 1e-9, `angle ${angle}`);
    }
});

test("convert slices a 180-degree gradient matrix", () => {
    const scale = 0.06103515625;
    const matrix = { a: -scale, b: 0, c: 0, d: -scale, tx: 180, ty: 100 };
    const corners: [number, number][] = [
        [50, 50],
        [310, 50],
        [310, 150],
        [50, 150],
    ];
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    const local = corners.map(([x, y]): [number, number] => [
        (matrix.d * (x - matrix.tx) - matrix.c * (y - matrix.ty)) / determinant,
        (-matrix.b * (x - matrix.tx) + matrix.a * (y - matrix.ty)) / determinant,
    ]);
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,${matrix.a};${matrix.b};${matrix.c};${matrix.d};${matrix.tx};${matrix.ty},reflect|1|${corners.map(([x, y]) => `${x},${y}`).join(";")}`,
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    const paths = slicePaths(result);
    assert.equal(paths.length, 3);
    const expectedArea = Math.abs(polygonArea(local));
    const actualArea = paths.reduce((sum, path) => sum + Math.abs(polygonArea(path)), 0);
    assert.ok(Math.abs(actualArea - expectedArea) <= expectedArea * 1e-9);
    const groups = result.animation.layers[0].shapes?.filter(({ ty }) => ty === "gr") ?? [];
    const first = groups[0];
    if (first?.ty !== "gr") {
        throw new Error("expected a slice group");
    }
    const transform = first.it.find((item) => item.ty === "tr");
    if (transform?.ty !== "tr" || transform.r.a !== 0) {
        throw new Error("expected a static group transform");
    }
    assert.ok(Math.abs(Math.abs(transform.r.k) - 180) < 1e-9);
});

test("convert keeps non-uniform gradient slices in the JSFL rectangle scope", () => {
    const scaleX = 0.06103515625;
    const scaleY = 0.1220703125;
    const center: [number, number] = [180, 100];
    const corners: [number, number][] = [
        [50, 50],
        [310, 50],
        [310, 150],
        [50, 150],
    ];
    const local = corners.map(([x, y]): [number, number] => [(x - center[0]) / scaleX, (y - center[1]) / scaleY]);
    const matrix = { a: scaleX, b: 0, c: 0, d: scaleY, tx: center[0], ty: center[1] };
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,${matrix.a};${matrix.b};${matrix.c};${matrix.d};${matrix.tx};${matrix.ty},reflect|1|${corners.map(([x, y]) => `${x},${y}`).join(";")}`,
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    const paths = slicePaths(result);
    assert.equal(paths.length, 3);
    const expectedArea = Math.abs(polygonArea(local));
    const actualArea = paths.reduce((sum, path) => sum + Math.abs(polygonArea(path)), 0);
    assert.ok(Math.abs(actualArea - expectedArea) <= expectedArea * 1e-9);
    for (const path of paths) {
        assert.ok(isConvex(path));
    }
    const groups = result.animation.layers[0].shapes?.filter(({ ty }) => ty === "gr") ?? [];
    const first = groups[0];
    if (first?.ty !== "gr") {
        throw new Error("expected a slice group");
    }
    const transform = first.it.find((item) => item.ty === "tr");
    if (transform?.ty !== "tr" || transform.p.a !== 0) {
        throw new Error("expected a static group transform");
    }
    assert.deepEqual(transform, gradientTransform(matrix));
});

test("convert diagnoses sheared and mirrored three-stop slice matrices without throwing", () => {
    const shear = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            ["S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0.5;0;1;0;0,reflect|1|20,20;80,20;110,80;50,80"],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(shear.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(shear.animation.layers, []);
    const mirrored = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            ["S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,-1;0;0;1;0;0,reflect|1|-10,20;-70,20;-70,80;-10,80"],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(mirrored.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(mirrored.animation.layers, []);
});

test("convert clips a rotated square into positive-area period pieces", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect|1|818.2,0;819.2,-1;820.2,0;819.2,1",
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    const paths = slicePaths(result);
    assert.equal(paths.length, 2);
    const signedAreas = paths.map((path) => polygonArea(path));
    assert.equal(Math.sign(signedAreas[0]), Math.sign(signedAreas[1]));
    assert.ok(Math.abs(Math.abs(signedAreas[0]) - 1) < 1e-9);
    assert.ok(Math.abs(Math.abs(signedAreas[1]) - 1) < 1e-9);
    for (const path of paths) {
        assert.ok(isConvex(path));
    }
    const xLeft = paths[0].map(([x]) => x);
    const xRight = paths[1].map(([x]) => x);
    assert.ok(Math.abs(Math.min(...xLeft) - 818.2) < 1e-9);
    assert.ok(Math.abs(Math.max(...xLeft) - 819.2) < 1e-9);
    assert.ok(Math.abs(Math.min(...xRight) - 819.2) < 1e-9);
    assert.ok(Math.abs(Math.max(...xRight) - 820.2) < 1e-9);
    assert.ok(Math.abs(Math.max(...paths[0].map(([, y]) => y)) - 1) < 1e-9);
    assert.ok(Math.abs(Math.min(...paths[1].map(([, y]) => y)) + 1) < 1e-9);
});

test("convert rejects a self-intersecting four-corner contour", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            ["S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect|1|0,0;100,100;100,0;0,100"],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert rejects a concave four-corner contour", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            ["S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect|1|0,0;100,0;50,40;0,100"],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert diagnoses a non-finite clipped polygon instead of writing null vertices", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;1e-144;-3e-306;3e-162;-1000;0,reflect|1|0,-3e146;100,-3e146;100,3e146;0,3e146",
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert rejects the whole three-stop slice when one clipped period is unsafe", () => {
    // Band 0 holds the two 9.1e15 vertices; band 1 alone would stay within the safe range.
    // The slot must be rejected as a whole instead of silently keeping the valid band.
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect|1|700,9.1e15;800,9.1e15;1400,20;1300,20",
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert rejects a non-finite precomp viewport shift", () => {
    assert.throws(
        () =>
            convert(
                extractionWithRows(
                    "/tmp/movie.fla",
                    [
                        "I|0|outer|Outer|loop|0|0|1|1|0|0|1|0|0|100",
                        "A|outer|Outer|1|1e308|0",
                        "I|0|inner|Inner|loop|0|0|1|1|0|0|1|1e308|0|100",
                        "A|inner|Inner|1|0|0",
                        "S|0|0|Inner|#FF0000|1|0,0;10,0;10,10;0,10",
                    ],
                    0,
                    0,
                    1,
                ),
            ),
        /non-finite precomp viewport shift/,
    );
});

test("convert rejects a non-finite Lottie transform from a symbol scale", () => {
    assert.throws(
        () =>
            convert(
                extractionWithRows(
                    "/tmp/movie.fla",
                    [
                        "I|0|sym|Sym|loop|0|0|1|1e307|0|0|1|0|0|100",
                        "A|sym|Sym|1|0|0",
                        "S|0|0|Inner|#123456|1|-1000,20;1000,20;1000,80;-1000,80",
                    ],
                    0,
                    0,
                    1,
                ),
            ),
        /non-finite Lottie value/,
    );
});

test("convert keeps a three-stop reflection with an empty middle frame", () => {
    const gradient = "gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect";
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|${gradient}|1|-1000,20;1000,20;1000,80;-1000,80`,
                `S|2|0|Shapes|${gradient}|1|-1000,20;1000,20;1000,80;-1000,80`,
            ],
            0,
            2,
            3,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    assert.equal(slicePaths(result).length, 3);
});

test("convert rejects a contour that changes by an exact tiny amount", () => {
    const gradient = "gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect";
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|${gradient}|1|-1000,20;1000,20;1000,80;-1000,80`,
                `S|1|0|Shapes|${gradient}|1|-1000,20;1000,20.000000001;1000,80;-1000,80`,
            ],
            0,
            1,
            2,
        ),
    );
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert keeps an exactly static two-frame slice", () => {
    const gradient = "gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect";
    const shape = "|1|-1000,20;1000,20;1000,80;-1000,80";
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [`S|0|0|Shapes|${gradient}${shape}`, `S|1|0|Shapes|${gradient}${shape}`],
            0,
            1,
            2,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    assert.equal(slicePaths(result).length, 3);
});

test("convert clips a nested symbol slice and shifts its asset groups", () => {
    const angle = Math.PI / 6;
    const scale = 0.06103515625;
    const matrix = {
        a: scale * Math.cos(angle),
        b: scale * Math.sin(angle),
        c: -scale * Math.sin(angle),
        d: scale * Math.cos(angle),
        tx: 180,
        ty: 100,
    };
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                "I|0|sym|Sym|loop|0|0|1|2|0|0|2|50|100|100",
                "I|1|sym|Sym|loop|0|0|1|1|0|0|1|300|100|100",
                "A|sym|Sym|1|10|5",
                `S|0|0|Inner|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,${matrix.a};${matrix.b};${matrix.c};${matrix.d};${matrix.tx};${matrix.ty},reflect|1|-1000,20;1000,20;1000,80;-1000,80`,
            ],
            0,
            0,
            1,
        ),
    );
    assert.deepEqual(result.diagnostics, []);
    assert.equal(result.animation.assets.length, 1);
    const assetLayer = result.animation.assets[0].layers[0];
    const groups = assetLayer.shapes?.filter(({ ty }) => ty === "gr") ?? [];
    assert.ok(groups.length > 0);
    for (const group of groups) {
        if (group.ty !== "gr") {
            throw new Error("expected a slice group");
        }
        const transform = group.it.find((item) => item.ty === "tr");
        if (transform?.ty !== "tr" || transform.p.a !== 0) {
            throw new Error("expected a static group transform");
        }
        assert.deepEqual(transform.p.k, [190, 105]);
    }
    assert.equal(result.animation.layers.length, 2);
    assert.equal(result.animation.layers[0].refId, result.animation.layers[1].refId);
    assert.deepEqual(result.animation.layers[0].ks.s.k, [200, 200, 100]);
    assert.deepEqual(result.animation.layers[1].ks.s.k, [100, 100, 100]);
});

test("convert diagnoses a three-stop reflection whose contour changes across frames", () => {
    const gradient = "gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect";
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [
                `S|0|0|Shapes|${gradient}|1|-1000,20;1000,20;1000,80;-1000,80`,
                `S|1|0|Shapes|${gradient}|1|-900,20;1000,20;1000,80;-900,80`,
            ],
            0,
            1,
            2,
        ),
    );
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert caps three-stop reflection slices at the expanded stop cap", () => {
    /**
     * Builds one reflected three-stop row spanning whole periods from the base start.
     * @param right Right vertex x.
     * @returns Wire S row.
     */
    const row = (right: string) =>
        `S|0|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,reflect|1|-819.2,20;${right},20;${right},80;-819.2,80`;
    // 127 periods keep the expanded count at 255 stops, inside the shared 256-stop cap.
    const atCap = convert(extractionWithRows("/tmp/movie.fla", [row("207257.6")], 0, 0, 1));
    assert.deepEqual(atCap.diagnostics, []);
    const groups = atCap.animation.layers[0].shapes?.filter(({ ty }) => ty === "gr");
    assert.equal(groups?.length, 127);
    assert.ok(
        groups?.every((group) => {
            if (group.ty !== "gr") {
                return false;
            }
            const paint = group.it.find((item) => item.ty === "gf");
            return paint?.ty === "gf" && paint.g.p === 3;
        }),
    );
    // 128 periods reach 257 expanded stops, so the slot is diagnosed instead of truncated.
    const over = convert(extractionWithRows("/tmp/movie.fla", [row("208896")], 0, 0, 1));
    assert.deepEqual(over.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(over.animation.layers, []);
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
    const repeatPaint = shapeItems(repeated.animation.layers[0]).find(({ ty }) => ty === "gf");
    assert.equal(repeatPaint?.ty === "gf" ? repeatPaint.g.p : 0, 256);
    assert.deepEqual(repeated.diagnostics, []);
    // 255 reflected periods end at 416972.8; the upper quotient rounds to 255.00000000000003.
    const reflected = convertRow("reflect", "-819.2", "416972.80000000005");
    const reflectPaint = shapeItems(reflected.animation.layers[0]).find(({ ty }) => ty === "gf");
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
        ["gf,1,#FF0000;#0000FF,0;200,1;0;0;1;0;0,reflect", points],
        ["gf,1,#FF0000;#00FF00;#0000FF,0;127;200,1;0;0;1;0;0,reflect", points],
        ["gf,1,#FF0000;#00FF00;#0000FF,0;0;255,1;0;0;1;0;0,reflect", points],
        ["gf,1,#FF0000;#00FF00;#0000FF,0;255;255,1;0;0;1;0;0,reflect", points],
        ["gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;0;0,repeat", points],
        ["gf,1,#FF00007F;#0000FF,0;255,1;0;0;1;0;0,reflect", points],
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

test("convert diagnoses a non-finite gradient-local inverse for every gradient path", () => {
    const matrix = "1;0;0;3e-162;0;-1e147";
    const points = "0,0;100,0;100,100;0,100";
    const paths = [
        ["gf,1,#FF0000;#0000FF,0;255,", "extend"],
        ["gf,1,#FF0000;#0000FF,0;255,", "reflect"],
        ["gf,1,#FF0000;#0000FF,0;255,", "repeat"],
        ["gf,1,#FF0000;#00FF00;#0000FF,0;128;255,", "reflect"],
    ];
    for (const [fill, overflow] of paths) {
        const result = convert(
            extractionWithRows("/tmp/movie.fla", [`S|0|0|Shapes|${fill}${matrix},${overflow}|1|${points}`], 0, 0, 1),
        );
        assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }], overflow);
        assert.deepEqual(result.animation.layers, [], overflow);
    }
});

test("convert rejects a non-finite gradient transform instead of writing null JSON", () => {
    assert.throws(
        () =>
            convert(
                extractionWithRows(
                    "/tmp/movie.fla",
                    ["S|0|0|Shapes|gf,1,#FF0000;#0000FF,0;255,1e307;0;0;1;0;0,extend|1|0,0;100,0;100,100;0,100"],
                    0,
                    0,
                    1,
                ),
            ),
        /mirrored, sheared or degenerate/,
    );
});

test("gradient transform rejects a non-finite transform scale", () => {
    assert.throws(
        () => gradientTransform({ a: 1e307, b: 0, c: 0, d: 1, tx: 0, ty: 0 }),
        /mirrored, sheared or degenerate/,
    );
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
    assert.ok(shapeItems(withMatrix("1;0;0.0005;1;0;0").layers[0]).some(({ ty }) => ty === "gf"));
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
    const paint = shapeItems(result.animation.layers[0]).find((item) => item.ty === "gf");
    assert.ok(paint && paint.ty === "gf" && paint.o.a === 1);
    assert.deepEqual(
        paint.o.k.map((key: { s: number[] }) => key.s),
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

// The JSFL rejects these live inputs before the wire can carry them; these rows exercise the
// converter's own wire-shape defence so each guard is covered without a live Animate document.
/**
 * Builds one three-stop Reflect S row for the converter wire-shape tests.
 * @param frame Zero-based frame.
 * @param orientation Wire orientation (`1` closed or `open`).
 * @param points Contour points.
 * @returns Wire S row.
 */
const sliceRow = (frame: number, orientation: string, points: string) =>
    `S|${frame}|0|Shapes|gf,1,#FF0000;#00FF00;#0000FF,0;128;255,1;0;0;1;180;100,reflect|${orientation}|${points}`;
const openQuad = "50,50,50,50,50,50;310,50,310,50,310,50;310,150,310,150,310,150;50,150,50,150,50,150";

test("convert refuses a three-stop slice when the wire contour is open", () => {
    const result = convert(extractionWithRows("/tmp/movie.fla", [sliceRow(0, "open", openQuad)], 0, 0, 1));
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert refuses a three-stop slice with a collinear wire corner", () => {
    const result = convert(extractionWithRows("/tmp/movie.fla", [sliceRow(0, "1", "50,50;100,0;50,0;0,0")], 0, 0, 1));
    assert.deepEqual(result.diagnostics, [{ frame: 1, layer: "Shapes", kind: "non-solid-fill" }]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert refuses a three-stop slice whose wire contour changes closedness between frames", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [sliceRow(0, "1", "50,50;310,50;310,150;50,150"), sliceRow(1, "open", openQuad)],
            0,
            1,
            2,
        ),
    );
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});

test("convert refuses a three-stop slice whose wire contour changes tangents between frames", () => {
    const result = convert(
        extractionWithRows(
            "/tmp/movie.fla",
            [sliceRow(0, "1", "50,50;310,50;310,150;50,150"), sliceRow(1, "1", "50,50,60,50;310,50;310,150;50,150")],
            0,
            1,
            2,
        ),
    );
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Shapes", kind: "non-solid-fill" },
        { frame: 2, layer: "Shapes", kind: "non-solid-fill" },
    ]);
    assert.deepEqual(result.animation.layers, []);
});
