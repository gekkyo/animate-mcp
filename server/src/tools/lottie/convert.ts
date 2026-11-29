import { basename, extname } from "node:path";
import type {
    LottieItem,
    LottieKey,
    LottieLayer,
    LottieMask,
    LottiePath,
    LottieStaticTransform,
    LottieTimeRemap,
    LottieValue,
} from "./model.js";
import {
    easeIn,
    easeOut,
    expandedGradient,
    fitsEase,
    type GradientExtent,
    gradientLocalShape,
    gradientPaint,
    gradientSliceGroups,
    gradientTransform,
    groupedTransform,
    holdKeys,
    instanceTransform,
    motionTransformProperty,
    opacityProperty,
    pathShape,
} from "./properties.js";
import {
    type EaseSpan,
    type ExportFrame,
    type ExportInstance,
    type ExportMask,
    type ExportShape,
    type ExportSymbol,
    type GroupSpan,
    type LayerOpacity,
    type LayerOpacityCurve,
    type LottieDiagnostic,
    type MotionTransformCurve,
    parseExtraction,
} from "./protocol.js";

/**
 * Builds the identity group transform written when a shape slot has no gradient placement.
 * Returns a fresh object because `shiftScopeLayers` writes the precomp offset into it.
 * @returns Static identity Lottie transform.
 */
function identityGroupTransform(): LottieStaticTransform {
    return {
        ty: "tr",
        p: { a: 0, k: [0, 0] },
        a: { a: 0, k: [0, 0] },
        s: { a: 0, k: [100, 100] },
        r: { a: 0, k: 0 },
        o: { a: 0, k: 100 },
        sk: { a: 0, k: 0 },
        sa: { a: 0, k: 0 },
        nm: "Transform",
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
    masks: ExportMask[];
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
 * Compares two parent-scope contours exactly, including vertex order, closedness and tangents.
 * @param left First contour.
 * @param right Second contour.
 * @returns True when every coordinate and flag is exactly equal.
 */
function sameParentContour(left: ExportShape, right: ExportShape): boolean {
    if (left.closed !== right.closed || left.vertices.length !== right.vertices.length) {
        return false;
    }
    for (let index = 0; index < left.vertices.length; index += 1) {
        const leftVertex = left.vertices[index];
        const rightVertex = right.vertices[index];
        const leftIn = left.inTangents[index];
        const rightIn = right.inTangents[index];
        const leftOut = left.outTangents[index];
        const rightOut = right.outTangents[index];
        if (
            !leftVertex ||
            !rightVertex ||
            !leftIn ||
            !rightIn ||
            !leftOut ||
            !rightOut ||
            leftVertex[0] !== rightVertex[0] ||
            leftVertex[1] !== rightVertex[1] ||
            leftIn[0] !== rightIn[0] ||
            leftIn[1] !== rightIn[1] ||
            leftOut[0] !== rightOut[0] ||
            leftOut[1] !== rightOut[1]
        ) {
            return false;
        }
    }
    return true;
}

/**
 * Checks that one gradient-local shape's vertices and tangents are all finite.
 * @param shape Gradient-local shape.
 * @returns True when every coordinate is finite.
 */
function finiteLocalShape(shape: ExportShape): boolean {
    /**
     * Checks one coordinate pair.
     * @param point Coordinate pair.
     * @returns True when both values are finite.
     */
    const finite = (point: [number, number]) => {
        const [x, y] = point;
        return Number.isFinite(x) && Number.isFinite(y);
    };
    return shape.vertices.every(finite) && shape.inTangents.every(finite) && shape.outTangents.every(finite);
}

/**
 * Checks that every defined frame carries exactly the same parent-scope contour.
 * @param frames Parent-scope shapes in frame order.
 * @returns True when at least one frame exists and all defined frames match it exactly.
 */
function sameStaticContour(frames: readonly (ExportShape | undefined)[]): boolean {
    const first = frames.find((frame) => frame !== undefined);
    if (!first) {
        return false;
    }
    return frames.every((frame) => frame === undefined || sameParentContour(first, frame));
}

/**
 * Builds one Lottie mask entry from one mask position's per-frame stage contours.
 * Rows that repeat one contour stay the static `a: 0` mask; a Shape-tweened mask writes a hold key
 * per exported frame for Animate's converted contour, padded to one vertex count because lottie-web
 * fixes an animated path's length from the first key.
 * @param masks Mask rows of one entry position in one slot.
 * @param slot Sibling slot the mask belongs to.
 * @param frameCount Exported frame count.
 * @param mode Lottie mask mode recorded for the entry (`a` or `s`).
 * @returns Lottie masksProperties entry.
 */
function maskProperty(masks: readonly ExportMask[], slot: number, frameCount: number, mode: "a" | "s"): LottieMask {
    // masksBySlot only holds slots that received at least one K row.
    const opacity = { a: 0 as const, k: 100 };
    const expansion = { a: 0 as const, k: 0 };
    // The JSFL writes one K row per mask entry per exported frame; a gap would hold a contour over
    // frames it does not describe, so refuse the entry before choosing the static or animated form.
    const ordered = [...masks].sort((left, right) => left.frame - right.frame);
    if (ordered.length !== frameCount || ordered.some((mask, index) => mask.frame !== index)) {
        throw new Error(`Animate returned an incomplete Lottie mask in slot ${slot}.`);
    }
    // The counts the JSFL validates make one entry keep one mode; refuse a hand-written mix.
    if (ordered.some((mask) => mask.mode !== mode)) {
        throw new Error(`Animate returned mixed Lottie mask modes in slot ${slot}.`);
    }
    const first = ordered[0].shape;
    if (ordered.every((mask) => sameParentContour(first, mask.shape))) {
        return {
            inv: false,
            mode,
            pt: { a: 0, k: pathShape(first, first.vertices.length) },
            o: opacity,
            x: expansion,
            nm: "Mask",
        };
    }
    // lottie-web fixes an animated path's length from the first key, so every contour is padded to
    // the span's maximum vertex count (properties.ts pathShape), like the flattened shape path; an
    // unpadded shorter key renders truncated to the first key's vertices.
    const vertexCount = Math.max(...ordered.map((mask) => mask.shape.vertices.length));
    const keys: LottieKey<LottiePath[]>[] = ordered.map((mask) => ({
        t: mask.frame,
        s: [pathShape(mask.shape, vertexCount)],
        h: 1,
    }));
    const last = ordered[ordered.length - 1].shape;
    keys.push({ t: frameCount, s: [pathShape(last, vertexCount)] });
    return {
        inv: false,
        mode,
        pt: { a: 1, k: keys },
        o: opacity,
        x: expansion,
        nm: "Mask",
    };
}

/**
 * Builds a slot's ordered masksProperties from its per-frame mask rows.
 * One frame carries one row per entry position for every masked layer; adds must come first, then
 * subtracts, and every entry must cover every exported frame.
 * @param rows Mask rows of one slot.
 * @param slot Sibling slot the mask belongs to.
 * @param frameCount Exported frame count.
 * @returns Lottie masksProperties entries in wire order.
 */
function maskProperties(rows: readonly ExportMask[], slot: number, frameCount: number): LottieMask[] {
    const byIndex = new Map<number, ExportMask[]>();
    for (const row of rows) {
        const entry = byIndex.get(row.index) ?? [];
        entry.push(row);
        byIndex.set(row.index, entry);
    }
    const indexes = [...byIndex.keys()].sort((left, right) => left - right);
    if (indexes.length === 0 || indexes.some((index, position) => index !== position)) {
        throw new Error(`Animate returned a non-contiguous Lottie mask entry in slot ${slot}.`);
    }
    const modes = indexes.map((index) => byIndex.get(index)![0].mode);
    if (modes[0] === "s") {
        throw new Error(`Animate returned a subtractive Lottie mask entry without an additive entry in slot ${slot}.`);
    }
    const firstSubtract = modes.indexOf("s");
    if (firstSubtract >= 0 && modes.slice(firstSubtract).some((mode) => mode === "a")) {
        throw new Error(`Animate returned an additive Lottie mask entry after a subtractive one in slot ${slot}.`);
    }
    return indexes.map((index) => {
        const entry = byIndex.get(index)!;
        return maskProperty(entry, slot, frameCount, entry[0].mode);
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
    // The JSFL writes one K row per mask entry per exported frame for each masked slot; identical
    // entry rows are a static mask, differing ones are a Shape-tweened mask's converted contours.
    const masksBySlot = new Map<number, ExportMask[]>();
    const seenMaskEntries = new Set<string>();
    for (const mask of scope.masks) {
        const entryKey = `${mask.slot}:${mask.frame}:${mask.index}`;
        if (seenMaskEntries.has(entryKey)) {
            throw new Error(
                `Animate returned duplicate Lottie mask entries in slot ${mask.slot} at frame ${scope.frameBase + mask.frame + 1}.`,
            );
        }
        seenMaskEntries.add(entryKey);
        const rows = masksBySlot.get(mask.slot) ?? [];
        rows.push(mask);
        masksBySlot.set(mask.slot, rows);
    }
    const appliedMaskSlots = new Set<number>();
    for (const { key: slot, shapeIndex, pathIndex } of shapeSlots) {
        const maskRows = masksBySlot.get(shapeIndex);
        const mask = maskRows ? maskProperties(maskRows, shapeIndex, frameCount) : undefined;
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
        /**
         * Reports every supported frame of this slot as an unexpressible gradient fill.
         */
        const rejectGradientSlot = () => {
            for (const [index, frame] of shapeFrames.entries()) {
                if (frame) {
                    scope.diagnostics.push({
                        frame: scope.frameBase + index + 1,
                        layer: frame.layer,
                        kind: "non-solid-fill",
                    });
                }
            }
        };
        // A gradient fill is one static Lottie `gf` item. A slot must therefore keep one constant
        // gradient: another fill kind or a changing gradient cannot be one item, and a tween
        // transform (E/G) would need a second group transform on the same path.
        const gradientFrame = shapeFrames.find((frame) => frame?.gradient !== undefined);
        let gradient = gradientFrame?.gradient;
        let gradientExtent: GradientExtent | undefined;
        let sliceReflect = false;
        if (gradient) {
            const signature = JSON.stringify(gradient);
            const consistent = shapeFrames.every(
                (frame) =>
                    frame === undefined ||
                    (frame.gradient !== undefined && JSON.stringify(frame.gradient) === signature),
            );
            if (!consistent || easeSpans.length > 0 || groupSpans.length > 0) {
                rejectGradientSlot();
                continue;
            }
            const staticSlice = gradient.overflow === "reflect" && gradient.stops.length === 3;
            // A slice freezes one contour for every frame. Compare the parent contours exactly so a
            // sub-pixel movement cannot be mistaken for a static rectangle by a numeric tolerance.
            if (staticSlice && !sameStaticContour(shapeFrames)) {
                rejectGradientSlot();
                continue;
            }
            // The contour and its gradient matrix are read in the parent scope's coordinates; the
            // fixed Lottie gradient space needs the path moved back through that matrix.
            for (let index = 0; index < shapeFrames.length; index++) {
                const frame = shapeFrames[index];
                if (frame) {
                    shapeFrames[index] = gradientLocalShape(frame, gradient.matrix);
                }
            }
            // A finite matrix can still invert to a non-finite local coordinate (for example a
            // 3e-162 y scale with a -1e147 translation). Diagnose every gradient path instead of
            // writing null JSON vertices.
            if (!shapeFrames.every((frame) => frame === undefined || finiteLocalShape(frame))) {
                rejectGradientSlot();
                continue;
            }
            if (staticSlice) {
                // A three-stop reflection is split into native three-stop period slices below.
                sliceReflect = true;
            } else if (gradient.overflow !== "extend") {
                // Lottie has no spread mode: the whole repeated or mirrored run becomes explicit
                // stops, or the slot is diagnosed like any other gradient Lottie cannot express.
                const expanded = expandedGradient(gradient, shapeFrames);
                if (!expanded) {
                    rejectGradientSlot();
                    continue;
                }
                gradient = expanded.fill;
                gradientExtent = expanded.extent;
            }
        }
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
                (frame) => [
                    frame && (frame.color !== undefined || frame.gradient !== undefined)
                        ? Math.round(((frame.alpha ?? 255) / 255) * 100)
                        : 0,
                ],
                [0],
            );
            const sliceGroups =
                sliceReflect && gradient
                    ? gradientSliceGroups(gradient, firstSupported, { a: 1, k: opacityKeys })
                    : undefined;
            if (sliceReflect && !sliceGroups) {
                rejectGradientSlot();
                continue;
            }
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
                ...(gradient ? [gradientPaint(gradient, { a: 1, k: opacityKeys }, gradientExtent)] : []),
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
            // Always end the group with its transform: lottie-web 5.13.0 SVG ignores a static layer opacity
            // other than 100 when the shape items sit directly on the layer without a group.
            let groupTransform: LottieItem = gradient ? gradientTransform(gradient.matrix) : identityGroupTransform();
            if (grouped) {
                groupTransform = groupedTransform(groupSpans, slot);
            }
            shapeItems.push(groupTransform);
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
                    shapes: [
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
                    ],
                    ip: 0,
                    op: frameCount,
                    st: 0,
                    bm: 0,
                    ...(mask ? { hasMask: true, masksProperties: mask } : {}),
                },
            });
            if (mask) {
                appliedMaskSlots.add(shapeIndex);
            }
            if (sliceGroups) {
                const layer = emitted[emitted.length - 1]?.layer;
                if (layer) {
                    layer.shapes = sliceGroups;
                }
            }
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
        // A group span belongs to the item it was recorded for: an end-keyframe item swap starts a
        // second run in the same slot, and that run must not inherit the old item's transform.
        const instanceSpans = scope.groupSpans
            .filter((candidate) => candidate.slot === instanceSlot && candidate.item === instance.symbol)
            .sort((left, right) => left.start - right.start);
        const span = instanceSpans[0];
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
            const animated = groupedTransform(instanceSpans, instanceSlot);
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
        /**
         * Checks whether an opacity key/curve stays inside this instance's visible exposure.
         * @param start First opacity frame.
         * @param end Last opacity frame.
         * @returns Whether the opacity is wholly within the visible range.
         */
        const inVisibleRange = (start: number, end: number) =>
            start >= instance.visibleStart && end < instance.visibleEnd;
        const instanceOpacities = scope.opacities.filter(
            ({ slot, frame }) => slot === instance.index && inVisibleRange(frame, frame),
        );
        if (instanceOpacities.length > 0) {
            layerTransform.o = opacityProperty(
                instanceOpacities,
                scope.opacityCurves.filter(
                    ({ slot, start, end }) => slot === instance.index && inVisibleRange(start, end),
                ),
                instance.index,
                scope.frames,
                frameCount,
            );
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
            const opacity = layerTransform.o;
            const keys: { t: number; s: number[]; h?: number }[] = Array.isArray(opacity.k)
                ? (opacity.k as { t: number; s: number[]; h?: number }[])
                : [{ t: 0, s: [opacity.k as number] }];
            if (keys.length > 0) {
                keys[keys.length - 1].h = 1;
            }
            keys.push({ t: instance.visibleEnd, s: [0] });
            layerTransform.o = { a: 1, k: keys };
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
    // A K row names a shape slot; a mask on a missing slot would leave clipped content unmasked,
    // so refuse the mismatch instead of dropping the contour.
    for (const slot of masksBySlot.keys()) {
        if (!appliedMaskSlots.has(slot)) {
            throw new Error(`Animate returned a Lottie mask for slot ${slot} without a masked contour.`);
        }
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
     * Adds one viewport offset, refusing a sum that JSON would serialize as null.
     * @param value Coordinate in the asset.
     * @param offset Viewport offset.
     * @returns Shifted coordinate.
     */
    const addOffset = (value: number, offset: number) => {
        const shifted = value + offset;
        if (!Number.isFinite(shifted)) {
            throw new Error("Animate returned a non-finite precomp viewport shift.");
        }
        return shifted;
    };
    /**
     * Shifts a position value in place, including every animation key.
     * @param value Layer position property.
     */
    const shift = (value: LottieValue<number[]>) => {
        if (typeof value.k[0] === "number") {
            const point = value.k as number[];
            value.k = [addOffset(point[0], offsetX), addOffset(point[1], offsetY), point[2] ?? 0];
            return;
        }
        for (const key of value.k as LottieKey<number[]>[]) {
            key.s = [addOffset(key.s[0], offsetX), addOffset(key.s[1], offsetY), key.s[2] ?? 0];
            if (key.e) {
                key.e = [addOffset(key.e[0], offsetX), addOffset(key.e[1], offsetY), key.e[2] ?? 0];
            }
        }
    };
    /**
     * Shifts every vertex of one Lottie path by the viewport offset.
     * @param path Path in the scope's coordinates.
     */
    const shiftMaskPath = (path: LottiePath) => {
        for (const vertex of path.v) {
            vertex[0] = addOffset(vertex[0], offsetX);
            vertex[1] = addOffset(vertex[1], offsetY);
        }
    };
    /**
     * Shifts one shape layer's mask paths, which live in the same layer space as its content.
     * @param layer Layer whose masks move with the offset.
     */
    const shiftLayerMasks = (layer: LottieLayer) => {
        for (const mask of layer.masksProperties ?? []) {
            if (mask.pt.a === 0) {
                shiftMaskPath(mask.pt.k);
                continue;
            }
            for (const key of mask.pt.k) {
                for (const path of key.s) {
                    shiftMaskPath(path);
                }
            }
        }
    };
    for (const layer of layers) {
        if (layer.ty === 4) {
            const shapes = layer.shapes ?? [];
            // A multi-period slice layer already holds one group per period, so it needs no wrapper;
            // shift each inner gradient origin instead. A single-period slice takes the layer position.
            if (shapes.length > 1 && shapes.every((item) => item.ty === "gr")) {
                for (const group of shapes) {
                    if (group.ty !== "gr") {
                        continue;
                    }
                    const inner = group.it.find(
                        (item): item is LottieStaticTransform => item.ty === "tr" && item.p.a === 0,
                    );
                    if (inner) {
                        const position = inner.p.k as number[];
                        inner.p.k = [addOffset(position[0], offsetX), addOffset(position[1], offsetY)];
                    }
                }
                // The offset moved the group transforms, so a mask path in the same space moves too.
                shiftLayerMasks(layer);
                continue;
            }
            // A layer position on a shape layer is not reliably applied by lottie-web, so a plain
            // (non-animated) group takes the shift on its own transform. A gradient group's position
            // is its gradient origin, so it is shifted rather than replaced.
            const only = shapes.length === 1 && shapes[0].ty === "gr" ? shapes[0] : undefined;
            const transform = only?.it.find((item): item is LottieStaticTransform => item.ty === "tr");
            if (transform && transform.p.a === 0 && layer.ks.p.a === 0) {
                const position = transform.p.k as number[];
                transform.p.k = [addOffset(position[0], offsetX), addOffset(position[1], offsetY)];
                // The offset moved the inner group, not the layer position, so the mask path needs it.
                shiftLayerMasks(layer);
                continue;
            }
        }
        // A layer shifted by its position moves its mask and content together; do not shift the
        // mask path again. Shape layers take one of the group branches above.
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
                masks: symbol.masks,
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
            masks: input.masks,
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
 * Refuses an animation containing a non-finite number, which JSON would serialize as null.
 * @param value Lottie animation value to inspect.
 */
function assertFiniteLottie(value: unknown): void {
    if (typeof value === "number") {
        if (!Number.isFinite(value)) {
            throw new Error("Animate returned a non-finite Lottie value.");
        }
        return;
    }
    if (Array.isArray(value)) {
        for (const item of value) {
            assertFiniteLottie(item);
        }
        return;
    }
    if (value !== null && typeof value === "object") {
        for (const item of Object.values(value)) {
            assertFiniteLottie(item);
        }
    }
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
    assertFiniteLottie(animation);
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
