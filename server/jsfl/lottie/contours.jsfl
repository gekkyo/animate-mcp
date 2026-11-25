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
    return {
        style: String(currentStroke.style),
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
 * Extracts one contour with an optional fill and uniform solid stroke.
 * @param shape Raw Animate shape.
 * @returns Extracted fill/stroke/orientation/points, plus a diagnostic when an ignored interior
 *   fill was dropped, or an unsupported kind.
 */
function readRectangle(shape) {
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
    var interiorNoFillContours = [];
    var unsupportedFill = false;
    for (var contourIndex = 0; contourIndex < contours.length; contourIndex++) {
        var candidate = contours[contourIndex];
        if (!candidate.interior) {
            continue;
        }
        if (candidate.fill && candidate.fill.style === "solid") {
            contour = candidate;
            solidInteriorCount++;
        } else if (candidate.fill && candidate.fill.style === "noFill") {
            interiorNoFillContours.push(candidate);
        } else if (candidate.fill) {
            // Gradient fills have no Lottie item here; a supported solid contour still exports, but
            // the dropped fill must be reported instead of disappearing silently.
            unsupportedFill = true;
        }
    }
    if (solidInteriorCount && interiorNoFillContours.length) {
        return { kind: "hole" };
    }
    if (solidInteriorCount > 1) {
        return { kind: "multiple-contours" };
    }
    if (!solidInteriorCount && interiorNoFillContours.length > 1) {
        return { kind: "multiple-contours" };
    }
    if (!solidInteriorCount && interiorNoFillContours.length === 1) {
        contour = interiorNoFillContours[0];
    }
    if (!contour) {
        return { kind: "non-solid-fill" };
    }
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
    // The ignored gradient fill names an existing kind, so one diagnostic field rides the path.
    var diagnostic = unsupportedFill ? "non-solid-fill" : undefined;
    if (!stroke && !fillColor) {
        return { skip: true, diagnostic: diagnostic };
    }
    if (!curved && points.length !== 4) {
        return { kind: "curve" };
    }
    if (curved) {
        return { fill: fillColor, stroke: stroke, orientation: String(orientation), closed: true, points: points,
            diagnostic: diagnostic };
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
    return { fill: fillColor, stroke: stroke, orientation: String(orientation), closed: true, points: points,
        diagnostic: diagnostic };
}
