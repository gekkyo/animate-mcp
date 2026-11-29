import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { bundle } from "../../src/runtime/jsfl-bundle.js";

/**
 * Builds one straight gradient rectangle element for a direct readSymbol probe.
 * @param elementMatrix DOMShape matrix.
 * @param elementMatrix.a Matrix a.
 * @param elementMatrix.b Matrix b.
 * @param elementMatrix.c Matrix c.
 * @param elementMatrix.d Matrix d.
 * @param elementMatrix.tx Matrix tx.
 * @param elementMatrix.ty Matrix ty.
 * @param gradientMatrix Gradient matrix.
 * @param gradientMatrix.a Matrix a.
 * @param gradientMatrix.b Matrix b.
 * @param gradientMatrix.c Matrix c.
 * @param gradientMatrix.d Matrix d.
 * @param gradientMatrix.tx Matrix tx.
 * @param gradientMatrix.ty Matrix ty.
 * @returns Fake Animate raw-shape element.
 */
function gradientElement(
    elementMatrix: { a: number; b: number; c: number; d: number; tx: number; ty: number },
    gradientMatrix: { a: number; b: number; c: number; d: number; tx: number; ty: number },
) {
    const points = [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
    ];
    const halfEdges = points.map((point, index) => ({
        id: index + 1,
        getVertex: () => ({ x: point[0], y: point[1] }),
        getNext: () => halfEdges[(index + 1) % halfEdges.length],
        getEdge: () => ({
            id: index + 1,
            isLine: 1,
            stroke: null,
            getControl: () => ({ x: point[0], y: point[1] }),
        }),
    }));
    return {
        elementType: "shape",
        matrix: elementMatrix,
        contours: [
            {
                interior: true,
                orientation: 1,
                fill: {
                    style: "linearGradient",
                    linearRGB: false,
                    overflow: "Extend",
                    focalPoint: 0,
                    colorArray: ["#FF0000FF", "#0000FF"],
                    posArray: [0, 255],
                    matrix: gradientMatrix,
                },
                getHalfEdge: () => halfEdges[0],
            },
        ],
    };
}

test("readSymbol localOnly composes a translated gradient matrix with the inner shape matrix", () => {
    const context = createContext({});
    runInContext(bundle("lottie/extraction"), context);
    const readSymbol = Reflect.get(context, "readSymbol") as (...args: unknown[]) => {
        rectangle: { gradient: { matrix: { a: number; b: number; c: number; d: number; tx: number; ty: number } } };
    }[];
    const item = {
        name: "Inner",
        itemType: "graphic",
        timeline: {
            frameCount: 1,
            currentFrame: 0,
            layers: [
                {
                    name: "InnerLayer",
                    layerType: "normal",
                    frames: [
                        {
                            startFrame: 0,
                            tweenType: "none",
                            elements: [
                                gradientElement(
                                    { a: 1, b: 0, c: 0, d: 1, tx: -10, ty: -10 },
                                    { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
                                ),
                            ],
                        },
                    ],
                },
            ],
        },
    };
    const instance = {
        elementType: "instance",
        instanceType: "symbol",
        symbolType: "graphic",
        loop: "loop",
        firstFrame: 0,
        matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
        libraryItem: item,
    };
    const state = {
        output: [],
        hoistPlan: {},
        motionMatrices: {},
        motionAlphas: {},
        classicAlphas: {},
        movieScriptPlans: {},
        motionCurveFrameKeys: {},
        bakeResults: {},
        enteredSymbolItems: {},
        needsCopy: false,
    };
    const extracted = readSymbol(state, instance, 0, 0, "Layer", null, true, undefined, undefined, 100);
    assert.equal(extracted.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(extracted[0].rectangle.gradient.matrix)), {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        tx: -10,
        ty: -10,
    });
});
