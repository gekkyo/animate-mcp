import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../../src/tools/lottie/convert.js";

const meta = "META|/tmp/movie.fla|movie.fla|24|550|400|3|0|2";
/**
 * Creates a delimited shape record.
 * @param frame Zero-based frame.
 * @param fill Fill color.
 * @param points Encoded contour coordinates.
 * @returns Extraction record.
 */
const rectangle = (frame: number, fill = "16711680", points = "0,0;10,0;10,10;0,10") =>
    `S|${frame}|0|Layer|${fill}|1|${points}`;
/**
 * Converts selected records using a standard metadata header.
 * @param rows Extraction records.
 * @returns Converted animation data and diagnostics.
 */
const animation = (rows: string[]) => convert([meta, ...rows].join("\n"));

test("convert rejects malformed extraction metadata and records", () => {
    assert.throws(() => convert("bad"), /saved document/);
    assert.throws(() => animation(["S|9|0|Layer|1|1|0,0;1,0;1,1;0,1"]), /outside the requested frame range/);
});

test("convert parses fill color forms and rejects unsupported colors", () => {
    assert.deepEqual(
        animation([rectangle(0, "#12345680")]).animation.layers[0].shapes.find(({ ty }) => ty === "fl").c.k[0].s,
        [0x12 / 255, 0x34 / 255, 0x56 / 255, 1],
    );
    assert.throws(() => animation([rectangle(0, "#0000ffgg")]), /Unsupported fill color/);
});

test("convert translates quadratic controls into relative tangents", () => {
    const path = animation([
        rectangle(0, "16711680", "10,20,10,10;30,20,20,10;20,40,30,30"),
    ]).animation.layers[0].shapes.find(({ ty }) => ty === "sh").ks.k[0].s[0];
    assert.deepEqual(path.o[0], [20 / 3, -20 / 3]);
    assert.deepEqual(path.i[0], [0, -20 / 3]);
});

test("convert writes baked Shape vertices as per-frame holds without changing the diagnostic format", () => {
    const result = animation([
        rectangle(0),
        rectangle(1, "16711680", "2,0;18,0;18,12;2,12"),
        rectangle(2, "16711680", "4,0;26,0;26,14;4,14"),
        "D|0|Layer|tween-baked|shape",
        "D|1|Layer|tween-baked|shape",
        "D|1|Other|tween|not-keyframed",
    ]);
    const keys = result.animation.layers[0].shapes.find(({ ty }) => ty === "sh")?.ks.k;
    assert.deepEqual(
        keys?.slice(0, 3).map(({ h, s }) => [h, s?.[0]?.v[1]]),
        [
            [1, [10, 0]],
            [1, [18, 0]],
            [1, [26, 0]],
        ],
    );
    assert.deepEqual(
        result.diagnostics.map(({ kind, reason }) => [kind, reason]),
        [
            ["tween-baked", "shape"],
            ["tween-baked", "shape"],
            ["tween", "not-keyframed"],
        ],
    );
});

test("convert writes a rotating baked tween as one hold key of rotated vertices per frame", () => {
    // Frames 0-2 are baked Classic span frames (Animate's per-frame matrices); frame 3 is the end keyframe.
    const corners = [
        [0, 0],
        [40, 0],
        [40, 20],
        [0, 20],
    ];
    /**
     * Rotates the rectangle corners about the origin, then translates them.
     * @param degrees Rotation angle.
     * @param tx Horizontal translation.
     * @returns Rotated corner coordinates.
     */
    const rotated = (degrees: number, tx: number) => {
        const radians = (degrees * Math.PI) / 180;
        return corners.map(([x, y]) => [
            x * Math.cos(radians) - y * Math.sin(radians) + tx,
            x * Math.sin(radians) + y * Math.cos(radians) + 5,
        ]);
    };
    const frames = [0, 1, 2, 3].map((frame) => rotated(frame * 30, 10 + frame * 20));
    const extraction = [
        "META|/tmp/movie.fla|movie.fla|24|550|400|4|0|3",
        ...frames.map(
            (points, frame) => `S|${frame}|0|Layer|16711680|1|${points.map((point) => point.join(",")).join(";")}`,
        ),
        ...[0, 1, 2].map((frame) => `D|${frame}|Layer|tween-baked|classic`),
    ].join("\n");
    const result = convert(extraction);
    const keys = result.animation.layers[0].shapes.find(({ ty }) => ty === "sh").ks.k;
    assert.deepEqual(
        keys.slice(0, 4).map(({ t, h }) => ({ t, h })),
        [0, 1, 2, 3].map((t) => ({ t, h: 1 })),
    );
    for (const [frame, expected] of frames.entries()) {
        const actual = keys[frame].s[0].v as number[][];
        assert.equal(actual.length, 4);
        for (const [index, point] of expected.entries()) {
            assert.ok(Math.abs(actual[index][0] - point[0]) < 1e-9 && Math.abs(actual[index][1] - point[1]) < 1e-9);
        }
    }
    assert.deepEqual(result.diagnostics, [
        { frame: 1, layer: "Layer", kind: "tween-baked", reason: "classic" },
        { frame: 2, layer: "Layer", kind: "tween-baked", reason: "classic" },
        { frame: 3, layer: "Layer", kind: "tween-baked", reason: "classic" },
    ]);
});

test("convert pads changing path vertex counts and preserves hold keys", () => {
    const rows = [
        "S|0|0|Layer|16711680|1|0,0,0,0;1,0,1,0;1,1,1,1;0,1,0,1",
        "S|1|0|Layer|16711680|1|0,0,0,0;1,0,1,0;2,0,2,0;2,1,2,1;1,2,1,2;0,1,0,1",
    ];
    const keys = animation(rows).animation.layers[0].shapes.find(({ ty }) => ty === "sh").ks.k;
    assert.equal(keys[0].s[0].v.length, 6);
    assert.deepEqual(
        keys.slice(0, 2).map(({ t, h }) => ({ t, h })),
        [
            { t: 0, h: 1 },
            { t: 1, h: 1 },
        ],
    );
});
