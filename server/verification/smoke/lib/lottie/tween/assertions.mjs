import assert from "node:assert/strict";
import { appendFile, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

import { renderLottieFrame, withLottiePlayer } from "../render/player.mjs";
import { buildTweenFixtureCode, TWEEN_FRAME_COUNT } from "./fixtures.mjs";

// Ticket tolerance: position 0.5 px, scale and opacity 1 %.
const TWEEN_POSITION_TOLERANCE = 0.5;
const TWEEN_SCALE_TOLERANCE = 0.01;
const TWEEN_ALPHA_TOLERANCE = 0.01;

/** Runs the tween fixture builder in Animate and returns its readback rows.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @param stage Fixture stage dimensions and frame rate.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns Tab-delimited readback rows, one per tween layer.
 */
async function createTweenFixture(runValue, pathURI, stage, fixture) {
    return String(await runValue(buildTweenFixtureCode(pathURI, stage, fixture), "create tween fixtures"));
}

/** Reads document state that a Lottie export must leave unchanged.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Tab-delimited path, modified flag, open document count, current frame, path match,
 *     current layer, one lock digit per stage layer and a stage selection signature.
 */
export async function readLottieDocumentState(runValue, pathURI) {
    const code = `(function () {
        var doc = fl.getDocumentDOM();
        if (!doc) throw new Error("No active document");
        var stateTimeline = doc.getTimeline(), locks = [];
        for (var layerIndex = 0; layerIndex < stateTimeline.layers.length; layerIndex++) {
            var layerLocked = stateTimeline.layers[layerIndex].locked;
            // An unreadable lock must not read as "unlocked": the invariant would then compare 0 to 0.
            if (typeof layerLocked !== "boolean") throw new Error("Animate did not report layer " + layerIndex + " locked");
            locks.push(layerLocked ? "1" : "0");
        }
        // Identify each selected stage element by its slot and readable properties, so two Runs can
        // compare the selection without sharing object references; an element outside the stage
        // timeline keeps only its properties (prefix "P") instead of claiming a slot it does not have.
        var selected = doc.selection ? doc.selection : [], selectionParts = [], selectionLocated = true;
        for (var selectionIndex = 0; selectionIndex < selected.length; selectionIndex++) {
            var selectedElement = selected[selectionIndex], selectedSlot = "";
            for (var scanLayer = 0; scanLayer < stateTimeline.layers.length && !selectedSlot; scanLayer++) {
                var scanFrames = stateTimeline.layers[scanLayer].frames || [];
                for (var scanFrame = 0; scanFrame < scanFrames.length && !selectedSlot; scanFrame++) {
                    var scanElements = scanFrames[scanFrame].elements || [];
                    for (var scanElement = 0; scanElement < scanElements.length; scanElement++) {
                        if (scanElements[scanElement] === selectedElement) {
                            selectedSlot = scanLayer + ":" + scanFrame + ":" + scanElement;
                            break;
                        }
                    }
                }
            }
            if (!selectedSlot) { selectionLocated = false; selectedSlot = "U"; }
            var selectedType = String(selectedElement.elementType || selectedElement.instanceType || "");
            var selectedItem = selectedElement.libraryItem && selectedElement.libraryItem.name ? String(selectedElement.libraryItem.name) : "";
            var selectedName = selectedElement.name ? String(selectedElement.name) : "";
            selectionParts.push(selectedSlot + ":" + encodeURIComponent(selectedType) + ":" +
                encodeURIComponent(selectedItem) + ":" + encodeURIComponent(selectedName));
        }
        var selectionSignature = (selectionLocated ? "L" : "P") + selectionParts.length + "|" + selectionParts.join(";");
        return [doc.pathURI, doc.isModified(), fl.documents.length, stateTimeline.currentFrame, doc.pathURI === ${JSON.stringify(pathURI)}, stateTimeline.currentLayer, locks.join(""), selectionSignature].join("\\t");
    })()`;
    return String(await runValue(code, "read tween document state"));
}

/** Saves the exact tween document so Animate's dirty flag clears.
 * @param runValue Executes fixture JSFL and returns its result.
 * @param pathURI Exact disposable document URI.
 * @returns Resolves when Animate confirms the save.
 */
async function saveTweenDocument(runValue, pathURI) {
    const code = `(function () { var doc = fl.getDocumentDOM(); if (!doc || doc.pathURI !== ${JSON.stringify(pathURI)}) throw new Error("Unexpected active tween smoke document"); if (fl.saveDocument(doc) !== true) throw new Error("fl.saveDocument returned false"); return doc.isModified(); })()`;
    assert.equal(await runValue(code, "save tween fixture"), false, "saved tween fixture is no longer modified");
}

/**
 * Asserts the export left the original tween document untouched: same path, still unmodified,
 * same open-document count, current frame, current layer, stage layer locks and stage element
 * selection, and still the active document. The export must not need a follow-up save to look
 * clean. A selected element that cannot be located on the stage timeline fails the check instead
 * of comparing a weaker property-only signature.
 * @param runValue Fixture JSFL runner.
 * @param pathURI Exact disposable document URI.
 * @param stateBefore State captured before the export.
 * @returns Resolves when the invariant holds.
 */
export async function assertTweenDocumentUnchanged(runValue, pathURI, stateBefore) {
    const before = stateBefore.split("\t");
    const after = (await readLottieDocumentState(runValue, pathURI)).split("\t");
    assert.equal(after[1], "false", "export left the original document unmodified (isModified)");
    assert.equal(after[0], before[0], "export left the original document path unchanged");
    assert.equal(after[2], before[2], "export left the open document count unchanged");
    assert.equal(after[3], before[3], "export left the original current frame unchanged");
    assert.equal(after[5], before[5], "export left the original current layer unchanged");
    assert.equal(after[4], "true", "the original document is still the active one");
    assert.equal(after[6], before[6], "export left the original stage layer locks unchanged");
    // "P" marks a selection element the stage timeline scan could not locate; comparing its
    // properties would not prove the same element is selected, so the check stops instead.
    assert.ok(
        !before[7].startsWith("P") && !after[7].startsWith("P"),
        "could not locate the selected stage element on the stage timeline; the selection invariant is unverified",
    );
    assert.equal(after[7], before[7], "export left the original stage element selection unchanged");
}

/**
 * Asserts the Motion bounds fixture really starts with a selected stage element and a locked stage
 * layer, so its export-state checks compare a non-empty selection and a true lock instead of two
 * empty signatures.
 * @param stateBefore State captured before the export.
 * @returns Nothing.
 */
export function assertMotionBoundsFixtureState(stateBefore) {
    const fields = stateBefore.split("\t");
    assert.match(fields[7] ?? "", /^L[1-9]\d*\|/, "the bounds fixture leaves a stage element selected");
    assert.match(fields[6] ?? "", /1/, "the bounds fixture leaves a stage layer locked");
}

/** Measures dark-ink coverage area and centroid inside a horizontal band of a PNG composited over white.
 * @param png Decoded PNG.
 * @param top First row of the band.
 * @param bottom Row after the band.
 * @returns Coverage area in pixels and centroid, or null centroid for an empty band.
 */
export function measureInk(png, top, bottom) {
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumYY = 0;
    let sumXY = 0;
    let maxInk = 0;
    let topRow = bottom;
    let bottomRow = top;
    for (let y = top; y < bottom; y++) {
        for (let x = 0; x < png.width; x++) {
            const offset = (y * png.width + x) * 4;
            const alpha = png.data[offset + 3] / 255;
            const ink = 1 - (png.data[offset] * alpha + 255 * (1 - alpha)) / 255;
            area += ink;
            maxInk = Math.max(maxInk, ink);
            // 0.5 keeps the row extents on the opaque interior; anti-aliased edges move with subpixel placement.
            if (ink > 0.5) {
                topRow = Math.min(topRow, y);
                bottomRow = Math.max(bottomRow, y);
            }
            sumX += ink * (x + 0.5);
            sumY += ink * (y + 0.5);
            sumXX += ink * (x + 0.5) ** 2;
            sumYY += ink * (y + 0.5) ** 2;
            sumXY += ink * (x + 0.5) * (y + 0.5);
        }
    }
    const cx = area > 0 ? sumX / area : null;
    const cy = area > 0 ? sumY / area : null;
    const orientation =
        area > 0
            ? (Math.atan2(2 * (sumXY / area - cx * cy), sumXX / area - cx * cx - (sumYY / area - cy * cy)) * 90) /
              Math.PI
            : null;
    return { area, cx, cy, maxInk, orientation, topRow, bottomRow };
}

/** Derives one comparison record from measured Animate and Lottie ink.
 * @param frame Zero-based frame.
 * @param region Band that was measured, with its diagnostic reason.
 * @param animate Animate reference measurement.
 * @param lottie Lottie render measurement.
 * @returns Record written to tween-comparison.json.
 */
export function buildTweenRecord(frame, region, animate, lottie) {
    // Logged so a large rotationErrorDegrees on a clipped frame reads as a measurement artifact, not a defect.
    const inkInsideBand = isInkInsideBand(region, animate, lottie);
    const record = { frame, layer: region.layer, animate, lottie };
    if (region.reason === "motion-not-supported") {
        return record;
    }
    record.inkInsideBand = inkInsideBand;
    // The opaque black interiors expose alpha independently of the anti-aliased edges.
    const scale = Math.sqrt(lottie.area / lottie.maxInk / (animate.area / animate.maxInk));
    return Object.assign(record, {
        dx: lottie.cx - animate.cx,
        dy: lottie.cy - animate.cy,
        scaleError: Math.abs(scale - 1),
        alphaError: Math.abs(lottie.maxInk - animate.maxInk),
        rotationErrorDegrees:
            animate.orientation === null || lottie.orientation === null
                ? null
                : Math.abs(((((lottie.orientation - animate.orientation + 90) % 180) + 180) % 180) - 90),
    });
}

/** Tells whether both renders keep their ink strictly inside the region's band.
 * @param region Layer band with top and bottom rows.
 * @param animate Animate measurement with topRow and bottomRow.
 * @param lottie Lottie measurement with topRow and bottomRow.
 * @returns True when neither render touches the band edge.
 */
function isInkInsideBand(region, animate, lottie) {
    return (
        animate.topRow > region.top + 0.5 &&
        animate.bottomRow < region.bottom - 0.5 &&
        lottie.topRow > region.top + 0.5 &&
        lottie.bottomRow < region.bottom - 0.5
    );
}

/** Asserts recorded or freshly measured tween comparisons against ticket tolerance.
 * @param records Per-frame, per-region measurements in frame order.
 * @param regions Layer bands with their rotation expectations.
 * @param clippedRotation Whether rotated shapes overflow their bands, which makes a clipped band unusable for rotation.
 * @returns Nothing.
 */
export function assertTweenComparison(records, regions, clippedRotation) {
    const rotationChecks = new Map();
    for (const record of records) {
        const { frame, layer, animate, lottie } = record;
        const region = regions.find((entry) => entry.layer === layer);
        assert.ok(region, `unknown fixture ${layer}`);
        if (region.absentFrames?.includes(frame)) {
            // A partially exposed instance is absent from both renders outside its exposure. Animate
            // draws a small registration dot for an instance whose symbol frame is empty, so its
            // threshold stays far below one token's ink while Lottie must show nothing.
            assert.ok(animate.area < 100, `Animate frame ${frame} is outside ${layer}'s exposure`);
            assert.ok(lottie.area < 1, `Lottie frame ${frame} is outside ${layer}'s exposure`);
            continue;
        }
        assert.ok(animate.area > 100, `Animate frame ${frame} shows ${layer}`);
        if (region.reason === "motion-not-supported") {
            assert.equal(lottie.area, 0, `unsupported Motion span is omitted at frame ${frame}`);
            continue;
        }
        if (region.omittedFrames?.includes(frame)) {
            // A color effect omits the instance from Lottie while Animate still renders it.
            assert.equal(lottie.area, 0, `color-effect frame omits ${layer} from Lottie`);
            continue;
        }
        if (region.sliverFrames?.includes(frame)) {
            // A near-zero scale frame renders as a sub-pixel sliver in both renders, so centroid and
            // scale follow anti-aliasing; assert presence and area agreement only.
            assert.ok(animate.area > 0 && lottie.area > 0, `frame ${frame} renders a sliver in both`);
            const areaRatio = lottie.area / animate.area;
            assert.ok(
                Math.abs(areaRatio - 1) <= 0.1,
                `${layer} frame ${frame} sliver area differs by ${(areaRatio - 1).toFixed(3)}`,
            );
            continue;
        }
        assert.ok(lottie.area > 100, `Lottie frame ${frame} shows ${layer}`);
        assert.ok(
            Math.hypot(record.dx, record.dy) <= TWEEN_POSITION_TOLERANCE,
            `${layer} frame ${frame} centroid differs by (${record.dx}, ${record.dy}) px`,
        );
        assert.ok(
            record.scaleError <= TWEEN_SCALE_TOLERANCE,
            `${layer} frame ${frame} scale differs by ${record.scaleError}`,
        );
        assert.ok(
            record.alphaError <= (region.alphaTolerance ?? TWEEN_ALPHA_TOLERANCE),
            `${layer} frame ${frame} opacity differs by ${record.alphaError}`,
        );
        // A rotated shape taller than its band is clipped by the band, so its moment axis measures
        // the clipped blob rather than the rotation; assert only while the ink stays inside the band.
        if (region.checkRotation && (!clippedRotation || isInkInsideBand(region, animate, lottie))) {
            assert.ok(
                record.rotationErrorDegrees <= 1,
                `${layer} frame ${frame} rotation differs by ${record.rotationErrorDegrees} degrees`,
            );
            rotationChecks.set(layer, (rotationChecks.get(layer) ?? 0) + 1);
        }
    }
    for (const { layer, checkRotation, minRotationChecks } of regions) {
        if (!checkRotation) {
            continue;
        }
        const checked = rotationChecks.get(layer) ?? 0;
        assert.ok(
            checked >= minRotationChecks,
            `${layer} rotation was checked on ${checked} of ${TWEEN_FRAME_COUNT} frames, expected at least ${minRotationChecks}`,
        );
    }
}

/**
 * Tells whether a fixture authors a baked (Classic/Shape) span, so the export converts on the
 * disposable copy and refuses an unsaved document. A Motion-only fixture also takes the copy but
 * authors no baking span here.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns True when at least one spec authors a span.
 */
export function authorsTween(fixture) {
    return fixture.specs.some((spec) => !spec.static);
}

/** Asserts the tween fixture JSFL readback matches the fixture's authored spans.
 * @param tweenReadback Tab-delimited readback rows, one per tween layer.
 * @param fixture Layer layout, specs and expectations for this document.
 * @returns Nothing.
 */
export function assertTweenReadback(tweenReadback, fixture) {
    const tweenRows = tweenReadback
        .trim()
        .split("\n")
        .map((line) => line.split("\t"));
    assert.equal(tweenRows.length, fixture.regions.length, "one readback row per tween layer");
    for (const [
        ,
        layer,
        spanType,
        duration,
        middleType,
        middleStart,
        middleRotation,
        ,
        endType,
        rotateMode,
        turnCount,
        startRotation,
        startAlphaMode,
        startAlphaPercent,
        endAlphaMode,
        endAlphaPercent,
        customEaseRead,
        singleEaseRead,
        startX,
        startY,
        endX,
        endY,
    ] of tweenRows) {
        const region = fixture.regions.find((entry) => entry.layer === layer);
        assert.ok(region, `unknown fixture ${layer}`);
        const spec = fixture.specs.find((entry) => entry.layer === layer);
        if (region.readback) {
            // Multi/partial spans do not cover frames 0..10, so each region states the row it expects.
            for (const [field, actual] of [
                ["startType", spanType],
                ["duration", duration],
                ["middleType", middleType],
                ["middleStart", middleStart],
                ["endType", endType],
            ]) {
                const expected = region.readback[field];
                if (expected === undefined) {
                    continue;
                }
                assert.equal(
                    field === "duration" || field === "middleStart" ? Number(actual) : actual,
                    expected,
                    `${layer} ${field}`,
                );
            }
        } else {
            const isMotion = region.type === "motion object";
            assert.equal(spanType, region.type, `${layer} start kind`);
            assert.equal(Number(duration), TWEEN_FRAME_COUNT - 1, `${layer} span duration`);
            assert.equal(middleType, region.type, `${layer} middle frame is inside the span`);
            assert.equal(Number(middleStart), 0, `${layer} middle frame belongs to the first keyframe's span`);
            // A Motion object's terminal keyframe is part of the span; a Classic span's is plain.
            assert.equal(endType, isMotion ? region.type : "none", `${layer} terminal keyframe kind`);
        }
        if (spec?.minMiddleRotation !== undefined) {
            assert.ok(
                Math.abs(Number(middleRotation)) > spec.minMiddleRotation,
                `${layer} interpolates rotation past ${spec.minMiddleRotation} degrees at frame 6`,
            );
        }
        if (spec?.rotateMode !== undefined) {
            assert.equal(rotateMode, spec.rotateMode, `${layer} reads back its authored rotation mode`);
            if (spec.times !== undefined) {
                // Observed 2026-11-20: Animate stores turns as an integer (1.5 reads 2) and wraps negatives as uint16 (-1 reads 65535); the JSFL decodes that stored value as a signed count.
                const expectedTurns = spec.readbackTimes ?? spec.times;
                assert.equal(Number(turnCount), expectedTurns, `${layer} reads back its authored turn count`);
            }
        }
        if (spec?.startRotation !== undefined) {
            // element.rotation is signed, so compare as the shortest angle difference.
            const delta = ((((Number(startRotation) - spec.startRotation) % 360) + 540) % 360) - 180;
            assert.ok(
                Math.abs(delta) <= 0.01,
                `${layer} reads back its authored start rotation ${spec.startRotation}, got ${startRotation}`,
            );
        }
        if (spec?.alphaStart !== undefined) {
            assert.equal(startAlphaMode, "alpha", `${layer} start alpha mode`);
            assert.ok(
                Math.abs(Number(startAlphaPercent) - spec.alphaStart) <= 0.001,
                `${layer} start alpha reads ${startAlphaPercent}, expected ${spec.alphaStart}`,
            );
        }
        if (spec?.alphaEnd !== undefined) {
            assert.equal(endAlphaMode, "alpha", `${layer} end alpha mode`);
            assert.ok(
                Math.abs(Number(endAlphaPercent) - spec.alphaEnd) <= 0.001,
                `${layer} end alpha reads ${endAlphaPercent}, expected ${spec.alphaEnd}`,
            );
        }
        const moveKey = spec?.keys?.find(({ dx, dy }) => dx !== undefined || dy !== undefined);
        if (moveKey) {
            // The relative move must read back as authored, or the curve assertion measures nothing.
            assert.ok(
                Math.abs(Number(endX) - Number(startX) - (moveKey.dx ?? 0)) <= 0.5 &&
                    Math.abs(Number(endY) - Number(startY) - (moveKey.dy ?? 0)) <= 0.5,
                `${layer} reads back its authored move (${moveKey.dx ?? 0}, ${moveKey.dy ?? 0}): start (${startX}, ${startY}), end (${endX}, ${endY})`,
            );
        }
        if (spec?.customEase !== undefined) {
            assert.equal(customEaseRead, "true", `${layer} reads back its custom ease`);
            // A shared `all` curve reads useSingleEaseCurve true; a per-property curve reads false.
            assert.equal(singleEaseRead, spec.customEase === "all" ? "true" : "false", `${layer} ease scope`);
        }
    }
}

/** Asserts the export reported the expected frame count and per-layer diagnostics.
 * @param tweenExport Export result with frameCount and diagnostics.
 * @param tweenExport.frameCount Exported frame count.
 * @param tweenExport.diagnostics Per-frame diagnostics.
 * @param regions Layer bands with their diagnostic reasons, details, or explicit per-frame lists;
 *   `diagnosticLayer` names the inner layer a definition-scoped Motion span reports instead.
 * @returns Nothing.
 */
export function assertTweenDiagnostics({ frameCount, diagnostics }, regions) {
    assert.equal(frameCount, TWEEN_FRAME_COUNT);
    const expected = regions
        .filter(({ reason }) => reason !== "bezier" && reason !== "group")
        .flatMap(({ layer, diagnosticLayer, reason, detail, diagnosticFrames, expectedDiagnostics }) => {
            // A Motion span inside a definition reports its own inner layer name, not the stage layer.
            const reportLayer = diagnosticLayer ?? layer;
            if (expectedDiagnostics) {
                // An explicit list lets one layer mix reasons (hold detail plus color-effect).
                return expectedDiagnostics.map((entry) => ({
                    layer: reportLayer,
                    frame: entry.frame + 1,
                    kind: entry.kind ?? "tween-baked",
                    reason: entry.reason,
                    detail: entry.detail,
                }));
            }
            if (diagnosticFrames) {
                // A multi/partial-span layer bakes only its span frames, not the held gap frames.
                return diagnosticFrames.map((index) => ({
                    layer: reportLayer,
                    frame: index + 1,
                    kind: "tween-baked",
                    reason,
                    detail,
                }));
            }
            // A sampled Motion span covers every exported frame; an unsupported one is omitted on all of them.
            const allFrames = reason === "motion-not-supported" || reason === "motion";
            const count = allFrames ? TWEEN_FRAME_COUNT : TWEEN_FRAME_COUNT - 1;
            const kind = reason === "motion-not-supported" ? "tween" : "tween-baked";
            return Array.from({ length: count }, (_, index) => ({
                layer: reportLayer,
                frame: index + 1,
                kind,
                reason,
                detail,
            }));
        });
    /**
     * Matches one recorded reason against a region's reason plus its detail.
     * @param expectedReason Base reason from the region.
     * @param detail Exact detail, or a RegExp for numeric fit values that differ per run.
     * @returns Predicate over a recorded reason.
     */
    const matches = (expectedReason, detail) => (reason) => {
        if (detail === undefined) {
            return reason === expectedReason;
        }
        const prefix = `${expectedReason};`;
        if (detail instanceof RegExp) {
            // Only reasons whose detail embeds fitted values (channels, frames) use a pattern.
            return reason.startsWith(prefix) && detail.test(reason.slice(prefix.length));
        }
        return reason === prefix + detail;
    };
    // A full reason is asserted: the ";detail" suffix names the group fallback cause and must not be dropped.
    const unmatched = diagnostics.map(({ frame, layer, kind, reason }) => ({
        frame,
        layer,
        kind,
        reason: String(reason ?? ""),
    }));
    const failures = [];
    for (const want of expected) {
        const index = unmatched.findIndex(
            ({ frame, layer, kind, reason }) =>
                frame === want.frame &&
                layer === want.layer &&
                kind === want.kind &&
                matches(want.reason, want.detail)(reason),
        );
        if (index < 0) {
            const text =
                want.detail instanceof RegExp
                    ? `${want.reason};${want.detail}`
                    : [want.reason, want.detail].filter(Boolean).join(";");
            failures.push(`missing ${want.layer}:${want.frame}:${want.kind}:${text}`);
            continue;
        }
        unmatched.splice(index, 1);
    }
    for (const { frame, layer, kind, reason } of unmatched) {
        failures.push(`unexpected ${layer}:${frame}:${kind}:${reason}`);
    }
    assert.deepEqual(failures, [], "exported diagnostics must match the fixture reasons");
}

/**
 * Reads one rotation keyframe's value.
 * @param value Key value, a scalar or a one-value array.
 * @returns Rotation in degrees.
 */
function rotationValue(value) {
    return Array.isArray(value) ? value[0] : value;
}

/** Asserts each eligible rotating fixture exported exactly one vector group with its unwrapped rotation keys.
 * @param animation Exported Lottie document.
 * @param groupRotations Expected rotation keys per group: `{ start, end }` or `{ rotations }`.
 * @returns Nothing.
 */
export function assertGroupRotations(animation, groupRotations) {
    // A rotating symbol now carries its transform on the precomp layer; a shape group remains for
    // targets that never became an instance row. Symbol definitions rotate their own layers too.
    const allLayers = [...animation.layers, ...(animation.assets ?? []).flatMap(({ layers }) => layers ?? [])];
    const vectorGroups = allLayers
        .flatMap(({ shapes }) => shapes ?? [])
        .filter(({ ty }) => ty === "gr")
        .map((group) => group.it.find(({ ty }) => ty === "tr"))
        // A viewport-offset wrapper group is static; only a G span carries rotation keys.
        .filter((transform) => transform && Array.isArray(transform.r.k) && transform.r.k.length >= 2);
    // A non-rotating span on an instance also keys `r`, with a constant value; it is not a group
    // rotation, so only a transform whose rotation keys differ counts here. The JSFL writes the
    // same parsed value to both keys for a non-rotating span.
    const instanceTransforms = allLayers
        .filter(({ ty, ks }) => ty === 0 && ks?.r?.a === 1 && ks.r.k.length >= 2)
        // A Motion transform curve keys 3D position; a group transform keys 2D position.
        .filter(({ ks }) => (ks.p?.k?.[0]?.s?.length ?? 2) === 2)
        .filter(({ ks }) => {
            const values = ks.r.k.map(({ s }) => rotationValue(s));
            return values.some((value) => value !== values[0]);
        })
        .map(({ ks }) => ks);
    const transforms = [...vectorGroups, ...instanceTransforms];
    assert.equal(transforms.length, groupRotations.length, "each eligible rotating fixture exports one transform");
    const actual = transforms.map((groupTransform) => {
        assert.ok(groupTransform, "rotating tween group has a tr");
        const keyCount = groupTransform.r.k.length;
        for (const property of ["p", "r", "s"]) {
            assert.equal(groupTransform[property].k.length, keyCount, `${property} uses the span endpoint keys`);
        }
        return groupTransform.r.k.map(({ s }) => rotationValue(s));
    });
    // 0.5 deg absorbs Animate's decomposed endpoints (authored 190 read back as 189.772, eased 60.18);
    // direction and turn mismatches differ by at least 360 deg.
    const unmatched = [...actual];
    for (const expected of groupRotations) {
        const rotations = expected.rotations ?? [expected.start, expected.end];
        const matchIndex = unmatched.findIndex(
            (values) =>
                values.length === rotations.length &&
                values.every((value, index) => Math.abs(value - rotations[index]) <= 0.5),
        );
        assert.notEqual(
            matchIndex,
            -1,
            expected.rotations
                ? `exactly one group carries rotation [${rotations.join(", ")}]`
                : `exactly one group carries unwrapped rotation ${rotations[0]} -> ${rotations[1]}`,
        );
        unmatched.splice(matchIndex, 1);
    }
}

/** Asserts the compact Classic ease path exported two keys with the authored intermediate ease.
 * @param animation Exported Lottie document.
 * @param compactRegion Band whose shape path is the compact ease path.
 * @returns Nothing.
 */
export function assertCompactPath(animation, compactRegion) {
    const compactPath = animation.layers
        // The exporter wraps a layer's items in one group.
        .map(
            ({ shapes }) =>
                (shapes?.length === 1 && shapes[0].ty === "gr" ? shapes[0].it : shapes)?.find(({ ty }) => ty === "sh")
                    ?.ks.k,
        )
        .find((keys) => keys?.[0]?.s?.[0]?.v?.every(([, y]) => y > compactRegion.top && y < compactRegion.bottom));
    assert.ok(compactPath, "the compact fixture band exports a root shape path instead of an instance row");
    assert.deepEqual(
        compactPath.map(({ t }) => t),
        [0, TWEEN_FRAME_COUNT - 1],
        "compact path has two keys",
    );
    assert.equal(compactPath[0].o.y, 1 / 6, "intermediate Classic ease is exported");
}

/** Asserts one band's exported layer opacity is a Bézier curve rather than per-frame hold keys.
 * @param animation Lottie JSON document.
 * @param region Fixture region flagged `alphaCurve`.
 */
export function assertAlphaCurve(animation, region) {
    // A Motion target exports as a flattened shape layer named after its contour, not the Animate
    // layer, so the animated opacity property identifies it.
    const layer = animation.layers.find(({ ks }) => ks?.o?.a === 1);
    assert.ok(layer, `${region.layer} exports an animated layer opacity`);
    const keys = layer.ks.o.k;
    assert.ok(
        keys.some(({ o, i }) => o && i),
        `${region.layer} opacity keeps Bézier handles (the curve path, not the hold-key bake)`,
    );
    assert.ok(keys.length < TWEEN_FRAME_COUNT, `${region.layer} opacity does not keep one key per frame`);
}

/** Asserts each Classic alpha band exports per-frame opacity hold keys rather than a curve.
 * @param animation Lottie JSON document.
 * @param regions Fixture regions flagged `alphaHoldKeys`.
 * @returns Nothing.
 */
export function assertAlphaHoldKeys(animation, regions) {
    const holdRegions = regions.filter(({ alphaHoldKeys }) => alphaHoldKeys);
    // A Classic alpha span flattens to a shape layer with animated opacity, or rides an instance
    // row's layer opacity (a groupable stage MovieClip alpha span).
    const layers = animation.layers.filter(({ ks }) => ks?.o?.a === 1);
    assert.equal(layers.length, holdRegions.length, "one animated opacity layer per Classic alpha band");
    for (const layer of layers) {
        const keys = layer.ks.o.k;
        assert.ok(
            keys.every(({ o, i }) => !o && !i),
            "Classic alpha exports hold keys, not a Bézier opacity curve",
        );
        assert.ok(keys.length >= 2 && keys.length <= TWEEN_FRAME_COUNT, "Classic alpha key count");
    }
    const keyedRegions = holdRegions.filter(({ alphaKeyAt }) => alphaKeyAt);
    if (keyedRegions.length) {
        // Bands whose first/last key is a lead, tail or later static alpha key state their values.
        // A hold key covers every frame until the next key, so compare the value at the frame; each
        // band's frames must match exactly one exported layer (order and name are not stable).
        /** Reads a hold-key opacity at one frame.
         * @param keys Exported opacity hold keys.
         * @param frame Zero-based frame.
         * @returns Opacity percent at that frame, or undefined before the first key.
         */
        const opacityAt = (keys, frame) => keys.reduce((value, key) => (key.t <= frame ? key.s[0] : value), undefined);
        for (const region of keyedRegions) {
            const matches = layers.filter((layer) =>
                region.alphaKeyAt.every(({ frame, value }) => {
                    const actual = opacityAt(layer.ks.o.k, frame);
                    return actual !== undefined && Math.abs(actual - value) < 0.01;
                }),
            );
            assert.equal(matches.length, 1, `${region.layer} opacity keys match exactly one exported layer`);
            for (const layer of matches) {
                for (let frame = 0; frame < TWEEN_FRAME_COUNT; frame++) {
                    assert.notEqual(
                        opacityAt(layer.ks.o.k, frame),
                        undefined,
                        `${region.layer} opacity covers frame ${frame}`,
                    );
                }
            }
        }
    } else {
        for (const layer of layers) {
            const keys = layer.ks.o.k;
            assert.equal(keys[0].s[0], 100, "the fade starts at full opacity");
            assert.equal(keys[keys.length - 1].s[0], 25, "the fade ends at 25%");
        }
    }
    const everyFrame = holdRegions.some(({ alphaFrameKeys }) => alphaFrameKeys);
    if (everyFrame) {
        for (const layer of layers) {
            const keys = layer.ks.o.k;
            assert.equal(keys.length, TWEEN_FRAME_COUNT, "the default and numeric-ease fades key every frame");
            assert.deepEqual(
                keys.map(({ t }) => t),
                Array.from({ length: TWEEN_FRAME_COUNT }, (_, frame) => frame),
                "opacity keys cover every exported frame",
            );
        }
    }
}

/** Reads the end-swap move readback of one band from the tween readback rows.
 * @param tweenReadback Tab-delimited readback rows, one per tween layer.
 * @param layer Band layer name.
 * @returns Start and end registration points, or undefined when the row lacks them.
 */
export function readMovePositions(tweenReadback, layer) {
    const row = tweenReadback
        .trim()
        .split("\n")
        .map((line) => line.split("\t"))
        .find((fields) => fields[1] === layer);
    const values = row?.slice(18, 22).map(Number);
    return values?.length === 4 && values.every(Number.isFinite)
        ? { startX: values[0], startY: values[1], endX: values[2], endY: values[3] }
        : undefined;
}

/** Asserts a moving end-swap band exports its re-fitted position ease on the instance `p` key.
 * With N the span length (end keyframe minus start), the old item keeps frames 0..N-1, so the key spans
 * frames 0..N-1 with the ease `k' = k*c/(1+k-k*c)`, `c = (N-1)/N` (the same rule as tween-bake.jsfl
 * `endSwapEase`), and the end pose is the authored move scaled by the original eased progress `c`.
 * @param animation Lottie JSON document.
 * @param region Band with `endSwapMoveCurve`.
 * @param positions Start and end registration points read back from Animate.
 * @returns Nothing.
 */
export function assertEndSwapMoveCurve(animation, region, positions) {
    assert.ok(positions, `${region.layer} readback carries its start and end positions`);
    const { ease, spanFrames } = region.endSwapMoveCurve;
    const k = ease / 100;
    const c = (spanFrames - 1) / spanFrames;
    const refitted = (k * c) / (1 + k - k * c);
    // Only the moving band's instance row keys a changing position; the other bands hold still.
    const moving = animation.layers.filter(
        ({ ty, ks }) =>
            ty === 0 &&
            ks?.p?.a === 1 &&
            ks.p.k.length >= 2 &&
            ks.p.k.some(
                ({ s }, index) => index > 0 && s.some((value, axis) => Math.abs(value - ks.p.k[0].s[axis]) > 0.5),
            ),
    );
    assert.equal(moving.length, 1, `${region.layer} exports exactly one instance row with a moving position`);
    const keys = moving[0].ks.p.k;
    assert.equal(keys.length, 2, `${region.layer} position keeps one eased segment`);
    assert.equal(keys[0].t, 0, `${region.layer} position starts at the range start`);
    assert.equal(keys[1].t, spanFrames - 1, `${region.layer} position stops at the old item's last frame`);
    /**
     * Compares two handle coordinates.
     * @param {number} actual Exported value.
     * @param {number} expected Expected value.
     * @returns {boolean} Whether they agree within 1e-3.
     */
    const near = (actual, expected) => Math.abs(actual - expected) <= 1e-3;
    assert.ok(
        near(keys[0].o.x, 1 / 3) && near(keys[0].o.y, (1 + refitted) / 3),
        `${region.layer} out handle (${keys[0].o.x}, ${keys[0].o.y}) is not the re-fitted ease ${(refitted * 100).toFixed(3)}`,
    );
    assert.ok(
        near(keys[0].i.x, 2 / 3) && near(keys[0].i.y, (2 + refitted) / 3),
        `${region.layer} in handle (${keys[0].i.x}, ${keys[0].i.y}) is not the re-fitted ease ${(refitted * 100).toFixed(3)}`,
    );
    assert.ok(Math.abs(keys[0].o.y - (1 + k) / 3) > 0.01, `${region.layer} must not keep the authored ease ${ease}`);
    // The original curve p(t) = t + k t (1 - t) at the old item's last frame (t = c) fixes the end pose.
    const eased = c + k * c * (1 - c);
    const moveX = positions.endX - positions.startX;
    const moveY = positions.endY - positions.startY;
    const actualX = keys[1].s[0] - keys[0].s[0];
    const actualY = keys[1].s[1] - keys[0].s[1];
    assert.ok(
        Math.abs(actualX - moveX * eased) <= 0.5 && Math.abs(actualY - moveY * eased) <= 0.5,
        `${region.layer} end pose moves (${actualX}, ${actualY}), expected (${moveX * eased}, ${moveY * eased})`,
    );
}

/** Asserts one band's Motion instance exports p/r/s as Bézier curves rather than hold keys.
 * @param animation Lottie JSON document.
 * @param region Fixture region flagged `transformCurve`.
 */
export function assertMotionTransformCurve(animation, region) {
    const layer = animation.layers.find(({ refId }) => refId === "comp_tween_motion_curve");
    assert.ok(layer, `${region.layer} exports a tween_motion_curve precomp layer`);
    for (const property of ["p", "r", "s"]) {
        const keys = layer.ks[property].k;
        assert.ok(
            keys.some(({ o, i }) => o && i),
            `${region.layer} ${property} keeps Bézier handles (the curve path, not the hold-key bake)`,
        );
        // The fixture authors three Motion keys per channel, so a per-segment curve proves the
        // multi-key path rather than a single two-key ease.
        assert.equal(keys.length, 3, `${region.layer} ${property} keeps one key per Motion key`);
    }
    // The pivot is the box's (20,10) Motion transform point in the shifted asset.
    assert.deepEqual(layer.ks.a.k, [20, 10, 0]);
}

/** Renders the exported tween animation and compares each frame with Animate's own PNG within ticket tolerance.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param animateFrames Animate reference PNG paths, one per tween frame.
 * @param tweenDir Tween evidence directory.
 * @param logPath Shared smoke log path.
 * @param regions Layer bands to compare.
 * @param clippedRotation Whether rotated shapes overflow their bands, which makes a clipped band unusable for rotation.
 * @returns Per-frame, per-region measurements.
 */
async function compareTweenRender(
    animation,
    playerBytes,
    browserPath,
    animateFrames,
    tweenDir,
    logPath,
    regions,
    clippedRotation,
) {
    await mkdir(join(tweenDir, "lottie-png"), { recursive: true });
    return withLottiePlayer(animation, playerBytes, browserPath, async (page) => {
        const records = [];
        for (let frame = 0; frame < TWEEN_FRAME_COUNT; frame++) {
            const rendered = await renderLottieFrame(page, frame);
            await writeFile(
                join(tweenDir, "lottie-png", `frame-${String(frame).padStart(2, "0")}.png`),
                PNG.sync.write(rendered),
            );
            const expected = PNG.sync.read(await readFile(animateFrames[frame]));
            for (const region of regions) {
                const { top, bottom } = region;
                const record = buildTweenRecord(
                    frame,
                    region,
                    measureInk(expected, top, Math.min(bottom, expected.height)),
                    measureInk(rendered, top, Math.min(bottom, rendered.height)),
                );
                records.push(record);
                if (region.reason !== "motion-not-supported") {
                    await appendFile(logPath, `${JSON.stringify({ event: "tween-comparison", ...record })}\n`);
                }
            }
        }
        assertTweenComparison(records, regions, clippedRotation);
        return records;
    });
}

/** Runs the tween fixtures and compares Animate and Lottie frames.
 * @param options Tween fixture runner settings.
 * @param options.pathURI Exact disposable FLA URI.
 * @param options.tweenDir Directory for tween evidence.
 * @param options.logPath Shared smoke log path.
 * @param options.stage Stage dimensions and frame rate.
 * @param options.fixture Layer layout, specs and expectations for this document.
 * @param options.browserMetadata Pinned player bytes and browser path.
 * @param options.runValue Fixture JSFL runner.
 * @param options.runExportLottie Lottie tool handler.
 * @param options.requireToolSuccess MCP success assertion.
 * @param options.toolMessage MCP text reader.
 * @param options.captureAnimateFrames Animate PNG capture helper.
 */
export async function runTweenComparison({
    pathURI,
    tweenDir,
    logPath,
    stage,
    fixture,
    browserMetadata,
    runValue,
    runExportLottie,
    requireToolSuccess,
    toolMessage,
    captureAnimateFrames,
}) {
    const tempBefore = new Set(await readdir(await realpath(tmpdir())));
    const tweenReadback = await createTweenFixture(runValue, pathURI, stage, fixture);
    await writeFile(join(tweenDir, "tween-readback.tsv"), `${tweenReadback}\n`);
    assertTweenReadback(tweenReadback, fixture);
    const modifiedState = (await readLottieDocumentState(runValue, pathURI)).split("\t");
    assert.equal(modifiedState[1], "true", "the new tween fixture has unsaved edits");
    const exportArgs = { outputDir: join(tweenDir, "lottie"), endFrame: TWEEN_FRAME_COUNT };
    // Only a document with tweens needs the disposable copy, so only that document is refused unsaved.
    const authorsSpan = authorsTween(fixture);
    if (authorsSpan) {
        const refused = await runExportLottie(exportArgs);
        assert.equal(refused?.isError, true, "export_lottie refuses a tween span with unsaved edits");
        assert.match(toolMessage(refused), /unsaved edits.*save and run again/i);
    }
    await saveTweenDocument(runValue, pathURI);
    const stateBefore = await readLottieDocumentState(runValue, pathURI);
    // A fixture that claims to exercise locks and a selection must prove it in the state the
    // comparison reads, or both sides would agree on an empty signature.
    if (fixture.motionBounds) {
        assertMotionBoundsFixtureState(stateBefore);
    }
    const tweenExport = requireToolSuccess(
        await runExportLottie(exportArgs),
        "export_lottie tween fixtures via execute_write",
    );
    assertTweenDiagnostics(tweenExport, fixture.regions);
    // The export must leave the original untouched, including its isModified flag. Do not save it
    // here: a save would hide a broken invariant (and returns false on an already clean document).
    await assertTweenDocumentUnchanged(runValue, pathURI, stateBefore);
    const leftovers = (await readdir(await realpath(tmpdir()))).filter(
        (name) => name.startsWith("lottie-export-") && !tempBefore.has(name),
    );
    assert.deepEqual(leftovers, [], "the disposable copy is deleted from the OS temp folder");
    const tweenAnimation = JSON.parse(await readFile(tweenExport.path, "utf8"));
    if (fixture.expectLayers !== undefined) {
        // Color-effect bands are omitted; a band whose terminal keyframe is plain still exports that frame.
        assert.equal(tweenAnimation.layers.length, fixture.expectLayers, "exported root layer count");
        assert.deepEqual(tweenAnimation.assets ?? [], [], "color-effect bands export no precomp asset");
    }
    if (fixture.sharedPrecomp) {
        const { asset, instances } = fixture.sharedPrecomp;
        assert.equal(
            tweenAnimation.assets.filter(({ id }) => id === asset).length,
            1,
            `one shared precomp asset ${asset}`,
        );
        assert.equal(
            tweenAnimation.layers.filter(({ refId }) => refId === asset).length,
            instances,
            `${instances} instances reference ${asset}`,
        );
    }
    if (fixture.motionBounds) {
        const { asset } = fixture.motionBounds;
        const precomp = tweenAnimation.assets.find(({ id }) => id === asset);
        assert.ok(precomp, `precomp asset ${asset} covers the nested Motion`);
        // The sampled Motion ends about 50 px left of the symbol origin while the span-start element
        // matrix stays positive, so a viewport built from that matrix keeps the stage width and clips
        // the late frames; the sampled hull widens it and the instance anchor takes the same shift.
        assert.ok(precomp.w > stage.width + 40, `${asset} viewport widened by the sampled negative extent`);
        assert.ok(tweenAnimation.layers[0].ks.a.k[0] > 40, "the instance anchor compensates the viewport widening");
    }
    // A multi-frame Graphic tween emits one clipped row per authoring keyframe in the same slot.
    for (const { asset, runs } of fixture.instanceRuns ?? []) {
        assert.equal(
            tweenAnimation.assets.filter(({ id }) => id === asset).length,
            1,
            `one precomp asset ${asset} for the instance runs`,
        );
        assert.equal(
            tweenAnimation.layers.filter(({ refId }) => refId === asset).length,
            runs,
            `${runs} instance runs reference ${asset}`,
        );
    }
    const sizeBytes = Buffer.byteLength(JSON.stringify(tweenAnimation));
    await writeFile(join(tweenDir, "size.json"), `${JSON.stringify({ bytes: sizeBytes }, null, 2)}\n`);
    await appendFile(logPath, `${JSON.stringify({ event: "tween-size", bytes: sizeBytes })}\n`);
    if (fixture.sizeLayers) {
        /**
         * Measures one exported layer's JSON bytes plus the assets it references.
         * @param layer Exported root layer.
         * @returns Serialized byte count.
         */
        const layerBytes = (layer) =>
            Buffer.byteLength(
                JSON.stringify({
                    layers: [layer],
                    assets: tweenAnimation.assets.filter(({ id }) => layer.refId === id),
                }),
            );
        const pairs = fixture.sizeLayers.map(({ group, baked }) => {
            const groupLayer = tweenAnimation.layers.find(({ nm }) => nm === group);
            const bakedLayer = tweenAnimation.layers.find(({ nm }) => nm === baked);
            assert.ok(
                groupLayer && bakedLayer && groupLayer !== bakedLayer,
                `size pair ${group}/${baked} needs two exported layers`,
            );
            const groupBytes = layerBytes(groupLayer),
                bakedBytes = layerBytes(bakedLayer);
            assert.ok(
                groupBytes < bakedBytes,
                `size pair ${group}/${baked}: grouped ${groupBytes} B is not below baked ${bakedBytes} B`,
            );
            return { group, baked, groupBytes, bakedBytes };
        });
        await writeFile(join(tweenDir, "size-layers.json"), `${JSON.stringify(pairs, null, 2)}\n`);
        await appendFile(logPath, `${JSON.stringify({ event: "tween-size-layers", pairs })}\n`);
    }
    assertGroupRotations(tweenAnimation, fixture.groupRotations);
    const alphaCurveRegion = fixture.regions.find(({ alphaCurve }) => alphaCurve);
    if (alphaCurveRegion) {
        assertAlphaCurve(tweenAnimation, alphaCurveRegion);
    }
    const alphaHoldRegions = fixture.regions.filter(({ alphaHoldKeys }) => alphaHoldKeys);
    if (alphaHoldRegions.length > 0) {
        assertAlphaHoldKeys(tweenAnimation, alphaHoldRegions);
    }
    for (const region of fixture.regions.filter(({ endSwapMoveCurve }) => endSwapMoveCurve)) {
        assertEndSwapMoveCurve(tweenAnimation, region, readMovePositions(tweenReadback, region.layer));
    }
    const transformCurveRegion = fixture.regions.find(({ transformCurve }) => transformCurve);
    if (transformCurveRegion) {
        assertMotionTransformCurve(tweenAnimation, transformCurveRegion);
    }
    const compactRegion = fixture.regions.find(({ compactPath }) => compactPath);
    if (compactRegion) {
        assertCompactPath(tweenAnimation, compactRegion);
    }
    await writeFile(join(tweenDir, "animation.json"), `${JSON.stringify(tweenAnimation, null, 2)}\n`);
    const tweenAnimateFrames = await captureAnimateFrames(pathURI, TWEEN_FRAME_COUNT, join(tweenDir, "animate-png"));
    const tweenComparison = await compareTweenRender(
        tweenAnimation,
        browserMetadata.playerBytes,
        browserMetadata.browserPath,
        tweenAnimateFrames,
        tweenDir,
        logPath,
        fixture.regions,
        fixture.clippedRotation,
    );
    await writeFile(join(tweenDir, "tween-comparison.json"), `${JSON.stringify(tweenComparison, null, 2)}\n`);
}
