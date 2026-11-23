import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
    TWEEN_POSITION_TOLERANCE,
    TWEEN_ROTATION_TOLERANCE,
    TWEEN_SCALE_TOLERANCE,
} from "../../src/tools/lottie/model.js";
import { animation, checkedConvert, contourKeys, rectangle } from "./convert-helpers.js";

test("convert compacts Classic linear and quadratic eases into two path keys", () => {
    for (const ease of [-100, 0, 100]) {
        const mid = 20 + ease / 10;
        const result = animation([
            rectangle(0),
            rectangle(1, "16711680", `${mid},0;${mid + 10},0;${mid + 10},10;${mid},10`),
            rectangle(2, "16711680", "40,0;50,0;50,10;40,10"),
            `E|0|2|0|${ease}`,
            "D|0|Layer|tween-baked|classic",
            "D|1|Layer|tween-baked|classic",
        ]);
        const keys = contourKeys(result);
        assert.deepEqual(
            keys?.map(({ t }) => t),
            [0, 2],
        );
        assert.deepEqual(keys?.[0]?.o, { x: 1 / 3, y: (1 + ease / 100) / 3 });
        assert.deepEqual(keys?.[0]?.i, { x: 2 / 3, y: (2 + ease / 100) / 3 });
        assert.deepEqual(result.diagnostics, []);
    }
});

test("convert preserves shared and terminal keys and leaves rejected easing spans baked", () => {
    const result = checkedConvert(
        [
            "META|/tmp/movie.fla|movie.fla|24|550|400|9|0|8",
            ...[0, 10, 20, 30, 40, 50, 80, 70, 70].map((x, frame) =>
                rectangle(frame, "16711680", `${x},0;${x + 10},0;${x + 10},10;${x},10`),
            ),
            "E|1|3|0|0",
            "E|3|5|0|0",
            "E|5|7|0|0",
            "D|5|Layer|tween-baked|classic",
            "D|6|Layer|tween-baked|classic",
        ].join("\n"),
    );
    const keys = contourKeys(result);
    assert.deepEqual(
        keys?.map(({ t, h }) => [t, h]),
        [
            [0, 1],
            [1, undefined],
            [3, undefined],
            [5, 1],
            [6, 1],
            [7, 1],
            [8, 1],
            [9, undefined],
        ],
    );
    assert.deepEqual(
        result.diagnostics.map(({ frame, kind, reason }) => [frame, kind, reason]),
        [
            [6, "tween-baked", "classic"],
            [7, "tween-baked", "classic"],
        ],
    );
});

test("JSFL and model.ts share the same ease tolerance literals", () => {
    // Group helpers live in tween-group.jsfl; read both so the literals' new home stays checked.
    const jsfl = [
        readFileSync("server/jsfl/lottie/export-lottie.jsfl", "utf8"),
        readFileSync("server/jsfl/lottie/tween-group.jsfl", "utf8"),
    ].join("\n");
    const ts = readFileSync("server/src/tools/lottie/model.ts", "utf8");
    // The two sides cannot import each other; a mismatch would silently diverge the Bezier decision.
    assert.match(jsfl, /Math\.sqrt\(dx \* dx \+ dy \* dy\) > 0\.5/);
    assert.match(jsfl, /> 0\.01 \* m\.a/);
    assert.match(ts, /TWEEN_POSITION_TOLERANCE = 0\.5/);
    assert.equal(TWEEN_POSITION_TOLERANCE, 0.5);
    assert.equal(TWEEN_SCALE_TOLERANCE, 0.01);
    assert.equal(TWEEN_ROTATION_TOLERANCE, 1);
    assert.match(jsfl, /GROUP_POSITION_TOLERANCE = 0\.5/);
    assert.match(jsfl, /GROUP_SCALE_TOLERANCE = 0\.01/);
    assert.match(jsfl, /GROUP_ROTATION_TOLERANCE = 1/);
});
