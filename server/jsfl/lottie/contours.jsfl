/**
 * Tells whether a shape matrix is a pure translation (the only DOMShape matrix the live
 * auto-created Graphic evidence covers).
 * @param matrix Animate DOMShape matrix.
 * @returns True for a finite translation with an identity linear part.
 */
function isTranslationMatrix(matrix) {
    if (!matrix) return true;
    var names = ["a", "b", "c", "d", "tx", "ty"];
    for (var index = 0; index < names.length; index++) {
        if (!isFinite(matrix[names[index]])) return false;
    }
    return Math.abs(matrix.a - 1) <= 1e-6 && Math.abs(matrix.b) <= 1e-6 &&
        Math.abs(matrix.c) <= 1e-6 && Math.abs(matrix.d - 1) <= 1e-6;
}

/**
 * Reads normalized stroke metadata from one edge.
 * @param edgeInfo Animate edge.
 * @returns Stroke metadata, or null when the edge has no stroke.
 */
function readEdgeStroke(edgeInfo) {
    var currentStroke = edgeInfo.stroke;
    if (!currentStroke || currentStroke.style === "noStroke") {
        return null;
    }
    var thickness = Number(currentStroke.thickness);
    var miterLimit = Number(currentStroke.miterLimit);
    // Animate keeps a gradient stroke's `style` at "solid" and carries the real paint in
    // `shapeFill`; exporting only `color` would paint the solid fallback. A solid stroke's shapeFill
    // reads "solid", so only a different non-empty style reclassifies the stroke.
    var style = String(currentStroke.style);
    var shapeFill = currentStroke.shapeFill;
    var shapeFillStyle = shapeFill && shapeFill.style !== undefined ? String(shapeFill.style) : "";
    if (shapeFillStyle && shapeFillStyle !== "solid" && shapeFillStyle !== "noFill") {
        style = shapeFillStyle;
    }
    return {
        style: style,
        color: String(currentStroke.color).toLowerCase(),
        thickness: thickness,
        thicknessText: String(thickness),
        capType: String(currentStroke.capType),
        joinType: String(currentStroke.joinType),
        miterLimit: miterLimit,
        miterLimitText: String(miterLimit),
        alpha: currentStroke.alpha,
        alphaText: String(currentStroke.alpha)
    };
}

/**
 * Validates edge stroke coverage, uniformity and supported metadata.
 * @param edgeStrokes Stroke metadata read from contour half-edges.
 * @param edgeCount Number of traversed half-edges.
 * @returns The shared stroke, or an unsupported kind.
 */
function readUniformStroke(edgeStrokes, edgeCount) {
    if (!edgeStrokes.length) {
        return { stroke: null };
    }
    if (edgeStrokes.length !== edgeCount) {
        return { kind: "mixed-stroke" };
    }
    var firstStroke = edgeStrokes[0];
    for (var strokeIndex = 1; strokeIndex < edgeStrokes.length; strokeIndex++) {
        var comparedStroke = edgeStrokes[strokeIndex];
        if (
            firstStroke.style !== comparedStroke.style ||
            firstStroke.color !== comparedStroke.color ||
            firstStroke.thicknessText !== comparedStroke.thicknessText ||
            firstStroke.capType !== comparedStroke.capType ||
            firstStroke.joinType !== comparedStroke.joinType ||
            firstStroke.miterLimitText !== comparedStroke.miterLimitText ||
            firstStroke.alphaText !== comparedStroke.alphaText
        ) {
            return { kind: "mixed-stroke" };
        }
    }
    if (firstStroke.style !== "solid") {
        return { kind: "non-solid-stroke" };
    }
    if (firstStroke.alpha !== undefined && Number(firstStroke.alpha) !== 100 && Number(firstStroke.alpha) !== 1) {
        return { kind: "non-opaque-stroke" };
    }
    if (
        !isFinite(firstStroke.thickness) ||
        firstStroke.thickness <= 0 ||
        (firstStroke.capType !== "none" && firstStroke.capType !== "round" && firstStroke.capType !== "square") ||
        (firstStroke.joinType !== "miter" && firstStroke.joinType !== "round" && firstStroke.joinType !== "bevel") ||
        !isFinite(firstStroke.miterLimit) ||
        firstStroke.miterLimit <= 0
    ) {
        return { kind: "non-solid-stroke" };
    }
    return {
        stroke: {
            color: firstStroke.color,
            thickness: firstStroke.thickness,
            capType: firstStroke.capType,
            joinType: firstStroke.joinType,
            miterLimit: firstStroke.miterLimit
        }
    };
}

/**
 * Transforms one parsed contour (or compound paths) by an Animate shape matrix in place.
 * @param rectangle Parsed rectangle/paths record from readRectangle.
 * @param matrix Animate DOMShape matrix, or null for identity.
 * @returns True when the matrix is finite and the points were transformed.
 */
function transformContourMatrix(rectangle, matrix) {
    if (!matrix) return true;
    var values = [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty];
    for (var valueIndex = 0; valueIndex < values.length; valueIndex++) {
        if (!isFinite(values[valueIndex])) return false;
    }
    var paths = rectangle.paths || [rectangle];
    for (var pathIndex = 0; pathIndex < paths.length; pathIndex++) {
        for (var pointIndex = 0; pointIndex < paths[pathIndex].points.length; pointIndex++) {
            var point = paths[pathIndex].points[pointIndex];
            var x = point[0], y = point[1];
            point[0] = matrix.a * x + matrix.c * y + matrix.tx;
            point[1] = matrix.b * x + matrix.d * y + matrix.ty;
            for (var coordinate = 2; coordinate < point.length; coordinate += 2) {
                var controlX = point[coordinate], controlY = point[coordinate + 1];
                point[coordinate] = matrix.a * controlX + matrix.c * controlY + matrix.tx;
                point[coordinate + 1] = matrix.b * controlX + matrix.d * controlY + matrix.ty;
            }
        }
    }
    return true;
}

/**
 * Reconstructs open contours as chains split at branch vertices.
 * @param contours Animate open contours.
 * @returns Extracted paths or an unsupported kind.
 */
function readOpenContours(contours) {
    var edges = [];
    var edgeIndexes = {};
    var vertices = {};
    var edgeStrokes = [];
    var halfEdgeCount = 0;
    for (var contourIndex = 0; contourIndex < contours.length; contourIndex++) {
        var contour = contours[contourIndex];
        var halfEdge;
        try {
            halfEdge = contour.getHalfEdge();
        } catch (error) {
            return { kind: "open-contour" };
        }
        if (!halfEdge || typeof halfEdge.getNext !== "function" || typeof halfEdge.getVertex !== "function") {
            return { kind: "open-contour" };
        }
        var firstId = halfEdge.id;
        var currentId = null;
        var guard = 0;
        while (String(currentId) !== String(firstId)) {
            var info;
            var vertex;
            try {
                info = halfEdge.getEdge();
                vertex = halfEdge.getVertex();
            } catch (error) {
                return { kind: "open-contour" };
            }
            if (!info || info.id === undefined || !vertex || !isFinite(vertex.x) || !isFinite(vertex.y)) {
                return { kind: "open-contour" };
            }
            var start;
            var control;
            var end;
            try {
                start = info.getControl(0);
                control = info.getControl(1);
                end = info.getControl(2);
            } catch (error) {
                return { kind: info.isLine === 0 ? "curve" : "open-contour" };
            }
            if (
                !start || !control || !end ||
                !isFinite(start.x) || !isFinite(start.y) ||
                !isFinite(control.x) || !isFinite(control.y) ||
                !isFinite(end.x) || !isFinite(end.y)
            ) {
                return { kind: info.isLine === 0 ? "curve" : "open-contour" };
            }
            var a = [Number(start.x), Number(start.y)];
            var b = [Number(end.x), Number(end.y)];
            var c = [Number(control.x), Number(control.y)];
            var curved = info.isLine === 0;
            var keyA = "$" + a[0] + "," + a[1];
            var keyB = "$" + b[0] + "," + b[1];
            var vertexKey = "$" + Number(vertex.x) + "," + Number(vertex.y);
            if (vertexKey !== keyA && vertexKey !== keyB) {
                return { kind: curved ? "curve" : "open-contour" };
            }
            vertices[keyA] = a;
            vertices[keyB] = b;
            var edgeKey = "$" + info.id;
            var edgeIndex = edgeIndexes[edgeKey];
            if (edgeIndex === undefined) {
                edgeIndex = edges.length;
                edgeIndexes[edgeKey] = edgeIndex;
                edges.push({
                    a: a,
                    b: b,
                    keyA: keyA,
                    keyB: keyB,
                    control: c,
                    curved: curved,
                    seenA: false,
                    seenB: false,
                    halfEdges: 0
                });
            }
            var graphEdge = edges[edgeIndex];
            if (
                graphEdge.curved !== curved ||
                !((graphEdge.keyA === keyA && graphEdge.keyB === keyB) ||
                    (graphEdge.keyA === keyB && graphEdge.keyB === keyA)) ||
                (curved && (graphEdge.control[0] !== c[0] || graphEdge.control[1] !== c[1]))
            ) {
                return { kind: curved || graphEdge.curved ? "curve" : "open-contour" };
            }
            if (vertexKey === graphEdge.keyA) {
                graphEdge.seenA = true;
            } else {
                graphEdge.seenB = true;
            }
            graphEdge.halfEdges++;
            halfEdgeCount++;
            var edgeStroke = readEdgeStroke(info);
            if (edgeStroke) {
                edgeStrokes.push(edgeStroke);
            }
            try {
                halfEdge = halfEdge.getNext();
            } catch (error) {
                return { kind: "open-contour" };
            }
            currentId = halfEdge && halfEdge.id;
            if (!halfEdge || currentId === undefined || ++guard > 4096) {
                return { kind: guard > 4096 ? "too-many-edges" : "open-contour" };
            }
        }
    }
    var vertexCount = 0;
    for (var vertexKey in vertices) {
        if (vertices.hasOwnProperty(vertexKey)) {
            vertexCount++;
        }
    }
    if (edges.length + contours.length !== vertexCount) {
        return { kind: "open-contour" };
    }
    for (var edgeCheck = 0; edgeCheck < edges.length; edgeCheck++) {
        if (!edges[edgeCheck].seenA || !edges[edgeCheck].seenB || edges[edgeCheck].halfEdges !== 2) {
            return { kind: edges[edgeCheck].curved ? "curve" : "open-contour" };
        }
    }
    var strokeResult = readUniformStroke(edgeStrokes, halfEdgeCount);
    if (strokeResult.kind) {
        return { kind: strokeResult.kind };
    }
    if (!strokeResult.stroke) {
        return { skip: true };
    }
    var stroke = strokeResult.stroke;
    var adjacency = {};
    for (var edgeIndex = 0; edgeIndex < edges.length; edgeIndex++) {
        var item = edges[edgeIndex];
        (adjacency[item.keyA] || (adjacency[item.keyA] = [])).push(edgeIndex);
        (adjacency[item.keyB] || (adjacency[item.keyB] = [])).push(edgeIndex);
    }
    var visited = {};
    var paths = [];
    for (var branchVertexKey in adjacency) {
        if (!adjacency.hasOwnProperty(branchVertexKey) || adjacency[branchVertexKey].length === 2) {
            continue;
        }
        for (var branchEdgeIndex = 0; branchEdgeIndex < adjacency[branchVertexKey].length; branchEdgeIndex++) {
            var chain = [];
            var fromKey = branchVertexKey;
            var nextEdgeIndex = adjacency[branchVertexKey][branchEdgeIndex];
            while (!visited["$" + nextEdgeIndex]) {
                visited["$" + nextEdgeIndex] = true;
                var chainEdge = edges[nextEdgeIndex];
                var toKey = chainEdge.keyA === fromKey ? chainEdge.keyB : chainEdge.keyA;
                chain.push({ edge: chainEdge, from: fromKey, to: toKey });
                fromKey = toKey;
                if (adjacency[fromKey].length !== 2) {
                    break;
                }
                var pair = adjacency[fromKey];
                nextEdgeIndex = pair[0] === nextEdgeIndex ? pair[1] : pair[0];
            }
            if (chain.length) {
                var startPoint = vertices[chain[0].from];
                var points = [[startPoint[0], startPoint[1], startPoint[0], startPoint[1], startPoint[0], startPoint[1]]];
                for (var chainIndex = 0; chainIndex < chain.length; chainIndex++) {
                    var segment = chain[chainIndex];
                    var segmentEdge = segment.edge;
                    var endPoint = vertices[segment.to];
                    var segmentControl = segmentEdge.curved ? segmentEdge.control : points[points.length - 1];
                    points[points.length - 1][4] = segmentControl[0];
                    points[points.length - 1][5] = segmentControl[1];
                    points.push([
                        endPoint[0], endPoint[1],
                        segmentEdge.curved ? segmentEdge.control[0] : endPoint[0],
                        segmentEdge.curved ? segmentEdge.control[1] : endPoint[1],
                        endPoint[0], endPoint[1]
                    ]);
                }
                paths.push({ fill: "", stroke: stroke, orientation: "open", closed: false, points: points });
            }
        }
    }
    for (var cycleEdge = 0; cycleEdge < edges.length; cycleEdge++) {
        if (!visited["$" + cycleEdge]) {
            return { kind: "open-contour" };
        }
    }
    return { paths: paths };
}

/**
 * Normalizes one Animate gradient stop color to `#RRGGBB` or `#RRGGBBAA`.
 * Numeric values above 24 bits are refused: their channel order is not established, so a
 * wrong color would be worse than the diagnostic.
 * @param value Stop color from `fill.colorArray`.
 * @returns Normalized color, or null when unsupported.
 */
function gradientColorText(value) {
    var text;
    if (typeof value === "number") {
        if (!isFinite(value) || value < 0 || value > 16777215) return null;
        text = Math.floor(value).toString(16);
        while (text.length < 6) text = "0" + text;
        return "#" + text.toUpperCase();
    }
    var match = /^\s*(?:#|0x)?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?\s*$/.exec(String(value));
    if (!match) return null;
    return "#" + match[1].toUpperCase() + (match[2] ? match[2].toUpperCase() : "");
}

/**
 * Reads a gradient stop's alpha byte from its normalized `#RRGGBB`/`#RRGGBBAA` text.
 * @param colorText Normalized stop color.
 * @returns Alpha byte, 255 when the color carries no alpha suffix.
 */
function gradientColorAlpha(colorText) {
    return colorText.length === 9 ? parseInt(colorText.substring(7, 9), 16) : 255;
}

/**
 * Reads the static part of a gradient fill that Lottie can express directly.
 * Only a shear-free matrix, sRGB interpolation, zero focus and `Extend` or linear `Repeat`/`Reflect`
 * overflow are supported; everything else keeps the existing `non-solid-fill` diagnostic instead
 * of a wrong color ramp. A repeated or reflected gradient is only taken from a straight rectangle:
 * `Repeat` needs two opaque stops at 0 and 255, and `Reflect` the same or three opaque stops at 0,
 * an intermediate position and 255. The two-stop scope matches the real-Animate exporter probes;
 * the axis-aligned isotropic three-period `Reflect` clip output also has a real-Animate exporter
 * probe (`verification-runs/reflect-clip-3stop-live-20261126T020456Z/`, 19/19 checks), and a
 * 30-degree rotated and an axis-aligned non-uniform gradient pass the same rectangular criterion
 * (`verification-runs/reflect-clip-3stop-live-edges-20261126T035541Z-final4/`); a rotated/scaled
 * nested symbol differs only at its 1px anti-aliased boundary, which a solid nested control
 * reproduces, so that residual is on the Animate raster side rather than this clip; a raw
 * rotated/scaled solid rectangle without symbol or precomp shows the same boundary difference
 * (`verification-runs/reflect-clip-3stop-direct-shape-20261126T132946Z/`). A tiny
 * non-zero rotation (measured 0.4871 degrees) also passed a direct-shape real-Animate SVG check.
 * A 180-degree rotation, a 0.085965-degree rotation and a three-frame position animation also
 * passed direct-shape checks; a nested 0.500061-degree instance authored by assigning
 * `instance.matrix` directly passes the case region and exceeds the full-stage criterion only on
 * its 1px anti-aliased boundary.
 * A 13-frame rotation/scale/position tween on a Graphic and a MovieClip instance differs only
 * within 1.5px of the outline
 * (`verification-runs/reflect-clip-3stop-long-rotscale-graphic-20261126T140500Z/`,
 * `verification-runs/reflect-clip-3stop-long-rotscale-mc-20261126T140500Z/`).
 * A static MovieClip in a MovieClip differs only at the outline too
 * (`verification-runs/reflect-clip-3stop-mc-in-mc-20261126T134928Z/`).
 * unverified: other motions, other players, Canvas documents, independently animated nested playheads.
 * @param fill Animate contour fill.
 * @returns `{ gradient }` when supported, or `{ kind: "non-solid-fill" }`.
 */
function readGradientFill(fill) {
    var style = fill ? String(fill.style) : "";
    var type = style === "linearGradient" ? 1 : style === "radialGradient" ? 2 : 0;
    if (!type) return { kind: "non-solid-fill" };
    if (!(fill.linearRGB === false || String(fill.linearRGB) === "false")) return { kind: "non-solid-fill" };
    var overflowText = String(fill.overflow);
    if (overflowText !== "Extend" && overflowText !== "Repeat" && overflowText !== "Reflect") {
        return { kind: "non-solid-fill" };
    }
    var overflow = overflowText === "Extend" ? "extend" : (overflowText === "Repeat" ? "repeat" : "reflect");
    if (Number(fill.focalPoint) !== 0) return { kind: "non-solid-fill" };
    var matrix = fill.matrix;
    if (!matrix) return { kind: "non-solid-fill" };
    var a = Number(matrix.a), b = Number(matrix.b), c = Number(matrix.c), d = Number(matrix.d);
    var tx = Number(matrix.tx), ty = Number(matrix.ty);
    if (!isFinite(a) || !isFinite(b) || !isFinite(c) || !isFinite(d) || !isFinite(tx) || !isFinite(ty)) {
        return { kind: "non-solid-fill" };
    }
    var scaleX = Math.sqrt(a * a + b * b);
    var scaleY = Math.sqrt(c * c + d * d);
    var determinant = a * d - b * c;
    if (!(scaleX > 0) || !(scaleY > 0) || !isFinite(determinant) ||
        determinant <= 1e-9 * scaleX * scaleY) {
        return { kind: "non-solid-fill" };
    }
    // A Lottie group transform has no shear channel; 1e-3 relative matches properties.ts.
    if (Math.abs(a * c + b * d) > 1e-3 * scaleX * scaleY) return { kind: "non-solid-fill" };
    var colors = fill.colorArray;
    var positions = fill.posArray;
    if (!colors || !positions || !colors.length || colors.length !== positions.length) {
        return { kind: "non-solid-fill" };
    }
    if (colors.length < 2 || colors.length > 15) return { kind: "non-solid-fill" };
    var colorTexts = [];
    var positionValues = [];
    var previousPosition = -1;
    for (var stopIndex = 0; stopIndex < colors.length; stopIndex++) {
        var colorText = gradientColorText(colors[stopIndex]);
        var position = Number(positions[stopIndex]);
        if (!colorText || !isFinite(position) || position < 0 || position > 255 || position < previousPosition) {
            return { kind: "non-solid-fill" };
        }
        previousPosition = position;
        colorTexts.push(colorText);
        positionValues.push(position);
    }
    if (overflow !== "extend") {
        var scopeStops = colorTexts.length;
        var supportedStopCount = overflow === "repeat" ? scopeStops === 2 : (scopeStops === 2 || scopeStops === 3);
        if (
            type !== 1 || !supportedStopCount ||
            positionValues[0] !== 0 || positionValues[scopeStops - 1] !== 255 ||
            (scopeStops === 3 && !(positionValues[1] > 0 && positionValues[1] < 255))
        ) {
            return { kind: "non-solid-fill" };
        }
        for (var alphaIndex = 0; alphaIndex < scopeStops; alphaIndex++) {
            if (gradientColorAlpha(colorTexts[alphaIndex]) !== 255) {
                return { kind: "non-solid-fill" };
            }
        }
    }
    return {
        gradient: {
            type: type,
            colors: colorTexts,
            positions: positionValues,
            overflow: overflow,
            matrix: { a: a, b: b, c: c, d: d, tx: tx, ty: ty }
        }
    };
}

/**
 * Encodes a gradient fill for the S row's fill field.
 * @param gradient Gradient read by readGradientFill.
 * @returns `gf,<1|2>,<colors>,<positions>,<a>;<b>;<c>;<d>;<tx>;<ty>,<extend|repeat|reflect>`.
 */
function gradientWireText(gradient) {
    var matrix = gradient.matrix;
    return "gf," + gradient.type + "," + gradient.colors.join(";") + "," + gradient.positions.join(";") + "," +
        [matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty].join(";") + "," + gradient.overflow;
}

/**
 * Extracts one contour with an optional fill and uniform solid stroke.
 * @param shape Raw Animate shape.
 * @param allowPolygon Whether a straight contour may have any vertex count from 3 up and skip the
 *     axis-aligned rectangle check (a Shape-tweened mask's intermediate contour).
 * @returns Extracted fill/stroke/orientation/points, plus a diagnostic when an ignored interior
 *   fill was dropped, or an unsupported kind.
 */
function readRectangle(shape, allowPolygon) {
    var contours = shape.contours;
    if (!contours || !contours.length) {
        return { kind: "open-contour" };
    }
    var allOpen = true;
    for (var openIndex = 0; openIndex < contours.length; openIndex++) {
        if (contours[openIndex].interior) {
            allOpen = false;
            break;
        }
    }
    if (allOpen) {
        return readOpenContours(contours);
    }
    var contour = null;
    var solidInteriorCount = 0;
    var gradientInteriorContours = [];
    var interiorNoFillContours = [];
    var unsupportedFill = false;
    for (var contourIndex = 0; contourIndex < contours.length; contourIndex++) {
        var candidate = contours[contourIndex];
        if (!candidate.interior) {
            continue;
        }
        var candidateStyle = candidate.fill ? String(candidate.fill.style) : "";
        if (candidateStyle === "solid") {
            contour = candidate;
            solidInteriorCount++;
        } else if (candidateStyle === "noFill") {
            interiorNoFillContours.push(candidate);
        } else if (candidateStyle === "linearGradient" || candidateStyle === "radialGradient") {
            gradientInteriorContours.push(candidate);
        } else if (candidate.fill) {
            // A bitmap or other fill has no Lottie item; a supported solid contour still exports,
            // but the dropped fill must be reported instead of disappearing silently.
            unsupportedFill = true;
        }
    }
    if ((solidInteriorCount || gradientInteriorContours.length) && interiorNoFillContours.length) {
        return { kind: "hole" };
    }
    if (solidInteriorCount > 1) {
        return { kind: "multiple-contours" };
    }
    if (!solidInteriorCount && gradientInteriorContours.length > 1) {
        return { kind: "multiple-contours" };
    }
    if (!solidInteriorCount && !gradientInteriorContours.length && interiorNoFillContours.length > 1) {
        return { kind: "multiple-contours" };
    }
    if (!solidInteriorCount && gradientInteriorContours.length && unsupportedFill) {
        return { kind: "non-solid-fill" };
    }
    if (!solidInteriorCount) {
        if (gradientInteriorContours.length === 1) {
            // A lone gradient becomes the shape's fill; readGradientFill below decides support.
            contour = gradientInteriorContours[0];
        } else if (interiorNoFillContours.length === 1) {
            contour = interiorNoFillContours[0];
        }
    } else if (gradientInteriorContours.length) {
        // Solid keeps its existing output; the gradient beside it is dropped and reported.
        unsupportedFill = true;
    }
    if (!contour) {
        return { kind: "non-solid-fill" };
    }
    return readClosedContour(contour, allowPolygon, unsupportedFill ? "non-solid-fill" : undefined, false);
}

/**
 * Reads one closed interior contour with its fill, uniform stroke and point list.
 * @param contour Animate interior contour.
 * @param allowPolygon Whether a straight contour may have any vertex count from 3 up.
 * @param diagnosticText Diagnostic an ignored interior fill adds to the record, or undefined.
 * @param allowEmptyFill Whether a contour without fill or stroke is still read (a no-fill mask hole).
 * @returns The contour record, a skip, or an unsupported kind.
 */
function readClosedContour(contour, allowPolygon, diagnosticText, allowEmptyFill) {
    var orientation = Number(contour.orientation);
    var edge;
    try {
        edge = contour.getHalfEdge();
    } catch (error) {
        return { kind: "open-contour" };
    }
    if (!edge || typeof edge.getVertex !== "function" || typeof edge.getNext !== "function") {
        return { kind: "open-contour" };
    }
    var firstEdgeId = edge.id;
    if (firstEdgeId === undefined) {
        return { kind: "open-contour" };
    }
    var edgeId = null;
    var points = [];
    var curveEnds = [];
    var guard = 0;
    var curved = false;
    var edgeCount = 0;
    var edgeStrokes = [];
    while (String(edgeId) !== String(firstEdgeId)) {
        var edgeInfo;
        try {
            edgeInfo = edge.getEdge();
        } catch (error) {
            return { kind: "open-contour" };
        }
        if (!edgeInfo) {
            return { kind: "open-contour" };
        }
        if (edgeInfo.isLine === 0) {
            curved = true;
        }
        // Real Animate returns a Stroke object even for stroke-less edges; "noStroke" is its empty style.
        edgeCount++;
        var edgeStroke = readEdgeStroke(edgeInfo);
        if (edgeStroke) {
            edgeStrokes.push(edgeStroke);
        }
        var vertex;
        try {
            vertex = edge.getVertex();
        } catch (error) {
            return { kind: "open-contour" };
        }
        if (!vertex || !isFinite(vertex.x) || !isFinite(vertex.y)) {
            return { kind: "non-finite-contour" };
        }
        var point = [Number(vertex.x), Number(vertex.y)];
        if (edgeInfo.isLine === 0) {
            var controlStart;
            var control;
            var controlEnd;
            try {
                controlStart = edgeInfo.getControl(0);
                control = edgeInfo.getControl(1);
                controlEnd = edgeInfo.getControl(2);
            } catch (error) {
                return { kind: "curve" };
            }
            if (
                !controlStart || !control || !controlEnd ||
                !isFinite(controlStart.x) || !isFinite(controlStart.y) ||
                !isFinite(control.x) || !isFinite(control.y) ||
                !isFinite(controlEnd.x) || !isFinite(controlEnd.y)
            ) {
                return { kind: "curve" };
            }
            point.push(Number(control.x), Number(control.y));
            curveEnds.push([
                points.length,
                Number(controlStart.x),
                Number(controlStart.y),
                Number(controlEnd.x),
                Number(controlEnd.y)
            ]);
        }
        points.push(point);
        try {
            edge = edge.getNext();
        } catch (error) {
            return { kind: "open-contour" };
        }
        edgeId = edge && edge.id;
        if (!edge) {
            return { kind: "open-contour" };
        }
        guard++;
        if (guard > 4096) {
            return { kind: "too-many-edges" };
        }
        if (edgeId === undefined) {
            return { kind: "open-contour" };
        }
    }
    if (orientation !== 1 && orientation !== -1) {
        return { kind: "open-contour" };
    }
    if (curved && points.length < 2) {
        return { kind: "curve" };
    }
    for (var curveIndex = 0; curveIndex < curveEnds.length; curveIndex++) {
        var curveEnd = curveEnds[curveIndex];
        var previousPoint = points[(curveEnd[0] + points.length - 1) % points.length];
        if (
            curveEnd[1] !== points[curveEnd[0]][0] ||
            curveEnd[2] !== points[curveEnd[0]][1] ||
            curveEnd[3] !== previousPoint[0] ||
            curveEnd[4] !== previousPoint[1]
        ) {
            return { kind: "curve" };
        }
    }
    var strokeResult = readUniformStroke(edgeStrokes, edgeCount);
    if (strokeResult.kind) {
        return { kind: strokeResult.kind };
    }
    var stroke = strokeResult.stroke;
    var fillColor = contour.fill && contour.fill.style === "solid" ? String(contour.fill.color) : "";
    var gradient = null;
    if (contour.fill && (contour.fill.style === "linearGradient" || contour.fill.style === "radialGradient")) {
        var gradientResult = readGradientFill(contour.fill);
        if (gradientResult.kind) {
            return { kind: gradientResult.kind };
        }
        gradient = gradientResult.gradient;
    }
    // A repeated or reflected gradient's finite stop expansion needs a straight contour to bound
    // its periods.
    if (gradient && gradient.overflow !== "extend" && curved) {
        return { kind: "non-solid-fill" };
    }
    // The ignored fill's diagnostic rides the path as one field.
    if (!allowEmptyFill && !stroke && !fillColor && !gradient) {
        return { skip: true, diagnostic: diagnosticText };
    }
    // The gradient transform would also scale the stroke; a stroke beside a gradient stays unsupported.
    if (gradient && stroke) {
        return { kind: "non-solid-fill" };
    }
    if (!curved && (allowPolygon ? points.length < 3 : points.length !== 4)) {
        return { kind: "curve" };
    }
    if (curved) {
        return { fill: fillColor, gradient: gradient, stroke: stroke, orientation: String(orientation), closed: true,
            points: points, diagnostic: diagnosticText };
    }
    // A Shape-tweened mask's intermediate contour is any straight polygon, not a rectangle.
    if (allowPolygon) {
        return { fill: fillColor, gradient: gradient, stroke: stroke, orientation: String(orientation), closed: true,
            points: points, diagnostic: diagnosticText };
    }
    var minX = points[0][0];
    var maxX = points[0][0];
    var minY = points[0][1];
    var maxY = points[0][1];
    var cornerKeys = {};
    for (var pointIndex = 0; pointIndex < points.length; pointIndex++) {
        minX = Math.min(minX, points[pointIndex][0]);
        maxX = Math.max(maxX, points[pointIndex][0]);
        minY = Math.min(minY, points[pointIndex][1]);
        maxY = Math.max(maxY, points[pointIndex][1]);
        cornerKeys["$" + points[pointIndex][0] + "," + points[pointIndex][1]] = true;
    }
    if (
        maxX <= minX ||
        maxY <= minY ||
        !cornerKeys["$" + minX + "," + minY] ||
        !cornerKeys["$" + maxX + "," + minY] ||
        !cornerKeys["$" + maxX + "," + maxY] ||
        !cornerKeys["$" + minX + "," + maxY]
    ) {
        return { kind: "non-rectangle" };
    }
    return { fill: fillColor, gradient: gradient, stroke: stroke, orientation: String(orientation), closed: true,
        points: points, diagnostic: diagnosticText };
}


/**
 * Reads every solid-filled contour and every no-fill hole of one raw mask shape.
 * A non-interior contour (Animate's outer outline) is ignored; a gradient or other fill rejects the
 * whole shape because a Lottie mask cannot express it. The caller applies the mask bbox rules.
 * @param shape Raw Animate shape.
 * @param allowPolygon Whether a straight contour may have any vertex count from 3 up (Shape span).
 * @returns `{ filled, holes }` contour records, or `{ kind }` when the shape is unsupported.
 */
function readMaskContours(shape, allowPolygon) {
    var contours = shape.contours;
    if (!contours || !contours.length) return { kind: "open-contour" };
    var filled = [], holes = [];
    for (var contourIndex = 0; contourIndex < contours.length; contourIndex++) {
        var contour = contours[contourIndex];
        if (!contour.interior) continue;
        var style = contour.fill ? String(contour.fill.style) : "";
        if (style !== "solid" && style !== "noFill") return { kind: "non-solid-fill" };
        var isHole = style === "noFill";
        var read = readClosedContour(contour, allowPolygon, undefined, isHole);
        if (read.kind) return { kind: read.kind };
        if (read.skip || read.stroke || read.gradient) return { kind: "non-solid-fill" };
        if (isHole) holes.push(read);
        else filled.push(read);
    }
    if (!filled.length) return { kind: "hole" };
    return { filled: filled, holes: holes };
}
