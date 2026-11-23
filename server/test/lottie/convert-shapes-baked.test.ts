import assert from "node:assert/strict";
import { test } from "node:test";
import { animation, checkedConvert, contourKeys, rectangle } from "./convert-helpers.js";

test("convert writes baked Shape vertices as per-frame holds without changing the diagnostic format", () => {
    const result = animation([
        rectangle(0),
        rectangle(1, "16711680", "2,0;18,0;18,12;2,12"),
        rectangle(2, "16711680", "4,0;26,0;26,14;4,14"),
        "D|0|Layer|tween-baked|shape",
        "D|1|Layer|tween-baked|shape",
        "D|1|Other|tween|not-keyframed",
    ]);
    const keys = contourKeys(result);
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
    const result = checkedConvert(extraction);
    const keys = contourKeys(result);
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
