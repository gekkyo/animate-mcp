import { basename, extname } from "node:path";
import {
    type EaseSpan,
    type ExportFrame,
    type ExportInstance,
    type ExportShape,
    type ExportSymbol,
    type GroupSpan,
    type InstanceMatrix,
    type LayerOpacity,
    type LayerOpacityCurve,
    type LottieDiagnostic,
    type MotionTransformCurve,
    parseExtraction,
} from "./protocol.js";

export const TWEEN_POSITION_TOLERANCE = 0.5;
export const TWEEN_SCALE_TOLERANCE = 0.01;
export const TWEEN_ROTATION_TOLERANCE = 1;

type LottiePath = { c: boolean; v: [number, number][]; i: number[][]; o: number[][] };
type LottieKey<T> = { t: number; s: T; e?: T; h?: number; o?: { x: number; y: number }; i?: { x: number; y: number } };
type LottieValue<T> = { a: number; k: T | LottieKey<T>[] };
/** A layer opacity: static, or hold keys whose values lottie-web reads as one-element arrays. */
type LottieOpacity = LottieValue<number> | { a: 1; k: { t: number; s: number[]; h?: number }[] };
export type LottieContour = {
    ty: "sh";
    ks: { a: 0; k: LottiePath } | { a: 1; k: LottieKey<LottiePath[]>[] };
    nm: string;
    mn: string;
    hd: boolean;
};
export type LottieAnimatedTransform = {
    ty: "tr";
    p: { a: 1; k: LottieKey<number[]>[] };
    a: { a: 0; k: number[] };
    s: { a: 1; k: LottieKey<number[]>[] };
    r: { a: 1; k: LottieKey<number[]>[] };
    o: { a: 0; k: number };
    sk: { a: 0; k: number };
    sa: { a: 0; k: number };
    nm: string;
};
export type LottieStaticTransform = {
    ty: "tr";
    p: { a: 0; k: number[] };
    a: { a: 0; k: number[] };
    s: { a: 0; k: number[] };
    r: { a: 0; k: number };
    o: LottieOpacity;
    sk: { a: 0; k: number };
    sa: { a: 0; k: number };
    nm: string;
};
export type LottieTransform = LottieAnimatedTransform | LottieStaticTransform;
export type LottiePaint =
    | {
          ty: "fl";
          c: { a: 0; k: number[] } | { a: 1; k: LottieKey<number[]>[] };
          o: { a: 0; k: number } | { a: 1; k: LottieKey<number[]>[] };
          r: number;
          nm: string;
          mn: string;
          hd: boolean;
      }
    | {
          ty: "st";
          c: { a: 0; k: number[] } | { a: 1; k: LottieKey<number[]>[] };
          o: { a: 0; k: number } | { a: 1; k: LottieKey<number[]>[] };
          w: { a: 0; k: number } | { a: 1; k: LottieKey<number[]>[] };
          lc: number;
          lj: number;
          ml: number;
          nm: string;
          mn: string;
          hd: boolean;
      };
export type LottieGroup = {
    ty: "gr";
    it: LottieItem[];
    nm: string;
    np: number;
    cix: number;
    bm: number;
    ix: number;
    mn: string;
    hd: boolean;
};
export type LottieItem = LottieContour | LottiePaint | LottieTransform | LottieGroup;
/** A scalar time-remap property that plays a precomp in the parent comp's time. */
type LottieTimeRemap =
    | { a: 0; k: number }
    | { a: 1; k: { t: number; s: number[]; o?: { x: number; y: number }; i?: { x: number; y: number } }[] };
type LottieLayer = {
    ddd: number;
    ind: number;
    ty: number;
    nm: string;
    sr: number;
    ks: {
        o: LottieOpacity;
        r: LottieValue<number> | { a: 0; k: number } | { a: 1; k: LottieKey<number[]>[] };
        p: LottieValue<number[]>;
        a: LottieValue<number[]>;
        s: LottieValue<number[]>;
    };
    ao: number;
    shapes?: LottieItem[];
    /** Precomp layers reference one shared symbol asset instead of carrying shapes. */
    refId?: string;
    w?: number;
    h?: number;
    tm?: LottieTimeRemap;
    ip: number;
    op: number;
    st: number;
    bm: number;
};

/**
 * Checks that exported vertices and tangents follow the same curve without a style or topology change.
 * @param frames Shapes in the candidate slot for the whole export.
 * @param span Candidate easing span.
 * @returns True when the per-frame output can be represented by the endpoints.
 */
function fitsEase(frames: readonly (ExportShape | undefined)[], span: EaseSpan) {
    const { start, end, ease } = span;
    const first = frames[start];
    const last = frames[end];
    if (!first || !last) {
        return false;
    }
    for (let frame = start; frame <= end; frame++) {
        const shape = frames[frame];
        if (
            !shape ||
            shape.layer !== first.layer ||
            shape.closed !== first.closed ||
            shape.stroke ||
            shape.alpha !== first.alpha ||
            String(shape.color) !== String(first.color)
        ) {
            return false;
        }
        const t = (frame - start) / (end - start);
        const p = t + (ease / 100) * t * (1 - t);
        for (const field of ["vertices", "inTangents", "outTangents"] as const) {
            const from = first[field],
                to = last[field];
            // Ticket tolerance: position 0.5 px, scale 1 %.
            if (
                shape[field].length !== from.length ||
                to.length !== from.length ||
                shape[field].some(
                    ([x, y], n) =>
                        Math.hypot(
                            x - (from[n][0] + p * (to[n][0] - from[n][0])),
                            y - (from[n][1] + p * (to[n][1] - from[n][1])),
                        ) > TWEEN_POSITION_TOLERANCE,
                )
            ) {
                return false;
            }
        }
    }
    return true;
}

/**
 * Returns the outgoing Bézier control point for a numeric Classic ease.
 * @param ease Numeric ease from -100 to 100.
 * @returns Lottie outgoing control point.
 */
const easeOut = (ease: number) => ({ x: 1 / 3, y: (1 + ease / 100) / 3 });

/**
 * Returns the incoming Bézier control point for a numeric Classic ease.
 * @param ease Numeric ease from -100 to 100.
 * @returns Lottie incoming control point.
 */
const easeIn = (ease: number) => ({ x: 2 / 3, y: (2 + ease / 100) / 3 });

/**
 * Builds held keyframes plus the terminal key at the exclusive end frame.
 * @param frames Frame values.
 * @param pick Serialized value for one frame.
 * @param fallback Terminal value when the final frame is absent.
 * @returns Hold keyframes.
 */
function holdKeys<T>(
    frames: readonly (T | undefined)[],
    pick: (frame: T | undefined, index: number) => number[],
    fallback: number[],
): { t: number; s: number[]; h?: number }[] {
    const keys: { t: number; s: number[]; h?: number }[] = frames.map((frame, index) => ({
        t: index,
        s: pick(frame, index),
        h: 1,
    }));
    const lastFrame = frames.at(-1);
    keys.push({ t: frames.length, s: lastFrame === undefined ? fallback : pick(lastFrame, frames.length - 1) });
    return keys;
}

/**
 * Pads a path to a consistent vertex count without changing its rendered contour.
 * @param frame Extracted shape for one keyframe.
 * @param vertexCount Required path vertex count.
 * @returns Lottie shape path with padded vertices and tangents.
 */
function pathShape(frame: ExportShape, vertexCount: number) {
    const vertices = frame.vertices.map((vertex) => [...vertex] as [number, number]);
    const inTangents = frame.inTangents.map((tangent) => [...tangent] as [number, number]);
    const outTangents = frame.outTangents.map((tangent) => [...tangent] as [number, number]);
    const lastVertex = vertices.at(-1);
    const lastOutTangent = outTangents.at(-1);
    if (!lastVertex || !lastOutTangent) {
        throw new Error("Cannot pad an empty Lottie path.");
    }
    while (vertices.length < vertexCount) {
        outTangents[outTangents.length - 1] = [0, 0];
        vertices.push([...lastVertex]);
        inTangents.push([0, 0]);
        outTangents.push(vertices.length === vertexCount ? [...lastOutTangent] : [0, 0]);
    }
    return { c: frame.closed, v: vertices, i: inTangents, o: outTangents };
}

/**
 * Builds one layer's opacity property from its flattened alpha rows and Motion alpha curves.
 * An `O` row exists only while the layer's alpha is below 100, so a frame that has a shape row
 * (`S`) but no `O` row is fully opaque; frames without a shape row (inside a compact ease or a
 * group span) keep the previous value. A curve replaces the hold keys inside its span and leaves
 * the sparse values outside it alone.
 * @param rows Alpha rows of the whole scope.
 * @param curves Motion alpha curves of the whole scope.
 * @param slot Sibling slot the layer occupies.
 * @param frames Scope frames, used to tell shape frames from compact/group span frames.
 * @param frameCount Scope frame count.
 * @returns Static opacity, hold keys, or curve keys.
 */
function opacityProperty(
    rows: LayerOpacity[],
    curves: LayerOpacityCurve[],
    slot: number,
    frames: ExportFrame[],
    frameCount: number,
): LottieOpacity {
    const byFrame = new Map(rows.filter((row) => row.slot === slot).map((row) => [row.frame, row.alpha]));
    const slotCurves = curves.filter((entry) => entry.slot === slot).sort((a, b) => a.start - b.start);
    const keys: OpacityKey[] = [];
    let terminal = 100;
    let frame = 0;
    let curveIndex = 0;
    while (frame < frameCount) {
        const curve = slotCurves[curveIndex];
        if (curve && frame === curve.start) {
            appendCurveKeys(keys, curve);
            terminal = curve.keys[curve.keys.length - 1].value;
            frame = curve.end + 1;
            curveIndex++;
            continue;
        }
        const row = byFrame.get(frame);
        const hasShape = Object.keys(frames[frame] ?? {}).some((key) => key.startsWith(`${slot}:`));
        let value = terminal;
        if (row !== undefined) {
            value = row;
        } else if (hasShape) {
            value = 100;
        }
        if (frame === 0 || value !== terminal) {
            if (keys.length > 0) {
                keys[keys.length - 1].h = 1;
            }
            keys.push({ t: frame, s: [value], h: 1 });
        }
        terminal = value;
        frame++;
    }
    if (slotCurves.length === 0 && keys.length === 1) {
        return { a: 0, k: keys[0].s[0] };
    }
    return { a: 1, k: keys };
}

/** One animated layer-opacity key. */
type OpacityKey = {
    t: number;
    s: number[];
    e?: number[];
    h?: number;
    o?: { x: number; y: number };
    i?: { x: number; y: number };
};

/**
 * Appends one Motion alpha curve's keys, holding from the previous key into the span start.
 * @param keys Key list being built, in frame order.
 * @param curve Motion alpha curve of the slot.
 */
function appendCurveKeys(keys: OpacityKey[], curve: LayerOpacityCurve): void {
    if (keys.length > 0) {
        keys[keys.length - 1].h = 1;
    }
    for (const [index, key] of curve.keys.entries()) {
        const next = curve.keys[index + 1];
        if (!next) {
            keys.push({ t: key.frame, s: [key.value] });
            break;
        }
        const delta = next.value - key.value;
        if (Math.abs(delta) < 1e-9) {
            keys.push({ t: key.frame, s: [key.value], h: 1 });
            continue;
        }
        const duration = next.frame - key.frame;
        keys.push({
            t: key.frame,
            s: [key.value],
            e: [next.value],
            o: { x: key.nextDelta / duration, y: (key.nextValue - key.value) / delta },
            i: { x: 1 + next.previousDelta / duration, y: (next.previousValue - key.value) / delta },
        });
    }
}

/**
 * Decomposes an instance matrix into Lottie layer transform properties, refusing shear.
 * @param matrix Animate element matrix (a, b, c, d, tx, ty).
 * @param offsetX Symbol viewport offset that the referenced asset applies to its content.
 * @param offsetY Symbol viewport offset that the referenced asset applies to its content.
 * @param alpha Instance layer opacity (0-100).
 * @returns Static layer transform properties.
 */
function instanceTransform(matrix: InstanceMatrix, offsetX: number, offsetY: number, alpha: number) {
    const scaleX = Math.hypot(matrix.a, matrix.b);
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    if (!(scaleX > 0) || !Number.isFinite(determinant)) {
        throw new Error("Animate returned a degenerate Lottie symbol matrix.");
    }
    // A layer transform has no shear channel; the JSFL only references similarity matrices.
    const scaleY = determinant / scaleX;
    const radians = Math.atan2(matrix.b, matrix.a);
    // The shear measure is the correlation of the two axis vectors, relative to their lengths;
    // 1e-4 matches the JSFL's groupTransform bound. Animate's ~4-decimal matrix rounding gives
    // ~4e-5 for a rotated scale-1.3 instance, while a real 1-degree shear is ~0.017.
    if (Math.abs(matrix.a * matrix.c + matrix.b * matrix.d) > 1e-4 * scaleX * Math.abs(scaleY)) {
        throw new Error("Animate returned a sheared Lottie symbol matrix.");
    }
    return {
        o: { a: 0 as const, k: alpha },
        r: { a: 0 as const, k: (radians * 180) / Math.PI },
        p: { a: 0 as const, k: [matrix.tx, matrix.ty, 0] },
        // The asset content is shifted by its viewport offset, so the anchor takes the same shift.
        a: { a: 0 as const, k: [offsetX, offsetY, 0] },
        s: { a: 0 as const, k: [scaleX * 100, scaleY * 100, 100] },
    };
}

/**
 * Resolves the Graphic playhead at one parent frame.
 * @param playback Graphic playback token from the instance row.
 * @param firstFrame Graphic first frame.
 * @param length Symbol timeline length.
 * @param elapsed Parent frames since the instance's visible range began.
 * @returns Symbol-local frame.
 */
function playbackFrame(playback: ExportInstance["playback"], firstFrame: number, length: number, elapsed: number) {
    const first = Math.min(firstFrame, length - 1);
    if (playback === "single") {
        return first;
    }
    if (playback === "once") {
        return Math.min(first + elapsed, length - 1);
    }
    return (first + elapsed) % length;
}

/**
 * Resolves the symbol playhead at one frame after an instance's visible start.
 * @param instance Instance node from the wire.
 * @param length Symbol timeline length.
 * @param elapsed Parent frames since the instance's visible range began.
 * @returns Symbol-local frame.
 */
function playheadFrame(instance: ExportInstance, length: number, elapsed: number) {
    if (instance.playback === "movieclip") {
        // The JSFL simulated the runtime playhead (loop, stop hold and supported jumps) per row.
        // parseInstanceRow guarantees one playhead per visible frame, so the guards only narrow the type.
        const playheads = instance.playheads ?? [];
        return playheads[Math.min(elapsed, playheads.length - 1)] ?? 0;
    }
    return playbackFrame(instance.playback, instance.firstFrame, length, elapsed);
}

/**
 * Builds the time-remap property that plays a Graphic's timeline in the parent comp.
 * @param instance Instance node from the wire.
 * @param length Symbol timeline length.
 * @param parentFrameCount Parent comp length.
 * @param frameRate Parent comp frame rate.
 * @returns Time-remap property, or undefined when the playhead already matches parent time.
 */
function playbackRemap(
    instance: ExportInstance,
    length: number,
    parentFrameCount: number,
    frameRate: number,
): LottieTimeRemap | undefined {
    // A partially exposed instance starts its playhead at the visible range, so parent frames
    // before it reuse the first visible value (they are clipped by the layer's ip/op anyway).
    const start = instance.visibleStart;
    const frames = Array.from({ length: parentFrameCount }, (_, parent) =>
        playheadFrame(instance, length, Math.max(0, parent - start)),
    );
    if (frames.every((value, index) => value === index)) {
        return undefined;
    }
    // lottie-web's time remap is a time value: it multiplies the stored number by the frame
    // rate, so the wire's symbol frames must be written in seconds. A small bias keeps the
    // seconds round-trip inside the frame: 7 / 24 * 24 can land on 6.999999999999999, which
    // lottie-web then samples as the previous frame.
    const frameBias = 0.001;
    if (frames.every((value) => value === frames[0])) {
        return { a: 0, k: (frames[0] + frameBias) / frameRate };
    }
    // One key per slope change keeps a 1:1 playhead in one segment; a loop wrap stays a one-frame
    // step between consecutive keys, so integer parent frames sample the exact Animate frame.
    // Slope changes are detected on integer frames so a seconds division cannot split equal steps.
    const keyTimes = [0];
    for (let t = 1; t < frames.length; t++) {
        const delta = frames[t] - frames[t - 1];
        const next = t + 1 < frames.length ? frames[t + 1] - frames[t] : undefined;
        if (next !== delta) {
            keyTimes.push(t);
        }
    }
    const keys: { t: number; s: number[]; o?: { x: number; y: number }; i?: { x: number; y: number } }[] = keyTimes.map(
        (t) => ({ t, s: [(frames[t] + frameBias) / frameRate] }),
    );
    for (const key of keys.slice(0, -1)) {
        key.o = easeOut(0);
        key.i = easeIn(0);
    }
    return { a: 1, k: keys };
}

/** One wire scope: the stage or one symbol timeline in local frames. */
type ScopeInput = {
    frames: ExportFrame[];
    easeSpans: EaseSpan[];
    groupSpans: GroupSpan[];
    instances: ExportInstance[];
    opacities: LayerOpacity[];
    opacityCurves: LayerOpacityCurve[];
    transformCurves: MotionTransformCurve[];
    transformAnchors: { start: number; slot: number; x: number; y: number }[];
    diagnostics: LottieDiagnostic[];
    /** Offset from a local frame to the 1-based frame number used in diagnostics. */
    frameBase: number;
};

/** Document metadata and symbol definitions shared by every scope. */
type LottieDocument = { frameRate: number; width: number; height: number; symbols: Map<string, ExportSymbol> };

/**
 * Builds the animated group transform shared by aligned G spans of one slot.
 * @param groupSpans Group spans of one slot, in frame order.
 * @param label Slot description used in errors.
 * @returns Animated Lottie transform for the slot.
 */
function groupedTransform(groupSpans: GroupSpan[], label: string): LottieAnimatedTransform {
    // One group carries one pivot; the JSFL writes the same layer-wide fit to every span.
    const anchor = groupSpans[0].anchor;
    for (const span of groupSpans) {
        // shortcut: pivot equality within 1e-6 px covers the G row's decimal round-trip;
        // upgrade if the protocol ever rounds these numbers further.
        if (Math.abs(span.anchor.x - anchor.x) > 1e-6 || Math.abs(span.anchor.y - anchor.y) > 1e-6) {
            throw new Error(`Animate returned group spans with different pivots for Lottie slot ${label}.`);
        }
    }
    /**
     * Returns the allowed scale difference for one endpoint scale.
     * @param value Scale ratio at the shared frame.
     * @returns Absolute tolerance, matching the JSFL's 1% of at least 1.
     */
    const scaleTolerance = (value: number) => TWEEN_SCALE_TOLERANCE * Math.max(1, Math.abs(value));
    // A degenerate G row (start === end) is an explicit hold key: it carries one pose and no
    // segment. It must not sit inside another span or duplicate another hold.
    const holds = groupSpans.filter((span) => span.start === span.end);
    for (const hold of holds) {
        const { startTransform: start, endTransform: end } = hold;
        // The JSFL writes one pose into both endpoint fields, so a valid row is exactly equal; a
        // tolerance would let a malformed row pick one of two different poses silently.
        const samePose =
            start.x === end.x &&
            start.y === end.y &&
            start.scaleX === end.scaleX &&
            start.scaleY === end.scaleY &&
            start.rotation === end.rotation;
        if (!samePose) {
            throw new Error(`Animate returned a hold span with different endpoint poses for Lottie slot ${label}.`);
        }
        if (
            groupSpans.some(
                (span) =>
                    span !== hold && span.start !== span.end && span.start <= hold.start && hold.start <= span.end,
            )
        ) {
            throw new Error(`Animate returned a hold span inside a tween span for Lottie slot ${label}.`);
        }
        if (holds.filter((other) => other.start === hold.start).length > 1) {
            throw new Error(`Animate returned duplicate hold spans for Lottie slot ${label}.`);
        }
    }
    // Unwrap once per span in frame order: each span continues the previous span's rotation
    // rather than jumping to the same pose 360 degrees away. An exact half-turn join has two
    // equally short representatives; both map to the same value here, and a whole turn shift
    // renders the same angles, so the choice cannot add a turn.
    const rotationBounds: { from: number[]; to: number[] }[] = [];
    let previousRotation: number | undefined;
    for (const span of groupSpans) {
        const total = span.endTransform.rotation - span.startTransform.rotation;
        const start =
            previousRotation === undefined
                ? span.startTransform.rotation
                : span.startTransform.rotation +
                  360 * Math.round((previousRotation - span.startTransform.rotation) / 360);
        previousRotation = start + total;
        rotationBounds.push({ from: [start], to: [start + total] });
    }
    for (let index = 1; index < groupSpans.length; index++) {
        const previous = groupSpans[index - 1];
        const next = groupSpans[index];
        // A hold cannot share a span endpoint or another hold's frame (validated above), so only
        // two real spans can meet at a shared key here.
        if (previous.end !== next.start) {
            continue;
        }
        // Adjacent spans share one keyframe, so the layer has exactly one pose there. Collapse
        // the endpoint key only when both source poses agree within the group tolerances;
        // otherwise one transform cannot represent both and the row set is inconsistent.
        // The JSFL normally rejects this with group=adjacent; this check guards malformed
        // or stale rows.
        const rotationEnd = rotationBounds[index - 1].to[0];
        const rotationStart = rotationBounds[index].from[0];
        const agrees =
            Math.abs(previous.endTransform.x - next.startTransform.x) <= TWEEN_POSITION_TOLERANCE &&
            Math.abs(previous.endTransform.y - next.startTransform.y) <= TWEEN_POSITION_TOLERANCE &&
            Math.abs(previous.endTransform.scaleX - next.startTransform.scaleX) <=
                scaleTolerance(next.startTransform.scaleX) &&
            Math.abs(previous.endTransform.scaleY - next.startTransform.scaleY) <=
                scaleTolerance(next.startTransform.scaleY) &&
            Math.abs(rotationEnd - rotationStart) <= TWEEN_ROTATION_TOLERANCE;
        if (!agrees) {
            throw new Error(
                `Animate returned group spans that disagree at shared frame ${next.start} of Lottie slot ${label}.`,
            );
        }
    }
    /**
     * Builds one transform property's keys across every G span of the slot.
     * Adjacent spans share their endpoint key; a gap holds the previous pose until the next
     * span's key, and an explicit hold key replaces that default where the hold run's pose differs.
     * @param channel Endpoint values of one transform channel, by span and span index.
     * @returns Lottie keyframes.
     */
    const transformKeys = (channel: (span: GroupSpan, index: number) => { from: number[]; to: number[] }) => {
        const keys: LottieKey<number[]>[] = [];
        for (const [index, span] of groupSpans.entries()) {
            const { from, to } = channel(span, index);
            const previous = keys.at(-1);
            if (span.start === span.end) {
                // The hold key carries only a value; the segment before it holds until this frame.
                // Holds cannot duplicate a frame (validated above), so a previous key at the same
                // time would already have been rejected.
                if (previous) {
                    previous.h = 1;
                }
                keys.push({ t: span.start, s: from });
                continue;
            }
            if (previous && previous.e === undefined) {
                if (previous.t === span.start) {
                    // Both spans key the same frame, so the layer has one pose there. The
                    // adjacency check accepted this span's start pose as its value.
                    previous.s = from;
                    previous.e = to;
                    previous.o = easeOut(span.ease);
                    previous.i = easeIn(span.ease);
                    keys.push({ t: span.end, s: to });
                    continue;
                }
                // A held gap needs an explicit hold key: lottie-web takes a segment's end value
                // from the next keyframe's `s` (its `e` is only a fallback), so only `h` holds.
                previous.h = 1;
            }
            keys.push({ t: span.start, s: from, e: to, o: easeOut(span.ease), i: easeIn(span.ease) });
            keys.push({ t: span.end, s: to });
        }
        const first = keys[0];
        if (first && first.t > 0) {
            // The JSFL verified the lead hold; an explicit key avoids relying on pre-first-key hold.
            keys.unshift({ t: 0, s: first.s, e: first.s, o: easeOut(0), i: easeIn(0) });
        }
        return keys;
    };
    return {
        ty: "tr" as const,
        p: {
            a: 1,
            k: transformKeys((span) => ({
                from: [span.startTransform.x, span.startTransform.y],
                to: [span.endTransform.x, span.endTransform.y],
            })),
        },
        a: { a: 0, k: [anchor.x, anchor.y] },
        s: {
            a: 1,
            k: transformKeys((span) => ({
                from: [span.startTransform.scaleX * 100, span.startTransform.scaleY * 100],
                to: [span.endTransform.scaleX * 100, span.endTransform.scaleY * 100],
            })),
        },
        r: { a: 1, k: transformKeys((_span, index) => rotationBounds[index]) },
        o: { a: 0, k: 100 },
        sk: { a: 0, k: 0 },
        sa: { a: 0, k: 0 },
        nm: "Transform",
    };
}

/**
 * Builds one Motion transform property's Lottie keys.
 * The JSFL writes either curve keys with handles or per-frame hold keys.
 * @param curve Position, rotation or scale curve.
 * @returns Lottie keyframes.
 */
function motionTransformProperty(curve: MotionTransformCurve): LottieKey<number[]>[] {
    /**
     * Shapes one key's value array for its property.
     * @param x X ordinate (the only ordinate for rotation).
     * @param y Y ordinate.
     * @returns Lottie value array.
     */
    const values = (x: number, y: number) => {
        if (curve.property === "r") {
            return [x];
        }
        return curve.property === "p" ? [x, y, 0] : [x, y, 100];
    };
    return curve.keys.map((key, index) => {
        if (key.hold) {
            return { t: key.frame, s: values(key.x, key.y), h: 1 };
        }
        const next = curve.keys[index + 1];
        if (!next) {
            return { t: key.frame, s: values(key.x, key.y) };
        }
        const duration = next.frame - key.frame;
        const deltaX = next.x - key.x;
        const deltaY = curve.property === "r" ? 0 : next.y - key.y;
        const flatX = Math.abs(deltaX) < 1e-9;
        const flatY = Math.abs(deltaY) < 1e-9;
        // A zero-delta segment holds; a flat dimension borrows the moving one's easing.
        if (curve.property === "r" ? flatX : flatX && flatY) {
            return { t: key.frame, s: values(key.x, key.y), h: 1 };
        }
        const delta = flatX ? deltaY : deltaX;
        const nextHandle = flatX ? key.nextY : key.nextX;
        const previousHandle = flatX ? next.previousY : next.previousX;
        const value = flatX ? key.y : key.x;
        return {
            t: key.frame,
            s: values(key.x, key.y),
            e: values(next.x, next.y),
            o: { x: key.nextDelta / duration, y: (nextHandle - value) / delta },
            i: { x: 1 + next.previousDelta / duration, y: (previousHandle - value) / delta },
        };
    });
}

/**
 * Converts one wire scope into sibling-ordered Lottie layers.
 * @param scope Wire rows of the scope.
 * @param document Document metadata and symbol definitions.
 * @returns Layers in sibling order.
 */
function buildScopeLayers(scope: ScopeInput, document: LottieDocument): LottieLayer[] {
    const frameCount = scope.frames.length;
    const shapeSlots = [...new Set(scope.frames.flatMap((frame) => Object.keys(frame)))]
        .map((key) => {
            const [shapeIndex, pathIndex] = key.split(":").map(Number);
            return { key, shapeIndex, pathIndex };
        })
        .sort((a, b) => a.shapeIndex - b.shapeIndex || a.pathIndex - b.pathIndex);
    const maxShapeIndex = Math.max(-1, ...shapeSlots.map(({ shapeIndex }) => shapeIndex));
    let nextExtraLayerIndex = maxShapeIndex + 2;
    const emitted: { index: number; pathIndex: number; layer: LottieLayer }[] = [];
    for (const { key: slot, shapeIndex, pathIndex } of shapeSlots) {
        const sourceFrames: (ExportShape | undefined)[] = scope.frames.map((frame) => frame[slot]);
        const groupSpans = scope.groupSpans.filter((span) => span.slot === slot).sort((a, b) => a.start - b.start);
        const easeSpans = scope.easeSpans.filter((span) => span.slot === slot).sort((a, b) => a.start - b.start);
        // One slot is one Lottie layer: either every G span merges into one transform or none does.
        const grouped = groupSpans.length > 0;
        // The JSFL writes E only for compacted spans and G only for group-eligible spans of one layer,
        // so a slot carries one kind. Refuse a mixed row instead of silently dropping the ease.
        if (grouped && easeSpans.length > 0) {
            throw new Error(`Animate returned both ease and group spans for Lottie slot ${slot}.`);
        }
        const shapeFrames = [...sourceFrames];
        const firstSupported = shapeFrames.find((frame): frame is ExportShape => frame !== undefined);
        if (firstSupported) {
            let strokeStyle: string | undefined;
            for (let index = 0; index < shapeFrames.length; index++) {
                const frame = shapeFrames[index];
                if (!frame?.stroke) {
                    continue;
                }
                const style = JSON.stringify([frame.stroke.cap, frame.stroke.join, frame.stroke.miterLimit]);
                if (strokeStyle === undefined) {
                    strokeStyle = style;
                } else if (style !== strokeStyle) {
                    shapeFrames[index] = undefined;
                    scope.diagnostics.push({
                        frame: scope.frameBase + index + 1,
                        layer: frame.layer,
                        kind: "mixed-stroke",
                    });
                }
            }
            const topology = firstSupported.closed;
            for (let index = 0; index < shapeFrames.length; index++) {
                const frame = shapeFrames[index];
                if (frame && frame.closed !== topology) {
                    shapeFrames[index] = undefined;
                    scope.diagnostics.push({
                        frame: scope.frameBase + index + 1,
                        layer: frame.layer,
                        kind: "open-contour",
                    });
                }
            }
            const vertexCount = Math.max(...shapeFrames.map((frame) => frame?.vertices.length ?? 0));
            let lastFrame = firstSupported;
            const pathKeys: {
                t: number;
                s: { c: boolean; v: [number, number][]; i: number[][]; o: number[][] }[];
                h?: number;
                o?: { x: number; y: number };
                i?: { x: number; y: number };
            }[] = shapeFrames.map((frame, index) => {
                lastFrame = frame ?? lastFrame;
                return {
                    t: index,
                    s: [pathShape(lastFrame, vertexCount)],
                    h: 1,
                };
            });
            pathKeys.push({
                t: frameCount,
                s: [pathShape(lastFrame, vertexCount)],
            });
            if (grouped) {
                pathKeys.splice(0, pathKeys.length, {
                    t: 0,
                    s: [pathShape(firstSupported, firstSupported.vertices.length)],
                });
            }
            const groupShapeIndex = shapeFrames.indexOf(firstSupported);
            const removeKeys = new Set<number>();
            let priorEnd = -1;
            for (const span of easeSpans) {
                if (span.start < priorEnd || !fitsEase(shapeFrames, span)) {
                    continue;
                }
                priorEnd = span.end;
                const key = pathKeys[span.start];
                delete key.h;
                // With x=t, the control ordinates are the degree elevation of t + e*t*(1-t).
                key.o = easeOut(span.ease);
                key.i = easeIn(span.ease);
                for (let frame = span.start + 1; frame < span.end; frame++) {
                    removeKeys.add(frame);
                }
                if (span.end === frameCount - 1) {
                    removeKeys.add(frameCount);
                }
                // shortcut: matched by layer name + frame range, so a same-named layer's baked notice may be dropped; key by layer index if names collide.
                const remaining = scope.diagnostics.filter(
                    ({ frame, layer, kind, reason }) =>
                        !(
                            kind === "tween-baked" &&
                            reason === "classic" &&
                            layer === shapeFrames[span.start]?.layer &&
                            frame > scope.frameBase + span.start &&
                            frame <= scope.frameBase + span.end
                        ),
                );
                scope.diagnostics.splice(0, scope.diagnostics.length, ...remaining);
            }
            const firstFill = shapeFrames.find((frame) => frame?.color !== undefined);
            const lastFill = [...shapeFrames].reverse().find((frame) => frame?.color !== undefined);
            let fillColor = [...(lastFill?.color ?? [0, 0, 0]).map((value) => value / 255), 1];
            const colorKeys = holdKeys(
                shapeFrames,
                (frame) => {
                    if (frame?.color) {
                        fillColor = [...frame.color.map((value) => value / 255), 1];
                    }
                    return fillColor;
                },
                fillColor,
            );
            const strokeFrames = shapeFrames.map((frame) => frame?.stroke);
            const firstStroke = strokeFrames.find((stroke) => stroke !== undefined);
            const strokeColors: { t: number; s: number[]; h?: number }[] = firstStroke
                ? holdKeys(
                      strokeFrames,
                      (stroke) => [...(stroke ?? firstStroke).color.map((value) => value / 255), 1],
                      [...firstStroke.color.map((value) => value / 255), 1],
                  )
                : [];
            const strokeWidths: { t: number; s: number[]; h?: number }[] = firstStroke
                ? holdKeys(strokeFrames, (stroke) => [stroke?.width ?? 0], [0])
                : [];
            const strokeOpacities: { t: number; s: number[]; h?: number }[] = firstStroke
                ? holdKeys(strokeFrames, (stroke) => [stroke ? Math.round((stroke.alpha / 255) * 100) : 0], [
                      Math.round((firstStroke.alpha / 255) * 100),
                  ])
                : [];
            const opacityKeys = holdKeys(
                shapeFrames,
                (frame) => [frame?.color ? Math.round(((frame.alpha ?? 255) / 255) * 100) : 0],
                [0],
            );
            const shapeItems: LottieItem[] = [
                {
                    ty: "sh" as const,
                    ks: grouped
                        ? { a: 0, k: pathKeys[0].s[0] }
                        : { a: 1, k: pathKeys.filter(({ t }) => !removeKeys.has(t)) },
                    nm: "Contour",
                    mn: "ADBE Vector Shape - Group",
                    hd: false,
                },
                // Lottie draws earlier items on top, so the stroke precedes the fill to match Animate's stacking.
                ...(firstStroke
                    ? [
                          {
                              ty: "st" as const,
                              c: grouped
                                  ? { a: 0 as const, k: strokeColors[groupShapeIndex].s }
                                  : { a: 1 as const, k: strokeColors },
                              o: grouped
                                  ? { a: 0 as const, k: strokeOpacities[groupShapeIndex].s[0] }
                                  : { a: 1 as const, k: strokeOpacities },
                              w: grouped
                                  ? { a: 0 as const, k: strokeWidths[groupShapeIndex].s[0] }
                                  : { a: 1 as const, k: strokeWidths },
                              lc: firstStroke.cap,
                              lj: firstStroke.join,
                              ml: firstStroke.miterLimit,
                              nm: "Stroke",
                              mn: "ADBE Vector Graphic - Stroke",
                              hd: false,
                          },
                      ]
                    : []),
                ...(firstFill
                    ? [
                          {
                              ty: "fl" as const,
                              c: grouped
                                  ? { a: 0 as const, k: colorKeys[groupShapeIndex].s }
                                  : { a: 1 as const, k: colorKeys.filter(({ t }) => !removeKeys.has(t)) },
                              o: grouped
                                  ? { a: 0 as const, k: opacityKeys[groupShapeIndex].s[0] }
                                  : { a: 1 as const, k: opacityKeys.filter(({ t }) => !removeKeys.has(t)) },
                              r: 1,
                              nm: "Fill",
                              mn: "ADBE Vector Graphic - Fill",
                              hd: false,
                          },
                      ]
                    : []),
            ];
            if (grouped) {
                shapeItems.push(groupedTransform(groupSpans, slot));
            }
            emitted.push({
                index: shapeIndex,
                pathIndex,
                layer: {
                    ddd: 0,
                    ind: pathIndex === 0 ? shapeIndex + 1 : nextExtraLayerIndex++,
                    ty: 4,
                    nm: "Rectangle",
                    sr: 1,
                    ks: {
                        o: opacityProperty(scope.opacities, scope.opacityCurves, shapeIndex, scope.frames, frameCount),
                        r: { a: 0, k: 0 },
                        p: { a: 0, k: [0, 0, 0] },
                        a: { a: 0, k: [0, 0, 0] },
                        s: { a: 0, k: [100, 100, 100] },
                    },
                    ao: 0,
                    shapes: grouped
                        ? [
                              {
                                  ty: "gr",
                                  it: shapeItems,
                                  nm: "Group",
                                  np: shapeItems.length,
                                  cix: 2,
                                  bm: 0,
                                  ix: 1,
                                  mn: "ADBE Vector Group",
                                  hd: false,
                              },
                          ]
                        : [
                              ...shapeItems,
                              {
                                  ty: "tr",
                                  p: { a: 0, k: [0, 0] },
                                  a: { a: 0, k: [0, 0] },
                                  s: { a: 0, k: [100, 100] },
                                  r: { a: 0, k: 0 },
                                  o: { a: 0, k: 100 },
                                  sk: { a: 0, k: 0 },
                                  sa: { a: 0, k: 0 },
                                  nm: "Transform",
                              },
                          ],
                    ip: 0,
                    op: frameCount,
                    st: 0,
                    bm: 0,
                },
            });
        }
    }
    for (const instance of scope.instances) {
        const symbol = document.symbols.get(instance.symbol);
        if (!symbol) {
            throw new Error(`Animate returned an instance of undefined Lottie symbol ${instance.symbol}.`);
        }
        // A rotating tween on an instance layer keeps the group transform channels, but they drive
        // the precomp layer instead of a vector group, so the symbol stays a shared asset.
        const instanceSlot = `${instance.index}:0`;
        if (shapeSlots.some(({ key }) => key === instanceSlot)) {
            throw new Error(`Animate returned both a contour and a symbol instance in Lottie slot ${instanceSlot}.`);
        }
        const span = scope.groupSpans.find((candidate) => candidate.slot === instanceSlot);
        let layerTransform: LottieLayer["ks"] = instanceTransform(
            instance.matrix,
            symbol.offsetX,
            symbol.offsetY,
            instance.alpha,
        );
        // A Motion transform run carries its own p/r/s curves and pivot; a Classic group span on the
        // same slot belongs to another run, so the Motion rows take precedence.
        const motionCurves = scope.transformCurves.filter(
            (curve) => curve.slot === instance.index && curve.start === instance.visibleStart,
        );
        const motionAnchor = scope.transformAnchors.find(
            (anchor) => anchor.slot === instance.index && anchor.start === instance.visibleStart,
        );
        if (motionCurves.length > 0) {
            const byProperty = new Map(motionCurves.map((curve) => [curve.property, curve]));
            for (const property of ["p", "r", "s"] as const) {
                const curve = byProperty.get(property);
                // The filter already pinned the start; the end must still cover the instance row.
                if (!curve || curve.end !== instance.visibleEnd - 1) {
                    throw new Error(
                        `Animate returned incomplete Lottie Motion transform curves for slot ${instance.index}.`,
                    );
                }
            }
            if (!motionAnchor) {
                throw new Error(`Animate returned a Lottie Motion transform curve without its pivot.`);
            }
            layerTransform = {
                o: { a: 0, k: instance.alpha },
                a: { a: 0, k: [motionAnchor.x, motionAnchor.y, 0] },
                p: { a: 1, k: motionTransformProperty(byProperty.get("p")!) },
                r: { a: 1, k: motionTransformProperty(byProperty.get("r")!) },
                s: { a: 1, k: motionTransformProperty(byProperty.get("s")!) },
            };
        } else if (span) {
            const spans = scope.groupSpans
                .filter((candidate) => candidate.slot === instanceSlot)
                .sort((a, b) => a.start - b.start);
            const animated = groupedTransform(spans, instanceSlot);
            // The pivot and eased position keys of a G span are a layer transform; no extra mapping.
            // Rotation keys stay one-value arrays, the shape lottie-web reads for layer transforms.
            layerTransform = {
                o: { a: 0, k: instance.alpha },
                r: animated.r,
                p: animated.p,
                // The asset content is shifted by its offset, so the anchor takes the same shift.
                a: { a: 0, k: [animated.a.k[0] + symbol.offsetX, animated.a.k[1] + symbol.offsetY] },
                s: animated.s,
            };
        }
        const remap = playbackRemap(instance, symbol.frames.length, frameCount, document.frameRate);
        // The layer's `op` only clips parent-comp visibility, so keep it above every symbol frame
        // the remap can reach on a visible frame (in frames; the remap itself stores seconds).
        const remapMax = Math.max(
            -1,
            ...Array.from({ length: instance.visibleEnd - instance.visibleStart }, (_, offset) =>
                playheadFrame(instance, symbol.frames.length, offset),
            ),
        );
        const op = Math.max(instance.visibleEnd, remapMax + 1);
        if (op > instance.visibleEnd && instance.visibleEnd < frameCount) {
            // A raised op must not reveal the instance past its exposure; the parent comp does not
            // end there, so hold the instance alpha until the visible end and zero afterwards.
            layerTransform.o = {
                a: 1,
                k: [
                    { t: 0, s: [instance.alpha], h: 1 },
                    { t: instance.visibleEnd, s: [0] },
                ],
            };
        }
        emitted.push({
            index: instance.index,
            pathIndex: 0,
            layer: {
                ddd: 0,
                ind: nextExtraLayerIndex++,
                ty: 0,
                nm: instance.name,
                sr: 1,
                ks: layerTransform,
                ao: 0,
                refId: `comp_${instance.symbol}`,
                w: document.width + symbol.offsetX,
                h: document.height + symbol.offsetY,
                ...(remap ? { tm: remap } : {}),
                ip: instance.visibleStart,
                op,
                st: 0,
                bm: 0,
            },
        });
    }
    // Sibling index ascends like the wire's stacking order, so the first emitted layer stays on top.
    return emitted.sort((a, b) => a.index - b.index || a.pathIndex - b.pathIndex).map(({ layer }) => layer);
}

/**
 * Refuses a cyclic symbol definition before it becomes an infinite asset graph.
 * @param symbols Symbol definitions by id.
 */
function assertAcyclic(symbols: Map<string, ExportSymbol>): void {
    const visiting = new Set<string>();
    const visited = new Set<string>();
    /**
     * Visits one definition and its nested instances.
     * @param id Symbol id.
     */
    const visit = (id: string): void => {
        if (visited.has(id)) {
            return;
        }
        if (visiting.has(id)) {
            throw new Error(`Animate returned a cyclic Lottie symbol ${id}.`);
        }
        visiting.add(id);
        for (const instance of symbols.get(id)?.instances ?? []) {
            visit(instance.symbol);
        }
        visiting.delete(id);
        visited.add(id);
    };
    for (const id of symbols.keys()) {
        visit(id);
    }
}

/**
 * Shifts every top-level layer of one symbol asset into its non-negative precomp viewport.
 * @param layers Asset layers in sibling order.
 * @param offsetX Horizontal shift.
 * @param offsetY Vertical shift.
 */
function shiftScopeLayers(layers: LottieLayer[], offsetX: number, offsetY: number): void {
    if (offsetX === 0 && offsetY === 0) {
        return;
    }
    /**
     * Shifts a position value in place, including every animation key.
     * @param value Layer position property.
     */
    const shift = (value: LottieValue<number[]>) => {
        if (typeof value.k[0] === "number") {
            const point = value.k as number[];
            value.k = [point[0] + offsetX, point[1] + offsetY, point[2] ?? 0];
            return;
        }
        for (const key of value.k as LottieKey<number[]>[]) {
            key.s = [key.s[0] + offsetX, key.s[1] + offsetY, key.s[2] ?? 0];
            if (key.e) {
                key.e = [key.e[0] + offsetX, key.e[1] + offsetY, key.e[2] ?? 0];
            }
        }
    };
    for (const layer of layers) {
        if (layer.ty === 4) {
            const shapes = layer.shapes ?? [];
            // lottie-web ignores a layer position on a shape layer without a group, so an
            // ungrouped shape layer takes the shift on a wrapping group's transform instead.
            if (!(shapes.length === 1 && shapes[0].ty === "gr")) {
                const transform = shapes.find((item): item is LottieStaticTransform => item.ty === "tr");
                const group: LottieGroup = {
                    ty: "gr",
                    it: shapes,
                    nm: "Group",
                    np: shapes.length,
                    cix: 2,
                    bm: 0,
                    ix: 1,
                    mn: "ADBE Vector Group",
                    hd: false,
                };
                if (transform && transform.p.a === 0) {
                    transform.p.k = [offsetX, offsetY];
                }
                layer.shapes = [group];
                continue;
            }
        }
        shift(layer.ks.p);
    }
}

/**
 * Converts one extraction into a root comp plus one shared precomp asset per symbol.
 * @param input Parsed Animate extraction.
 * @returns Lottie animation data.
 */
function convertExtraction(input: ReturnType<typeof parseExtraction>) {
    const symbols = new Map(input.symbols.map((symbol) => [symbol.id, symbol]));
    const document: LottieDocument = {
        frameRate: input.frameRate,
        width: input.width,
        height: input.height,
        symbols,
    };
    assertAcyclic(symbols);
    // One asset per definition: every instance references the same comp, so a nested symbol's
    // timeline, playback and geometry are carried once.
    const assets = input.symbols.map((symbol) => {
        const layers = buildScopeLayers(
            {
                frames: symbol.frames,
                easeSpans: symbol.easeSpans,
                groupSpans: symbol.groupSpans,
                instances: symbol.instances,
                opacities: symbol.opacities,
                opacityCurves: symbol.opacityCurves,
                transformCurves: symbol.transformCurves,
                transformAnchors: symbol.transformAnchors,
                diagnostics: symbol.diagnostics,
                frameBase: 0,
            },
            document,
        );
        // A symbol whose content reaches negative local coordinates is shifted into its viewport;
        // instance anchors took the same shift, so the rendered output is unchanged.
        shiftScopeLayers(layers, symbol.offsetX, symbol.offsetY);
        return {
            id: `comp_${symbol.id}`,
            nm: symbol.name,
            fr: input.frameRate,
            w: Math.ceil(input.width + symbol.offsetX),
            h: Math.ceil(input.height + symbol.offsetY),
            layers,
        };
    });
    const layers = buildScopeLayers(
        {
            frames: input.frames,
            easeSpans: input.easeSpans,
            groupSpans: input.groupSpans,
            instances: input.instances,
            opacities: input.opacities,
            opacityCurves: input.opacityCurves,
            transformCurves: input.transformCurves,
            transformAnchors: input.transformAnchors,
            diagnostics: input.diagnostics,
            frameBase: input.startFrameIndex,
        },
        document,
    );
    return {
        v: "5.12.2",
        fr: input.frameRate,
        ip: 0,
        op: input.frames.length,
        w: input.width,
        h: input.height,
        nm: basename(input.path || input.name, extname(input.path || input.name)),
        ddd: 0,
        assets,
        layers,
    };
}

/**
 * Converts a JSFL extraction payload into Lottie animation data and diagnostics.
 * @param raw Delimited extraction string.
 * @param allowUnsaved Whether an unsaved document may be converted.
 * @returns Animation data and extraction metadata with diagnostics.
 */
export function convert(raw: string, allowUnsaved = false) {
    const extraction = parseExtraction(raw, allowUnsaved);
    const animation = convertExtraction(extraction);
    // Symbol diagnostics use their own timeline's 1-based frames and stay visible in the same list.
    const diagnostics = [
        ...new Map(
            [...extraction.diagnostics, ...extraction.symbols.flatMap((symbol) => symbol.diagnostics)].map((item) => [
                JSON.stringify(item),
                item,
            ]),
        ).values(),
    ];
    return {
        animation,
        path: extraction.path,
        name: extraction.name,
        frameCount: extraction.frames.length,
        width: extraction.width,
        height: extraction.height,
        frameRate: extraction.frameRate,
        diagnostics,
    };
}
