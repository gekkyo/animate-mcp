import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { convert } from "../../src/tools/lottie/convert.js";
import {
    assertFixtureReadback,
    assertFlattenedSymbolExport,
    assertLongRangeExport,
    assertLongSymbolExport,
    LONG_FRAME_COUNT,
    LONG_SYMBOL_NAME,
    RANGE_LEFT,
    RANGE_TIMELINE_FRAMES,
    SYMBOL_LEFT,
} from "../../verification/smoke/lib/lottie/long/assertions.mjs";
import {
    createLongRangeFixture,
    createLongSymbolFixture,
    shearLongSymbolInstance,
} from "../../verification/smoke/lib/lottie/long/fixtures-long.mjs";
import { runGroupExport } from "./group-helpers.js";
import { extraction } from "./payload.js";

// Host-side `${JSON.stringify(...)}` is already expanded in the generated text, so any remaining `JSON` is a bug.
const UNAVAILABLE_IN_JSFL =
    /\bJSON\b|\bObject\.(?:keys|create|defineProperty)\b|\bArray\.isArray\b|\.(?:forEach|map|filter|reduce|reduceRight|some|every|trim|bind)\(|=>|\bconst\b|\blet\b|`/;

/**
 * Builds 300 one-shape symbol frames.
 * @returns Symbol contents.
 */
const longContents = () => Array.from({ length: LONG_FRAME_COUNT }, () => ["shape" as const]);

test("long-smoke assertions accept a VM-built 300-frame symbol as an Instance row", async () => {
    const run = await runGroupExport({
        symbols: [{ name: LONG_SYMBOL_NAME, contents: longContents() }],
        parentFrameCount: LONG_FRAME_COUNT,
    });
    assert.equal(run.error, undefined);
    const { animation, diagnostics } = convert(String(run.result));
    assertLongSymbolExport({ frameCount: animation.op - animation.ip, diagnostics }, animation);
    // A diagnostic or a wrong frame count fails the live assertion.
    assert.throws(() => assertLongSymbolExport({ frameCount: LONG_FRAME_COUNT, diagnostics: [{}] }, animation));
    assert.throws(() => assertLongSymbolExport({ frameCount: 240, diagnostics }, animation));
});

test("long-smoke assertions accept a sheared 300-frame symbol as a flattened export and reject an Instance row", async () => {
    const run = await runGroupExport({
        symbols: [
            {
                name: LONG_SYMBOL_NAME,
                contents: longContents(),
                matrix: { a: 1, b: 0, c: 0.3, d: 1, tx: 0, ty: 0 },
            },
        ],
        parentFrameCount: LONG_FRAME_COUNT,
    });
    assert.equal(run.error, undefined);
    const { animation, diagnostics } = convert(String(run.result));
    assertFlattenedSymbolExport({ frameCount: LONG_FRAME_COUNT, diagnostics }, animation);
    const row = await runGroupExport({
        symbols: [{ name: LONG_SYMBOL_NAME, contents: longContents() }],
        parentFrameCount: LONG_FRAME_COUNT,
    });
    assert.throws(() =>
        assertFlattenedSymbolExport({ frameCount: LONG_FRAME_COUNT }, convert(String(row.result)).animation),
    );
});

test("long-smoke assertions accept a 300-frame range starting after frame 1 and the 320-frame timeline", () => {
    const range = convert(extraction("/tmp/movie.fla", 10, 309, RANGE_TIMELINE_FRAMES));
    assertLongRangeExport(
        { frameCount: LONG_FRAME_COUNT, diagnostics: range.diagnostics },
        range.animation,
        LONG_FRAME_COUNT,
    );
    const whole = convert(extraction("/tmp/movie.fla", 0, RANGE_TIMELINE_FRAMES - 1, RANGE_TIMELINE_FRAMES));
    assertLongRangeExport(
        { frameCount: RANGE_TIMELINE_FRAMES, diagnostics: whole.diagnostics },
        whole.animation,
        RANGE_TIMELINE_FRAMES,
    );
    assert.throws(() =>
        assertLongRangeExport({ frameCount: 240, diagnostics: range.diagnostics }, range.animation, LONG_FRAME_COUNT),
    );
});

test("long-smoke fixture readback assertion rejects a wrong frame count, keyframe or coordinate", () => {
    const rows = Array.from({ length: 5 }, (_, frame) => ({ frame, startFrame: frame, left: SYMBOL_LEFT(frame) }));
    assertFixtureReadback(rows, 5, SYMBOL_LEFT, "ok");
    assert.throws(() => assertFixtureReadback(rows, 6, SYMBOL_LEFT, "count"));
    assert.throws(() => assertFixtureReadback(rows, 5, RANGE_LEFT, "left"));
    assert.throws(() =>
        assertFixtureReadback(
            rows.map((row) => ({ ...row, startFrame: 0 })),
            5,
            SYMBOL_LEFT,
            "keyframe",
        ),
    );
});

/** Fake Animate: records every generated JSFL (syntax-checked) and answers readbacks from the authored layout.
 * @param codes Receives each JSFL source.
 * @returns A runValue that echoes plausible readbacks.
 */
function fakeAnimate(codes: string[]) {
    /**
     * Answers one fixture step.
     * @param code Generated JSFL.
     * @param operation Step description.
     * @returns Canned JSFL result.
     */
    return async (code: string, operation: string) => {
        new Script(code); // a JSFL syntax error fails here instead of at the end of a live run
        // Animate's JSFL host is ES3 with no JSON (docs/animate-quirks.md); eslint.config.js blocks the same methods.
        assert.doesNotMatch(code, UNAVAILABLE_IN_JSFL, `${operation}: JSFL uses an API Animate does not provide`);
        codes.push(code);
        /**
         * Builds readback rows for a layout.
         * @param count Frame count.
         * @param left Authored left edge per frame.
         * @returns Readback rows.
         */
        const rows = (count: number, left: (frame: number) => number) =>
            Array.from({ length: count }, (_, frame) => ({ frame, startFrame: frame, left: left(frame) }));
        /**
         * Joins readback rows the way the JSFL does.
         * @param count Frame count.
         * @param left Authored left edge per frame.
         * @returns `frame,startFrame,left` rows joined by `;`.
         */
        const rowText = (count: number, left: (frame: number) => number) =>
            rows(count, left)
                .map((row) => `${row.frame},${row.startFrame},${row.left}`)
                .join(";");
        if (operation === "read back the long symbol") {
            return [LONG_FRAME_COUNT, 1, 0, rowText(LONG_FRAME_COUNT, SYMBOL_LEFT)].join("~");
        }
        if (operation === "place the long symbol on the stage") {
            const matrix = [1, 0, 0, 1, 30, 87.5];
            return [
                LONG_FRAME_COUNT,
                LONG_FRAME_COUNT,
                0,
                LONG_FRAME_COUNT,
                1,
                "symbol",
                LONG_SYMBOL_NAME,
                LONG_FRAME_COUNT,
                "loop",
                0,
                ...matrix,
            ].join("~");
        }
        if (operation === "shear the long symbol instance") {
            return `20~${LONG_FRAME_COUNT}`;
        }
        if (operation === "read back the long range fixture") {
            return [RANGE_TIMELINE_FRAMES, 1, 0, rowText(RANGE_TIMELINE_FRAMES, RANGE_LEFT)].join("~");
        }
        return "true";
    };
}

test("long-smoke fixture builders emit syntactically valid JSFL and pass their own readback asserts", async () => {
    const pathURI = "file:///tmp/long.fla";
    const symbolCodes: string[] = [];
    await createLongSymbolFixture(fakeAnimate(symbolCodes), pathURI);
    await shearLongSymbolInstance(fakeAnimate(symbolCodes), pathURI);
    const rangeCodes: string[] = [];
    await createLongRangeFixture(fakeAnimate(rangeCodes), pathURI);
    // Every generated JSFL was syntax-checked by fakeAnimate and carries the document guard.
    assert.ok([...symbolCodes, ...rangeCodes].every((code) => code.includes(pathURI)));
});

test("the JSFL guard flags the JSON, ES5 and arrow-function uses that failed or would fail live", () => {
    for (const bad of ["JSON.stringify(x)", "Object.keys(x)", "rows.map(f)", "const x = 1", "(() => 1)()"]) {
        assert.match(bad, UNAVAILABLE_IN_JSFL);
    }
    assert.doesNotMatch("var rows = []; result = rows.join(';');", UNAVAILABLE_IN_JSFL);
});

test("the symbol placement assertion rejects the recorded live matrix (tx -110.5) and keeps the designed 30", async () => {
    const pathURI = "file:///tmp/long.fla";
    /**
     * Runs the symbol builder with the stage readback reporting one tx.
     * @param tx Matrix tx the fake Animate reports.
     * @returns The builder promise.
     */
    const run = (tx: number) => {
        const inner = fakeAnimate([]);
        return createLongSymbolFixture(async (code: string, operation: string) => {
            const answer = await inner(code, operation);
            // verification-runs/lottie-render-2026-11-28T04-06-35-830Z-69715 read back this matrix for {x:60,y:100}.
            return operation === "place the long symbol on the stage"
                ? String(answer).replace(/~30~87\.5$/, `~${tx}~87.5`)
                : answer;
        }, pathURI);
    };
    await assert.rejects(run(-110.5), /tx -110\.5/);
    await run(30);
});
