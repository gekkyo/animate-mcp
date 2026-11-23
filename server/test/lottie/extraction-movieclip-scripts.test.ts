import assert from "node:assert/strict";
import { test } from "node:test";
import { runExportLottieJsfl } from "./harness.js";
import { firstXs } from "./payload.js";

test("production export_lottie JSFL simulates MovieClip keyframe scripts and labels", async () => {
    const contents = [["shape"], ["shape"], ["shape"]];
    const stop = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [{ name: "Stop", itemType: "movie clip", contents, scripts: { 2: "stop();" } }],
    });
    const label = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Label",
                itemType: "movie clip",
                contents,
                scripts: { 0: "this.gotoAndStop('end');" },
                labels: { 2: "end" },
            },
        ],
    });
    const loopBack = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "LoopBack",
                itemType: "movie clip",
                contents,
                scripts: { 0: "stop(); play();", 2: "gotoAndPlay(1);" },
            },
        ],
    });
    for (const run of [stop, label, loopBack]) {
        assert.equal(run.error, undefined);
    }
    // The row carries the runtime playhead per visible frame: a stop() holds, a goto jumps.
    assert.match(String(stop.result), /\|movieclip\|0\|0\|5\|.*\|0,1,2,2,2$/m);
    assert.match(String(label.result), /\|movieclip\|2\|0\|4\|.*\|2,2,2,2$/m);
    assert.match(String(loopBack.result), /\|movieclip\|0\|0\|5\|.*\|0,1,0,1,0$/m);
});

test("production export_lottie JSFL keeps the last goto on one keyframe", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Last",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndStop(2); this.gotoAndStop(3);" },
            },
        ],
    });
    assert.equal(error, undefined);
    // AIR 51.3.1 probe (`air-probe5`): the runtime commits only the last goto's target and the
    // intermediate target's script never runs (`order=SAE`, `midRan=0`, `endRan=1`), so index 1 is
    // never visible.
    assert.match(String(result), /\|movieclip\|2\|0\|5\|.*\|2,2,2,2,2$/m);
});

test("production export_lottie JSFL reads a numeric goto as zero-based on Canvas documents", async () => {
    /**
     * Exports the one-clip fixture as the given document type.
     * @param documentType Animate document type, or undefined for AS3.
     * @returns The export run result.
     */
    const run = (documentType: string | undefined) =>
        runExportLottieJsfl({
            documentType,
            parentFrameCount: 3,
            symbols: [
                {
                    name: "Num",
                    itemType: "movie clip",
                    contents: [["shape"], ["shape"], ["shape"]],
                    scripts: { 0: "this.gotoAndStop(1);" },
                },
            ],
        });
    const as3 = await run(undefined);
    const canvas = await run("htmlcanvas");
    assert.equal(as3.error, undefined);
    assert.equal(canvas.error, undefined);
    // CreateJS resolves a number as the frame index itself; AS3 counts from 1.
    assert.match(String(as3.result), /\|movieclip\|0\|0\|3\|.*\|0,0,0$/m);
    assert.match(String(canvas.result), /\|movieclip\|1\|0\|3\|.*\|1,1,1$/m);
});

test("production export_lottie JSFL falls back on a Canvas numeric goto past the last frame", async () => {
    // unverified: what the published Canvas runtime does for an out-of-range goto; the export stays conservative.
    const { result, error } = await runExportLottieJsfl({
        documentType: "htmlcanvas",
        parentFrameCount: 3,
        symbols: [
            {
                name: "Past",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndStop(3);" },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /frame-script/);
});

test("production export_lottie JSFL lets a goto's play state stand over a later stop", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Stand",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndPlay(2); stop();" },
            },
        ],
    });
    assert.equal(error, undefined);
    // AIR 51.3.1 probe: a stop() after a goto in the same script does not override the goto's state, so
    // the clip keeps playing from index 1; each wrap through frame 0 re-applies the goto.
    assert.match(String(result), /\|movieclip\|1\|0\|5\|.*\|1,2,1,2,1$/m);
});

test("production export_lottie JSFL does not re-run a goto to the frame already playing", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Self",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndStop(1);" },
            },
        ],
    });
    assert.equal(error, undefined);
    // AIR 51.3.1 probe (`air-probe5`): a goto to the current frame from inside its own script is not a
    // re-entry (`entries=1` after several ticks), so the script runs once and the clip stays stopped
    // instead of falling back as a cycle.
    assert.match(String(result), /\|movieclip\|0\|0\|5\|.*\|0,0,0,0,0$/m);
    assert.doesNotMatch(String(result), /frame-script/);
});

test("production export_lottie JSFL runs the target keyframe's script after the source statements", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Target",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: "this.gotoAndPlay(3);", 2: "stop();" },
            },
        ],
    });
    assert.equal(error, undefined);
    // The target frame's stop() runs after the source script, so the clip holds at index 2.
    assert.match(String(result), /\|movieclip\|2\|0\|5\|.*\|2,2,2,2,2$/m);
});

test("production export_lottie JSFL falls back for a cycle that only playback would reach", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Cycle",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
                // A per-keyframe first-goto map sees only 0 -> 2 and 3 -> 0; the loop runs through the
                // second goto (0 -> 3 -> 0) and appears only when the statements are applied.
                scripts: { 0: "gotoAndPlay(3); gotoAndPlay(4);", 3: "gotoAndPlay(1);" },
            },
        ],
    });
    assert.equal(error, undefined);
    // The cycle is detected before playback, so the whole symbol falls back to simple looping.
    assert.match(String(result), /D\|0\|Cycle\|frame-script/);
    assert.match(String(result), /\|movieclip\|0\|0\|5\|.*\|0,1,2,3,0$/m);
});

test("production export_lottie JSFL diagnoses unsupported MovieClip scripts and falls back to its loop", async () => {
    for (const script of ["if (ready) { stop(); }", "gotoAndPlay(current);", 'gotoAndStop("missing");']) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 4,
            symbols: [
                {
                    name: "Movie",
                    itemType: "movie clip",
                    contents: [["shape"], ["shape"], ["shape"]],
                    scripts: { 0: script },
                },
            ],
        });
        assert.equal(error, undefined);
        assert.match(String(result), /D\|0\|Movie\|frame-script/);
        // The row still carries simple-loop playback for every visible frame.
        assert.match(String(result), /\|movieclip\|0\|0\|4\|.*\|100\|0,1,2,0$/m);
    }
});

test("production export_lottie JSFL rejects invalid call arguments before playback", async () => {
    for (const script of ["stop(1);", "gotoAndStop();", "gotoAndStop(0);", "gotoAndStop(4);"]) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 5,
            symbols: [
                {
                    name: "Movie",
                    itemType: "movie clip",
                    contents: [["shape"], ["shape"], ["shape"]],
                    scripts: { 0: script },
                },
            ],
        });
        assert.equal(error, undefined);
        assert.match(String(result), /D\|0\|Movie\|frame-script/);
        assert.match(String(result), /\|movieclip\|0\|0\|5\|.*\|0,1,2,0,1$/m);
    }
});

test("production export_lottie JSFL rejects unreachable jump cycles for the whole MovieClip", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 5,
        symbols: [
            {
                name: "Movie",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"], ["shape"]],
                scripts: { 0: "gotoAndPlay(3);", 1: "gotoAndPlay(4);", 3: "gotoAndPlay(2);" },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /D\|0\|Movie\|frame-script/);
    assert.match(String(result), /\|movieclip\|0\|0\|5\|.*\|0,1,2,3,0$/m);
});

test("production export_lottie JSFL chooses simple-loop fallback for the whole MovieClip", async () => {
    const fixtures: Record<number, string>[] = [
        { 0: "gotoAndPlay(2);", 2: "if (ready) stop();" },
        { 0: "gotoAndPlay(2); unsupported();" },
    ];
    for (const scripts of fixtures) {
        const { result, error } = await runExportLottieJsfl({
            parentFrameCount: 4,
            symbols: [{ name: "Movie", itemType: "movie clip", contents: [["shape"], ["shape"], ["shape"]], scripts }],
        });
        assert.equal(error, undefined);
        assert.match(String(result), /D\|0\|Movie\|frame-script/);
        assert.match(String(result), /\|movieclip\|0\|0\|4\|.*\|100\|0,1,2,0$/m);
    }
});

test("production export_lottie JSFL accepts newline-delimited calls without semicolons and comments", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 4,
        symbols: [
            {
                name: "Movie",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 1: "// ignored\n/* also ignored */\nthis.stop()\n" },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.doesNotMatch(String(result), /frame-script/);
    assert.match(String(result), /\|movieclip\|0\|0\|4\|.*\|0,1,1,1$/m);
});

test("production export_lottie JSFL rejects frame comments as goto labels", async () => {
    const { result, error } = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [
            {
                name: "Movie",
                itemType: "movie clip",
                contents: [["shape"], ["shape"], ["shape"]],
                scripts: { 0: 'gotoAndStop("note");' },
                labels: { 2: "note" },
                labelTypes: { 2: "comment" },
            },
        ],
    });
    assert.equal(error, undefined);
    assert.match(String(result), /D\|0\|Movie\|frame-script/);
    assert.deepEqual(firstXs(result), [10, 20, 30]);
});

test("production export_lottie JSFL ignores Graphic scripts but diagnoses main-timeline keyframe scripts", async () => {
    const graphic = await runExportLottieJsfl({
        parentFrameCount: 3,
        symbols: [{ name: "Graphic", contents: [["shape"], ["shape"], ["shape"]], scripts: { 0: "stop();" } }],
    });
    const main = await runExportLottieJsfl({ mainScripts: { 1: "stop();" } });
    const emptyMain = await runExportLottieJsfl({ mainScripts: { 1: " \n\t " } });
    assert.equal(graphic.error, undefined);
    assert.deepEqual(firstXs(graphic.result), [10, 20, 30]);
    assert.doesNotMatch(String(graphic.result), /frame-script/);
    assert.equal(main.error, undefined);
    assert.match(String(main.result), /D\|1\|Shapes\|frame-script/);
    assert.match(String(main.result), /S\|1\|0\|Shapes\|/);
    assert.equal(emptyMain.error, undefined);
    assert.doesNotMatch(String(emptyMain.result), /frame-script/);
});
