/**
 * Lottie JSON model: the animation structures `convert` emits and the group tolerances it shares with the JSFL.
 * This module holds types and constants only; it imports neither the wire (`protocol`) nor `convert`.
 */

/** Group tolerance in pixels, matching the JSFL's `GROUP_POSITION_TOLERANCE`. */
export const TWEEN_POSITION_TOLERANCE = 0.5;
/** Group scale tolerance as a ratio, matching the JSFL's `GROUP_SCALE_TOLERANCE`. */
export const TWEEN_SCALE_TOLERANCE = 0.01;
/** Group rotation tolerance in degrees, matching the JSFL's `GROUP_ROTATION_TOLERANCE`. */
export const TWEEN_ROTATION_TOLERANCE = 1;

export type LottiePath = { c: boolean; v: [number, number][]; i: number[][]; o: number[][] };
export type LottieKey<T> = {
    t: number;
    s: T;
    e?: T;
    h?: number;
    o?: { x: number; y: number };
    i?: { x: number; y: number };
};
export type LottieValue<T> = { a: number; k: T | LottieKey<T>[] };
/** A layer opacity: static, or hold keys whose values lottie-web reads as one-element arrays. */
export type LottieOpacity = LottieValue<number> | { a: 1; k: { t: number; s: number[]; h?: number }[] };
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
/** A gradient fill: color stops plus optional per-stop opacity, in gradient-local coordinates. */
export type LottieGradientPaint = {
    ty: "gf";
    o: { a: 0; k: number } | { a: 1; k: LottieKey<number[]>[] };
    r: number;
    s: { a: 0; k: number[] };
    e: { a: 0; k: number[] };
    t: 1 | 2;
    g: { p: number; k: { a: 0; k: number[] } };
    nm: string;
    mn: string;
    hd: boolean;
};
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
      }
    | LottieGradientPaint;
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
export type LottieTimeRemap =
    | { a: 0; k: number }
    | { a: 1; k: { t: number; s: number[]; o?: { x: number; y: number }; i?: { x: number; y: number } }[] };
/** One mask shape attached to a layer (Lottie masksProperties entry). */
export type LottieMask = {
    inv: false;
    /** `a` unions a filled contour; `s` subtracts a hole. */
    mode: "a" | "s";
    /** One static contour, or hold keys carrying a Shape-tweened contour per exported frame. */
    pt: { a: 0; k: LottiePath } | { a: 1; k: LottieKey<LottiePath[]>[] };
    o: { a: 0; k: number };
    x: { a: 0; k: number };
    nm: string;
};
export type LottieLayer = {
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
    /** True with `masksProperties` when the layer is clipped by a mask. */
    hasMask?: boolean;
    masksProperties?: LottieMask[];
    w?: number;
    h?: number;
    tm?: LottieTimeRemap;
    ip: number;
    op: number;
    st: number;
    bm: number;
};
