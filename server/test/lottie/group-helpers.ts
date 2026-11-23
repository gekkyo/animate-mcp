import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convert } from "../../src/tools/lottie/convert.js";
import { runExportLottieJsfl } from "./harness.js";
import { callExportLottie, stageLayerNames } from "./payload.js";

/**
 * Runs the production JSFL and decodes a successful extraction through `convert`.
 * Every group/instance-run test calls this, so a slot or kind collision fails in `convert`
 * (CODING_STANDARDS §26) without per-test opt-in; a run that reports a JSFL error skips the decode.
 * @param options Harness options for the export.
 * @returns The harness run result.
 */
export async function runGroupExport(
    options: Parameters<typeof runExportLottieJsfl>[0],
): Promise<Awaited<ReturnType<typeof runExportLottieJsfl>>> {
    const run = await runExportLottieJsfl(options);
    if (run.error === undefined) {
        // Decoding here is the assertion: `convert` throws on a slot or kind collision.
        stageLayerNames(run.result);
    }
    return run;
}

/**
 * Builds a rotation matrix like the per-frame matrices Animate reads after convertToKeyframes (probe evidence).
 * @param degrees Rotation angle.
 * @param tx Horizontal translation.
 * @param ty Vertical translation.
 * @returns Animate-style matrix.
 */
export const rotation = (degrees: number, tx: number, ty: number) => {
    const radians = (degrees * Math.PI) / 180;
    return { a: Math.cos(radians), b: Math.sin(radians), c: -Math.sin(radians), d: Math.cos(radians), tx, ty };
};

/**
 * Reads the vertex list of the first shape row in one frame.
 * @param payload Raw JSFL result.
 * @param frame Zero-based frame.
 * @returns Vertex coordinates, or undefined when the frame has no shape row.
 */
export const verticesAt = (payload: unknown, frame: number) =>
    String(payload)
        .split("\n")
        .find((line) => line.startsWith(`S|${frame}|`))
        ?.split("|")[6]
        .split(";")
        .map((point) => point.split(",").map(Number));

/**
 * Runs the exporter with one Classic span on a single "Move" symbol layer.
 * @param tweenSpan Span fixture.
 * @param parentFrameCount Timeline frame count.
 * @returns JSFL run result.
 */
export const runTweenSpan = (
    tweenSpan: NonNullable<Parameters<typeof runExportLottieJsfl>[0]["tweenSpan"]>,
    parentFrameCount: number,
) => runGroupExport({ symbols: [{ name: "Move" }], parentFrameCount, tweenSpan });

/**
 * Reads the endpoint rotations of the first G (group transform) row.
 * @param rows Export output rows.
 * @returns Start and end rotation in degrees, or undefined without a group row.
 */
export function groupRotations(rows: string[]): { start: number; end: number } | undefined {
    const row = rows.find((line) => line.startsWith("G|"));
    if (!row) {
        return undefined;
    }
    const fields = row.split("|").map(Number);
    return { start: fields[9], end: fields[14] };
}

/**
 * Lists a layer's `tween-baked` diagnostic frames and reasons.
 * @param payload Raw JSFL result.
 * @param layer Layer name.
 * @returns Zero-based frame and reason pairs in row order.
 */
export function bakedDiagnostics(payload: unknown, layer: string) {
    return String(payload)
        .split("\n")
        .filter((row) => row.startsWith("D|"))
        .map((row) => row.split("|"))
        .filter(([, , name, kind]) => decodeURIComponent(name) === layer && kind === "tween-baked")
        .map(([, frame, , , reason]) => ({ frame: Number(frame), reason }));
}

/**
 * Samples one converted layer's time remap at a parent frame.
 * @param layer Converted Lottie layer.
 * @param frame Zero-based parent frame.
 * @param frameRate Parent frame rate.
 * @returns Symbol-local frame the layer shows, or undefined without a remap.
 */
export const remapFrame = (
    layer: ReturnType<typeof convert>["animation"]["layers"][number],
    frame: number,
    frameRate = 24,
): number | undefined => {
    const remap = layer.tm;
    if (!remap) {
        return undefined;
    }
    if (remap.a === 0) {
        return Math.round(remap.k * frameRate);
    }
    // The converter writes one key per slope change, so a whole-frame sample is either a key or
    // lies on the linear segment between two keys.
    let index = 0;
    while (index + 1 < remap.k.length && remap.k[index + 1].t <= frame) {
        index++;
    }
    const key = remap.k[index];
    const next = remap.k[index + 1];
    const value = next ? key.s[0] + ((frame - key.t) / (next.t - key.t)) * (next.s[0] - key.s[0]) : key.s[0];
    return Math.round(value * frameRate);
};

/**
 * Reads the playhead the converted instance layers show on each parent frame.
 * @param payload Raw JSFL result.
 * @param frameCount Exported frame count.
 * @returns Symbol-local frame per parent frame, or undefined where no layer covers it.
 */
export const playheads = (payload: unknown, frameCount: number) => {
    const layers = convert(String(payload)).animation.layers;
    return Array.from({ length: frameCount }, (_, frame) => {
        // A raised `op` (a playhead ahead of parent time) overlaps the next run at its boundary
        // frame; that earlier layer is faded out there, so the later run (higher `ip`) owns it.
        const covering = layers.filter((candidate) => candidate.ip <= frame && frame < candidate.op);
        const layer = covering.reduce<(typeof covering)[number] | undefined>(
            (latest, candidate) => (latest === undefined || candidate.ip >= latest.ip ? candidate : latest),
            undefined,
        );
        // A layer with no remap plays at parent time.
        return layer ? (remapFrame(layer, frame) ?? frame) : undefined;
    });
};

/**
 * Lists each instance row's visible range.
 * @param payload Raw JSFL result.
 * @returns "start|end" of every instance row, in row order.
 */
export const instanceRanges = (payload: unknown) =>
    String(payload)
        .split("\n")
        .filter((row) => row.startsWith("I|"))
        .map((row) => row.split("|").slice(6, 8).join("|"));

/**
 * Writes one extraction payload through the tool and reads the Lottie layers back.
 * @param payload Raw JSFL result.
 * @returns Asset ids and each layer's `[name, ip, op, refId]`.
 */
export async function writtenAnimation(payload: unknown) {
    const root = await mkdtemp(join(tmpdir(), "lottie-movieclip-tween-"));
    const called = await callExportLottie("", { outputDir: root }, String(payload));
    try {
        assert.equal(called.result.isError, undefined);
        const path = (called.result.structuredContent as { path?: string } | undefined)?.path;
        assert.ok(path);
        const written = JSON.parse(await readFile(path, "utf8")) as {
            assets: { id: string }[];
            layers: { nm: string; ip: number; op: number; refId?: string }[];
        };
        return {
            assets: written.assets.map((asset) => asset.id),
            layers: written.layers.map((layer) => [layer.nm, layer.ip, layer.op, layer.refId]),
        };
    } finally {
        await rm(root, { recursive: true, force: true });
        await rm(called.directory, { recursive: true, force: true });
    }
}

/**
 * Builds per-frame matrices whose pivot moves along a straight line while rotation advances.
 * @param count Number of frames.
 * @param stepDegrees Rotation step per frame (default 30).
 * @returns Animate-style matrices with a fixed local pivot at (10, 20).
 */
export const pivotFrames = (count: number, stepDegrees = 30) => {
    const pivot = { x: 10, y: 20 };
    return Array.from({ length: count }, (_, frame) => {
        const radians = (frame * stepDegrees * Math.PI) / 180;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        const worldX = 40 + frame * 10;
        return {
            a: cos,
            b: sin,
            c: -sin,
            d: cos,
            tx: worldX - (cos * pivot.x - sin * pivot.y),
            ty: 60 - (sin * pivot.x + cos * pivot.y),
        };
    });
};

/**
 * Builds a Motion XML that fades instance alpha linearly over a span (24 fps, TimeScale 24000).
 * @param startPercent Alpha at the span start.
 * @param endPercent Alpha at the terminal keyframe.
 * @param spanLength Frames between the span's keyframes.
 * @returns Motion object XML with position/rotation/scale at their defaults.
 */
export const motionFadeXml = (startPercent: number, endPercent: number, spanLength: number) => {
    const timeScale = 24000;
    const duration = spanLength * (timeScale / 24);
    /**
     * Reads the linear alpha at one curve fraction.
     * @param fraction Curve fraction from 0 to 1.
     * @returns Alpha percent at that fraction.
     */
    const at = (fraction: number) => startPercent + (endPercent - startPercent) * fraction;
    return `<AnimationCore TimeScale="${timeScale}" Version="1" duration="${duration}"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Motion_Y"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Rotation_Z"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Transformation"><Property id="Scale_X"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property><Property id="Scale_Y"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Colors"><Property id="Alpha_Amount"><Keyframe anchor="0,${startPercent}" next="${duration * 0.25},${at(0.25)}" previous="0,${startPercent}" roving="0" timevalue="0"/><Keyframe anchor="0,${endPercent}" next="0,${endPercent}" previous="${-duration * 0.25},${at(0.75)}" roving="0" timevalue="${duration}"/></Property></PropertyContainer></AnimationCore>`;
};

/**
 * Builds a Motion XML with explicit Alpha_Amount keys (times in milliseconds at 24 fps).
 * @param keys Alpha keys with time/value and outgoing/incoming handles.
 * @returns Motion object XML with position/rotation/scale at their defaults.
 */
export const motionAlphaKeysXml = (
    keys: {
        time: number;
        value: number;
        nextTime: number;
        nextValue: number;
        previousTime: number;
        previousValue: number;
    }[],
) =>
    `<AnimationCore TimeScale="24000" Version="1" duration="${keys[keys.length - 1].time}"><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5"/><PropertyContainer id="Basic_Motion"><Property id="Motion_X"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Motion_Y"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property><Property id="Rotation_Z"><Keyframe anchor="0,0" next="0,0" previous="0,0" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Transformation"><Property id="Scale_X"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property><Property id="Scale_Y"><Keyframe anchor="0,100" next="0,100" previous="0,100" roving="0" timevalue="0"/></Property></PropertyContainer><PropertyContainer id="Colors"><Property id="Alpha_Amount">${keys
        .map(
            (key) =>
                `<Keyframe anchor="0,${key.value}" next="${key.nextTime},${key.nextValue}" previous="${key.previousTime},${key.previousValue}" roving="0" timevalue="${key.time}"/>`,
        )
        .join("")}</Property></PropertyContainer></AnimationCore>`;

/**
 * Reads the animation a run's rows decode to.
 * @param payload Raw JSFL result.
 * @returns Decoded Lottie animation.
 */
export const animationOf = (payload: unknown) => convert(String(payload)).animation;

/**
 * Builds a rotation matrix with a uniform scale, like Animate's live Motion pose reads.
 * @param degrees Rotation angle.
 * @param scale Uniform scale factor.
 * @param tx Horizontal translation.
 * @param ty Vertical translation.
 * @returns Animate-style matrix.
 */
export const scaledRotation = (degrees: number, scale: number, tx: number, ty: number) => {
    const matrix = rotation(degrees, tx, ty);
    return { ...matrix, a: matrix.a * scale, b: matrix.b * scale, c: matrix.c * scale, d: matrix.d * scale };
};

/**
 * Builds a Motion XML whose position, rotation and scale channels carry two keys.
 * Position anchors are deltas from the span start; rotation is degrees and scale percent.
 * @param channels Channel start/end anchors.
 * @param channels.x Position X anchors (a delta from the span start).
 * @param channels.y Position Y anchors (a delta from the span start).
 * @param channels.rotation Rotation anchors in degrees.
 * @param channels.scale Scale anchors in percent.
 * @param curve Normalized cubic control points.
 * @param spanLength Frames between the span's keyframes.
 * @param xCurve Optional separate X control points, so a test can make X and Y differ.
 * @param transformPoint Transform point percentages of the symbol bounds.
 * @param alpha Optional constant Alpha_Amount anchor.
 * @returns Motion object XML.
 */
export const motionTransformXml = (
    channels: { x: [number, number]; y: [number, number]; rotation: [number, number]; scale: [number, number] },
    curve: [number, number, number, number] = [0.25, 0.25, 0.75, 0.75],
    spanLength = 2,
    xCurve: [number, number, number, number] = curve,
    transformPoint: [number, number] = [0.5, 0.5],
    alpha?: number,
) => {
    const timeScale = 24000;
    const duration = spanLength * (timeScale / 24);
    /**
     * Writes one two-key channel with the same normalized handles.
     * @param id Property id.
     * @param start Start anchor.
     * @param end End anchor.
     * @param points Normalized cubic control points for this channel.
     * @returns Property XML.
     */
    const channel = (id: string, start: number, end: number, points = curve) => {
        const delta = end - start;
        return `<Property id="${id}"><Keyframe anchor="0,${start}" next="${duration * points[0]},${start + delta * points[1]}" previous="0,${start}" roving="0" timevalue="0"/><Keyframe anchor="0,${end}" next="0,${end}" previous="${-duration * (1 - points[2])},${start + delta * points[3]}" roving="0" timevalue="${duration}"/></Property>`;
    };
    const colors =
        alpha === undefined
            ? ""
            : `<PropertyContainer id="Colors"><Property id="Alpha_Amount"><Keyframe anchor="0,${alpha}" next="0,${alpha}" previous="0,${alpha}" roving="0" timevalue="0"/></Property></PropertyContainer>`;
    return `<AnimationCore TimeScale="${timeScale}" Version="1" duration="${duration}"><TimeMap strength="0" type="Quadratic"/><Settings orientToPath="0" xformPtXOffsetPct="${transformPoint[0]}" xformPtYOffsetPct="${transformPoint[1]}" xformPtZOffsetPixels="0"/><PropertyContainer id="Basic_Motion">${channel("Motion_X", ...channels.x, xCurve)}${channel("Motion_Y", ...channels.y)}${channel("Rotation_Z", ...channels.rotation)}</PropertyContainer><PropertyContainer id="Transformation">${channel("Scale_X", ...channels.scale)}${channel("Scale_Y", ...channels.scale)}</PropertyContainer>${colors}</AnimationCore>`;
};

/**
 * Builds the stage matrix of a Motion pose about a transform point.
 * @param progress Curve progress from 0 to 1.
 * @param localT Transform point in symbol-local coordinates (the Move symbol's (40,50) by default).
 * @param localT.x Transform point X.
 * @param localT.y Transform point Y.
 * @param startPose Span-start origin.
 * @param startPose.x Span-start origin X.
 * @param startPose.y Span-start origin Y.
 * @returns Animate-style matrix.
 */
export const transformPose = (
    progress: number,
    localT: { x: number; y: number } = { x: 40, y: 50 },
    startPose: { x: number; y: number } = { x: 100, y: 60 },
) => {
    const radians = (60 * progress * Math.PI) / 180;
    const scale = 1 + 0.5 * progress;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const t = { x: startPose.x + localT.x + 200 * progress, y: startPose.y + localT.y + 50 * progress };
    return {
        a: cos * scale,
        b: sin * scale,
        c: -sin * scale,
        d: cos * scale,
        tx: t.x - (localT.x * cos - localT.y * sin) * scale,
        ty: t.y - (localT.x * sin + localT.y * cos) * scale,
    };
};

/**
 * Solves one normalized cubic's value at a time fraction.
 * @param curve Normalized control points.
 * @param target Time fraction.
 * @returns Value fraction.
 */
export const curveProgress = (curve: [number, number, number, number], target: number) => {
    let low = 0;
    let high = 1;
    for (let step = 0; step < 60; step++) {
        const mid = (low + high) / 2;
        const inverse = 1 - mid;
        const x = 3 * inverse * inverse * mid * curve[0] + 3 * inverse * mid * mid * curve[2] + mid ** 3;
        if (x < target) {
            low = mid;
        } else {
            high = mid;
        }
    }
    const u = (low + high) / 2;
    const inverse = 1 - u;
    return 3 * inverse * inverse * u * curve[1] + 3 * inverse * u * u * curve[3] + u ** 3;
};

/**
 * Builds a Motion XML whose p/r/s channels carry three linear keys (a multi-segment span).
 * @param channels Channel values at the three keys.
 * @param channels.x Position X values.
 * @param channels.y Position Y values.
 * @param channels.rotation Rotation values in degrees.
 * @param channels.scale Scale values in percent.
 * @param spanLength Frames between the first and last keyframes.
 * @returns Motion object XML.
 */
export const motionMultiSegmentXml = (
    channels: {
        x: [number, number, number];
        y: [number, number, number];
        rotation: [number, number, number];
        scale: [number, number, number];
    },
    spanLength = 2,
) => {
    const timeScale = 24000;
    const duration = spanLength * (timeScale / 24);
    const middle = duration / 2;
    const third = middle / 3;
    /**
     * Writes one three-key linear channel.
     * @param id Property id.
     * @param values Channel values at the three keys.
     * @returns Property XML.
     */
    const channel = (id: string, values: [number, number, number]) => {
        const [first, second, last] = values;
        return `<Property id="${id}"><Keyframe anchor="0,${first}" next="${third},${first + (second - first) / 3}" previous="0,${first}" roving="0" timevalue="0"/><Keyframe anchor="0,${second}" next="${third},${second + (last - second) / 3}" previous="${-third},${second - (second - first) / 3}" roving="0" timevalue="${middle}"/><Keyframe anchor="0,${last}" next="0,${last}" previous="${-third},${last - (last - second) / 3}" roving="0" timevalue="${duration}"/></Property>`;
    };
    return `<AnimationCore TimeScale="${timeScale}" Version="1" duration="${duration}"><TimeMap strength="0" type="Quadratic"/><Settings orientToPath="0" xformPtXOffsetPct="0.5" xformPtYOffsetPct="0.5" xformPtZOffsetPixels="0"/><PropertyContainer id="Basic_Motion">${channel("Motion_X", channels.x)}${channel("Motion_Y", channels.y)}${channel("Rotation_Z", channels.rotation)}</PropertyContainer><PropertyContainer id="Transformation">${channel("Scale_X", channels.scale)}${channel("Scale_Y", channels.scale)}</PropertyContainer></AnimationCore>`;
};
