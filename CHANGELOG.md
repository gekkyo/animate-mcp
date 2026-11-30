# Changelog

## Unreleased

### Added

- `export_lottie` exports Motion (new-style) tweened masks on the stage and inside Graphic/MovieClip definitions: a mask or masked layer holding one single-frame Graphic instance moved by a `motion object` span (translation only, easing included) is sampled per frame on the disposable copy (a mask layer writes no drawable row, so it takes no instance row, flatten or hoist), and the mask plan reads those poses instead of the stale `element.matrix`, gating every frame (terminal keyframe and holds included) to a translation in both scopes. The span takes the copy before the first extraction pass, so a saved document with unsaved edits is refused like a Classic span, while a never-saved document cannot take the copy and omits the pair with `mask`. A Shape span inside a symbol, a rotation or scale Motion/Classic span, a nested or multi-frame instance and a masked MovieClip instance stay omitted with `mask`. The live `mask/motion-tween` fixture covers the symbol scope (two Graphic definitions); a stage-level Motion mask pair and a hold after the span's terminal are VM-tested only (the probe measured one four-frame span with no hold). Probe `verification-runs/mask-tween-probe-rerun7-20261130T034003Z/` (both scopes and both sides over four frames; published Canvas and authoring PNG equal the composed window); VM `server/test/lottie/extraction-masks.test.ts` and `server/test/lottie/extraction-symbol-masks.test.ts` (span lengths 1-3, range edges, rotation/scale omissions, plain-keyframe hold and jump, an unsampled span); live smoke `mask/motion-tween`: `verification-runs/lottie-render-2026-11-30T05-25-15-950Z-73652/mask/motion-tween/` (per-frame mask keys 40, 93.3, 146.65, 200 against the readback endpoints; published Canvas and lottie-web equal on all four frames).
- `export_lottie` exports Classic-tweened masks inside Graphic/MovieClip symbol definitions: a Graphic definition's mask layer may hold one single-frame Graphic instance moved by a Classic tween, and its masked layer may hold one single-frame Graphic instance moved by a Classic tween; an outer stage-level MovieClip definition and a tweened one-frame MovieClip mask instance take the same path but are VM-tested only. The span converts on the disposable copy exactly as on the stage (each span frame becomes its own keyframe still reading `motion`, the terminal keyframe reads `none` with its own pose), the mask window follows the composed instance pose on every frame, and the moving content writes one hold key per frame; span records are keyed by scope, so the stage and every definition keep their own spans. Translation only (Animate's own `createMotionTween` matrix): a rotation or scale span, a Motion (`motion object`) or Shape span there, a nested or multi-frame instance and a masked MovieClip instance stay omitted with `mask`. Probe `verification-runs/mask-tween-probe-rerun7-20261130T034003Z/` (both scopes and both sides over four frames; published Canvas and authoring PNG equal the composed window within 3 px); VM `server/test/lottie/extraction-symbol-masks.test.ts` (scope-keyed spans, terminal hold, lead span, rotation/Motion omissions); live smoke `mask/symbol-tween`: `verification-runs/lottie-render-2026-11-30T04-15-17-796Z-37502/mask/symbol-tween/` (window keys per frame, published Canvas and lottie-web equal on all four frames).
- `export_lottie` exports a one-frame MovieClip instance as a stage mask element: the mask layer may hold a MovieClip whose definition has one frame and the same single raw-shape contour a Graphic mask reads, and the contour is composed with the instance matrix and inner element matrix into the same `K` rows/`masksProperties` (the published window matches the Graphic twin, including rotation/scale; a Classic tween on the mask layer takes the same converted-copy path (`unverified:` the published window follows the tween, but no real-Animate probe has measured the export-side `convertToKeyframes` readback of a MovieClip mask; the export composes each converted frame as for a Graphic). The gate is the mask side only: masked content keeps the Graphic rule, so a MovieClip on the masked layer is still omitted, as are a multi-frame MovieClip/Graphic, a nested definition, a stroke, gradient, hole or several contours, a non-raw-shape definition, and a plain non-tween keyframe that moves the mask. The MovieClip mask must also be visible, filter-free and use the normal blend mode (filters, `visible: false` or another blend mode omit the pair), while its alpha and color effect stay ignored exactly as for a Graphic. A directly written inner `element.matrix` is composed like the Graphic path (the published Canvas movie ignores it; no extra guard exists for Graphic instances). VM: `server/test/lottie/extraction-masks.test.ts`; real-Animate probe: `verification-runs/mask-movieclip-instance-probe-rerun3-20261129T231310Z/`; live smoke `mask/movieclip-instance`: `verification-runs/lottie-render-2026-11-29T23-43-45-907Z-999/mask/movieclip-instance/` (composed quad, masksProperties, published/lottie-web match on the exported frame).
- `export_lottie` exports a static instance as the mask element inside a Graphic/MovieClip definition: a mask layer holding a single-frame Graphic or one-frame MovieClip instance (whose definition holds one raw contour) composes the instance matrix with the inner element matrix in symbol-local coordinates, writing the same `K` rows and `masksProperties` on the shared comp's masked layers (outer Graphic and stage-level MovieClip definitions; a MovieClip below another MovieClip flattens per ADR 0008 while a MovieClip below only Graphics is hoisted and keeps its own comp, VM-covered but `unverified:` live). A Motion or Shape tween on a symbol mask pair, a rotation/scale instance span, a nested instance as the mask content, a multi-frame Graphic/MovieClip, several contours or a hole, a MovieClip with filters/`visible:false`/non-normal blend, and a masked MovieClip instance still omit their pair with `mask`; a Classic translation span on either pair layer is supported by the entry below. VM: `server/test/lottie/extraction-symbol-masks.test.ts`; real-Animate published/authoring probe: `verification-runs/mask-symbol-instance-probe-20261129T235217Z/` (outer Graphic and outer MovieClip windows equal the composed quad within 1 px); live smoke `mask/symbol-instance`: `verification-runs/lottie-render-2026-11-30T02-55-01-168Z-29705/mask/symbol-instance/`.
- `export_lottie` exports static masks inside Graphic/MovieClip symbol definitions: a mask layer with the same unstroked solid contours and interior no-fill holes as the stage subset, directly over one or more static raw-shape masked layers in the definition timeline, writes its `K` rows inside that symbol's `A` section in symbol-local frames, and the converter attaches them to the masked layers of `comp_<id>` (never composed with a placing instance's matrix; one definition placed twice shares one comp and its mask). The `K` row is now valid inside a symbol section on both the wire and the converter, and a comp viewport offset moves a mask path with its shifted content. A symbol mask with a Motion or Shape tween or a rotation/scale span, a nested or multi-frame instance, a stroked or gradient contour, or a contour/matrix that changes without a span still omits its pair with `mask`. VM: `server/test/lottie/extraction-symbol-masks.test.ts`, `server/test/lottie/convert-masks.test.ts`; real-Animate readback probe: `verification-runs/mask-symbol-internal-probe-rerun2-20261129T221356Z/`; live smoke `mask/symbol-internal`: `verification-runs/lottie-render-2026-11-29T22-51-58-438Z-77013/mask/symbol-internal/` (shared comp masksProperties + published/lottie-web interior match on the exported frame).
- `export_lottie` composes a Graphic inner raw shape's `DOMShape` translation matrix into symbol-local coordinates, so `createMotionTween`-generated Graphic symbols keep their authored stage geometry. Only a pure translation is accepted; a scaling/rotating inner matrix is omitted with `matrix`. In a symbol definition's direct raw-shape row a gradient under a translated matrix is omitted with `matrix`, while a flattened symbol (`readSymbol`, including the local-only group fallback) translates that gradient matrix with the same translation instead. Stage raw-shape matrices are left unchanged (the live fixtures have none; their semantics are unverified). VM: `server/test/lottie/extraction-symbols.test.ts`, `server/test/lottie/extraction-contours.test.ts`.
- `export_lottie` exports one stage mask as the masked layer's Lottie `masksProperties`: a single mask layer holding one or more unstroked, solid-filled closed contours plus interior no-fill holes directly above one static raw-shape masked layer with a supported contour, whose readable parent is that mask layer. The mask layer itself writes no drawable row. A symbol-timeline mask outside the static raw-shape subset above, a mask-on-mask layer that is itself masked, a mask with a Motion tween or a tween without a supported single-frame instance, a mask whose contour changes without a Shape span, a stroked or gradient mask, a nested filled contour or a hole outside every fill, a mask whose supported contour sits beside an ignored interior fill, a gradient or multi-contour masked shape, a non-raw-shape masked layer, a masked layer without a readable mask parent or with another parent, a masked layer whose contour or matrix changes across the range, or a masked layer whose sibling slot moves across the range still omits the pair with `mask`, so unsupported masked content is never drawn unmasked (VM: `server/test/lottie/extraction-masks.test.ts`, `server/test/lottie/convert-masks.test.ts`; real-Animate stage fixture: `verification-runs/lottie-render-2026-11-29T02-20-30-826Z-11418/`, readback (parent name `mask_layer`; copy identity measured by `verification-runs/mask-parent-identity-probe-20261129T072250Z/`)/`masksProperties`/published render/document state).
- `export_lottie` exports a stage mask whose raw shape holds several contours and holes: every unstroked solid-filled interior contour becomes one additive `masksProperties` entry (`mode: "a"`) and every interior no-fill hole one subtractive entry (`mode: "s"`), all adds before all subtracts, duplicated per masked layer as before. A filled contour nested inside another contour's bbox (an island, including a fill inside a hole) or a hole whose bbox lies outside every filled bbox omits the whole pair with `mask`; bboxes compare inclusively, so equal edges nest and touching edges stay separate. A Shape span may morph each contour (per-entry tail-vertex padding keeps the existing rule) but must keep the filled and hole counts constant across every baked frame, and a multi-entry list must keep its per-frame order (each contour overlaps its previous-frame counterpart) because Animate may bake a span's contours in a new order; an unverifiable order omits the pair. Graphic-instance masks keep rejecting holes and several contours, and every existing rejection is unchanged. The K row now carries an entry index and mode: `K|frame|slot|index|mode|orientation|points`, with one row per mask entry per frame. VM: `server/test/lottie/extraction-masks.test.ts`, `server/test/lottie/convert-masks.test.ts`; the hole's `interior: true` `noFill` readback is probe-verified (`verification-runs/mask-instance-probe-20261129T085711Z-active/`), and the live `mask/multi-contour` fixture exports the readback's three additive entries then the subtractive hole, with the ring band and both disjoint fills showing the masked layer, the hole clipped, and every frame identical to the published Canvas clip on the interiors (`verification-runs/lottie-render-2026-11-29T21-51-24-166Z-36168/mask/multi-contour/`).
- `export_lottie` exports a Shape-tweened stage mask as an animated `masksProperties` path: the mask layer's span is converted on the disposable copy, each exported frame writes one `K` row per mask entry with Animate's true intermediate contour (its vertex count can change between frames, while the fill and hole counts stay constant), and the JSON gets one hold path key per frame plus the terminal key. Every key is padded to the span's maximum vertex count by repeating its last vertex, because lottie-web fixes an animated path's length from the first key; an unpadded shorter key renders truncated to the first key's vertices. A static mask keeps the existing single `a: 0` contour byte for byte. A mask span whose conversion failed or could not take the copy, and a mask with a Motion or Classic tween, stays `mask` rather than being drawn unmasked; a duplicate or missing per-frame `K` row is refused instead of animating a contour Animate never showed. The converted readback (per-frame contour, terminal keyframe reading `none`, copied `parentLayer` identity, and ranges starting mid-span or inside a span's held terminal) is probe `verification-runs/mask-shape-tween-probe-20261129T073420Z/`; the real-Animate render comparison on all 12 frames is `verification-runs/lottie-render-2026-11-29T08-07-20-857Z-45519/mask/shape-tween/` (foreground bounds identical on every frame, mask differences only in the one-pixel contour band) (VM: `server/test/lottie/extraction-masks.test.ts`, `server/test/lottie/convert-masks.test.ts`).

- `export_lottie` exports several stage mask stacks per scope and one mask layer over several masked layers: every masked layer directly beneath a mask layer is planned on its own and writes its own `K` rows (the shared mask entries are duplicated; no matte sharing or size optimization), so Animate's normal stacking exports. Each pair keeps the existing forms; an unsupported mask or masked layer omits only its own layers with `mask` while other pairs export, and the `mask-slot` retry drops only the pair whose sibling slot moved. A mask-on-mask layer (a mask layer that is itself masked), symbol masks outside the static raw-shape subset, multi-frame MovieClips or Graphics and every other existing rejection stay `mask`. VM: `server/test/lottie/extraction-masks.test.ts`; Real Animate multi-stack readback (each masked layer reporting the mask as its parent) and the published render were checked by the `mask/multiple` smoke fixture, which covers static masks only (`verification-runs/lottie-render-2026-11-29T12-36-51-679Z-96172`); several pairs combined with a Shape-tweened and a Classic-tweened mask matched the published Canvas capture on frames 0/3/7 (`verification-runs/mask-multi-dynamic-probe-rerun2-20261129T125054Z`).
- `export_lottie` exports a stage mask over a moving masked layer: the masked layer may hold one single-frame Graphic instance with a Classic tween (position/scale/rotation, easing included), under the static or Shape-tweened mask forms that already exist. Its Classic span is converted on the disposable copy like a mask instance's, and every exported frame writes the composed symbol contour as the layer's own shape row (one sibling slot, the existing static shape-row path), so the mask stays attached to that slot and the converter writes one hold path key per frame with no interpolation optimization; a range that starts after the span and holds only its terminal pose exports that pose as static masked content, while a plain keyframe that jumps the instance's pose outside the converted span still omits the pair. A MovieClip, multi-frame Graphic, Shape-tweened or frame-by-frame masked content, a content symbol with a stroke, hole, several contours, a nested or masked/guided inner layer, and an alpha effect still omit that pair with `mask`, never drawing it unmasked; the raw-shape content keeps its static rule. Real-Animate evidence: the `mask/moving-content` smoke fixture, first green run `verification-runs/lottie-render-2026-11-29T11-28-35-130Z-86829` (lottie-web 5.13.0, 12 frames; VM: `server/test/lottie/extraction-masks.test.ts`).
- `export_lottie` exports a stage mask whose content is one single-frame Graphic or MovieClip symbol instance (a MovieClip only on the mask layer), static or Classic-tweened: the mask contour is the instance matrix composed with the symbol's one local raw contour and its inner element matrix, written per exported frame as the existing `K` rows (vertices and quadratic controls transformed), so a moving, scaling, rotating or skewed mask instance (easing included, baked by the copy's `convertToKeyframes`) becomes the masked layer's animated `masksProperties` with no wire change. A static instance mask is read on the original document; a Classic span converts on the disposable copy like a Shape span, and its converted frames still report `tweenType` `motion` and are read as plain keyframes. A multi-frame MovieClip or Graphic, a nested or masked/guided inner symbol, a stroked, gradient, multi-contour or holed symbol contour, a per-frame move without a span, and a span that could not be converted still omit the pair with `mask`, never drawing it unmasked; the instance's alpha, color effects, filters and playback fields (`loop`/`firstFrame`, unneeded for a single frame) are ignored. Probes: `verification-runs/mask-instance-probe-20261129T090101Z-props/` (composed contour within 0.054 px, converted per-frame matrices) and `verification-runs/mask-instance-library-read-20261129T090557Z/` (reading `libraryItem.timeline` leaves the original unmodified) (VM: `server/test/lottie/extraction-masks.test.ts`; real-Animate `mask/instance-tween` smoke run `verification-runs/lottie-render-2026-11-29T10-56-08-520Z-30593/` exported the animated mask over 12 frames and matched the published Canvas clip on the inside/start-only/outside probes).
- `export_lottie` has no frame-count limit: a range or whole timeline of any length is exported, and a symbol over 240 frames is an Instance row with a definition instead of flattened per frame ([ADR 0009](docs/adr/0009-lottie-no-frame-limit.md)). Verified live at 300 frames (`verification-runs/lottie-render-2026-11-28T04-10-02-145Z-87483`); ADR 0009 lists what is still unmeasured.
- `export_lottie` exports static linear and radial gradient fills as Lottie `gf` items when Animate reads sRGB interpolation, `Extend` overflow, zero focus and a positive-determinant shear-free matrix; per-stop alpha becomes opacity stops. Other gradient variants, a gradient beside a solid or unsupported interior fill and a gradient with a stroke stay `non-solid-fill`; holes and multiple gradient contours keep their topology diagnostics.
- `export_lottie` exports static linear `Reflect` fills on straight rectangles with two opaque stops (0 and 255) or three (0, an intermediate position, 255), and `Repeat` fills with two opaque endpoint stops. Two-stop `Reflect` expands to at most 256 stops; three-stop `Reflect` is clipped in gradient-local period bands from the static straight convex four-vertex contour, one native three-stop group per period; rotation (30 degrees, 180 degrees, tiny), axis-aligned non-uniform and nested/shared transforms are supported when the gradient matrix stays within the existing 1e-3 relative shear bound and has a positive determinant, while self-intersecting/concave or changing contours, sheared/mirrored/degenerate matrices, three-stop `Repeat` and more than 127 periods are diagnosed (`non-solid-fill`). Parent contours are compared exactly across frames and any positive-area period intersection is kept without a width epsilon; adjacent bands use zero overlap. Band starts and ends share one `periodBoundary` computation; a boundary or local coordinate beyond `Number.MAX_SAFE_INTEGER` is diagnosed instead of leaving a gap, and the inverse determinant follows the JSFL/`gradientTransform` 1e-9 relative bound, so a relatively non-degenerate `a=d=1e-6` gradient is accepted when its local extent fits. A finite gradient matrix whose inverse yields a non-finite local vertex or tangent is diagnosed (`non-solid-fill`) on every gradient path, and a non-finite Lottie transform is the existing matrix exception. A period clip whose intersection overflows is diagnosed the same way once a clipped vertex is non-finite or beyond `Number.MAX_SAFE_INTEGER`, and the finished animation is rejected with an exception if any value is non-finite (for example a precomp viewport shift that sums past the double range), so JSON never carries null vertices. The new clip output was also verified in real Animate on an axis-aligned isotropic 3-period fixture (19/19 checks, one layer with three native 3-stop groups, rectangle mean 1.7858 / max 4, source state/hash unchanged; `verification-runs/reflect-clip-3stop-live-20261126T020456Z/`). Real-Animate exporter probes pass the 30-degree rotated and axis-aligned non-uniform three-stop slice (`verification-runs/reflect-clip-3stop-live-edges-20261126T035541Z-final4/`); a rotated/scaled nested symbol still exceeds the rectangular criterion at its 1px anti-aliased boundary, and a solid nested control reproduces the same class of boundary difference, so it is not Reflect-specific (`verification-runs/reflect-clip-3stop-solid-export-20261126T055217Z/`); a raw rotated/scaled solid rectangle without symbol or precomp shows the same boundary difference, so it comes from Animate's rasterization rather than the product transform (`verification-runs/reflect-clip-3stop-direct-shape-20261126T132946Z/`). With a 50% parent opacity on a Graphic, the product SVG matches Animate (max 3) while the same JSON in Canvas has a two-pixel period-boundary alpha excess of at most 0.1216; 100% SVG and Canvas are identical (`verification-runs/reflect-clip-parent50-live-20261126T084513Z/`). SVG is the reviewed playback choice for this case and no bitmap fallback was added. A tiny non-zero rotation (measured 0.487124 degrees), a 180-degree rotation and a 0.085965-degree rotation match Animate on direct-shape SVG comparisons (max 4 each; `verification-runs/reflect-clip-3stop-tiny-rotation-20261126T090259Z/`, `verification-runs/reflect-clip-3stop-angles-20261126T093149Z/`), and a three-frame move of the containing Graphic (x 180 to 220) matches on every frame (case max 6, no diagnostics; `verification-runs/reflect-clip-3stop-frames-20261126T093652Z-rerun/`). A nested Graphic at a measured 0.500061 degrees, authored by assigning `instance.matrix` directly, passes the case region (max 64) but exceeds the full-stage max (66 > 64); every difference over 32 sits on the 1px anti-aliased boundary (`verification-runs/reflect-clip-3stop-nested-matrix-20261126T104728Z/`). The smallest authorable rotation step (one matrix unit, about 0.0143 degrees; smaller reads back as 0) also matches Animate (max 4; `verification-runs/reflect-clip-3stop-min-angle-20261126T133812Z/`). The Canvas alpha excess stays with a solid fill, so it is a lottie-web Canvas property, not the gradient (`verification-runs/reflect-clip-canvas-alpha-solid-control-20261126T135000Z/`), and the symbol path's extra 0.05-0.1px centroid offset already appears between two Animate renders (`verification-runs/reflect-clip-3stop-symbol-vs-raw-animate-20261126T135500Z/`). A 13-frame rotation (0 to about 30 degrees) plus scale (1 to 1.2) plus position tween on a Graphic symbol and on a MovieClip instance differs from Animate only within 1.5px of the outline (`verification-runs/reflect-clip-3stop-long-rotscale-graphic-20261126T140500Z/`, `verification-runs/reflect-clip-3stop-long-rotscale-mc-20261126T140500Z/`; boundary max up to 128, so the pixel criterion still fails there). A static MovieClip inside a MovieClip (flattened, `nested-movieclip`) shows the same 1px outline-only difference in one frame (`verification-runs/reflect-clip-3stop-mc-in-mc-20261126T134928Z/`). Other motions, other players, Canvas documents, other device pixel ratios and independently animated nested MovieClip playheads remain unverified (see [gradient diagnostics](docs/lottie-diagnostics.md#gradient-fills)). `Repeat` preserves the hard color transition, but its boundary pixels can differ from Animate (see [gradient diagnostics](docs/lottie-diagnostics.md#gradient-fills)). On HTML5 Canvas documents the static nested three-stop `Reflect` fixture matches Animate's authoring render (mean 1.762, only the known rotated-outline difference above 64; `verification-runs/reflect-clip-3stop-canvas-authoring-20261126T142500Z`); published CreateJS HTML renders `Reflect` as pad (`verification-runs/reflect-clip-3stop-canvas-static-20261126T141900Z`), so the export follows authoring; an independently animating nested MovieClip is diagnosed (`verification-runs/reflect-clip-3stop-canvas-20261126T141100Z`). Pixel agreement is verified only for lottie-web 5.13.0 (SVG renderer) in Chrome at one device pixel ratio on macOS with Animate 2027; dotLottie 0.83.2 (WASM) matches the three-stop Reflect exports checked once the outline band also excludes the rendered side's partial coverage: its rasteriser antialiases each clipped period-band edge, leaving a ~1px partial seam on the shared boundary where Animate's single shape is opaque (interior mean <= 1.28, max 7; `verification-runs/dotlottie-renderer-band-20261127T051953Z`; before the extension the seam exceeded tolerance by 1, max 65 vs 64, `verification-runs/dotlottie-renderer-20261127T050654Z`), and other browsers, pixel ratios and environments are tracked in BACKLOG.md.
- Added `export_lottie`: exports a timeline or frame range as Lottie JSON, with a custom output directory, safe conflict handling and diagnostics for skipped elements.
- Classic translate/scale spans export as two Bézier path keys; other supported Classic and Shape spans export as per-frame hold keys (`tween-baked`). A disposable temp copy of the saved FLA is used, so the original is never converted.
- Motion spans using only position, rotation and scale export as sampled hold keys or Bézier transform keys; spans with other animated channels are omitted (`motion-not-supported`). Mirrored (negative scale) spans are supported.
- Classic spans that start before the exported range keep their full-span endpoints, pivot and ease.
- Rotating Classic spans export as a Lottie group transform instead of baked frames. Several spans on one layer merge into one transform when the gaps are constant holds.
- Instance alpha exports as layer opacity (`ks.o`), multiplied through nested parents. Motion alpha spans export as Bézier opacity keys, or hold keys when a handle can't be written. A Classic tween's alpha exports as one hold key per frame baked from the converted copy (alpha/none endpoints included); a missing or stale readback omits the span with `tween/alpha-readback`; a Classic span with brightness/tint/advanced at either endpoint reports `color-effect`, a stage multi-frame MovieClip alpha span with groupable easing uses its instance row, `G` transform and per-frame `O` hold keys (an item swap on its end keyframe ends the old item's row at N-1 and starts the new item's row at N; `G` rows gained a trailing encoded item so the converter attaches a span to its own run); an end-keyframe item swap re-fits the shortened span's numeric ease (`k' = k*c/(1+k-k*c)`, `c = (N-1)/N`) and bakes one hold key per old frame on the instance row when it cannot (`tween-baked`); a span whose old item frames cannot carry that row stays omitted as `tween/movieclip-alpha`, while unreadable frame counts retain the conservative omission.
- Motion position/rotation/scale spans on an eligible instance export as one row with Bézier `p`/`r`/`s` curves from the Motion XML.

### Fixed

- `export_lottie` wraps every flattened shape layer's items in one group, so a static instance alpha (`ks.o` other than 100) is no longer drawn opaque by lottie-web 5.13.0 SVG. Before: `verification-runs/flat-clip-alpha-as3-20261127T015557Z` (AS3 static MovieClip and Graphic at alpha 50, mean difference 32.9) and `verification-runs/nested-clip-alpha-canvas-20261127T012500Z`; after: `verification-runs/flat-clip-alpha-as3-rerun-20261127T021828Z` and `verification-runs/nested-clip-alpha-canvas-rerun-20261127T021828Z` match Animate and the published Canvas. Each shape layer's JSON grows by one group wrapper. Also verified on the nested-alpha exports: a parent Motion tween holding an alpha child and the same span animating the parent alpha (`verification-runs/motion-parent-alpha-child-as3-20261127T035649Z`, `verification-runs/motion-parent-alpha-anim-as3-20261127T041000Z`), lottie-web Canvas (identical to SVG except nested layer opacity, a lottie-web Canvas bug) and dotLottie 0.83.2 (all comparisons match under the band-aware compare; `verification-runs/dotlottie-renderer-band-20261127T051953Z`).

- A gradient stroke no longer exports as its fallback solid `stroke.color`: Animate keeps the real paint in `stroke.shapeFill`, so a non-solid `shapeFill` now reports `non-solid-stroke` and omits the shape. Bitmap stroke readback remains unverified.
- `export_lottie` no longer leaves a saved document marked modified: frame selections and Library-item entries run on the disposable copy, and a document with no baked span is copied only after a read-only first extraction actually omits a Motion frame (its rows and placement caches are then discarded and the extraction reruns on the copy). The stage is sampled from frame 0 so hoist playhead origins before the exported range use sampled poses, also when a baked span forced the copy; a hoist-walk Motion omission does not trigger a copy on its own (ambiguity or an unrelated placement never copies) and is re-evaluated on a copy made for another definite reason; if the playhead uncertainty remains in the final output it is reported once for the exported range as `tween|<reason>;range=<first>-<last>` with an empty layer, naming no clip (`phase-uncertain` when no cause was read, or the confirmed reason the copy pass read: `motion-read-failed`, or `motion-not-supported` when the span's channels were determined unsupported, with a read failure keeping precedence). Definite Motion omissions on a copy-refused document remain `tween/copy-required` per frame (`motion-read-failed` keeps its own reason), and AS3 source links forbid the copy independently of tween detection. Baked spans keep their existing unsaved-edit refusal, and a saved document with unsaved edits now also refuses an actually omitted Motion span (a dirty source-linked document is refused too), while a never-saved or clean source-linked document keeps the partial `tween/copy-required` output.

- A failed `export_lottie` run keeps the original error and now also reports a frame-restore failure, a copy-cleanup failure and the disposable copy path that may remain, instead of dropping the secondary failure.
- A falsy exception thrown while opening the disposable copy (null, false or an empty string) now fails the export instead of returning an empty result. A failed save or open never explores, adopts, closes or deletes documents; the primary error and the candidate path are reported. Only a copy this run opened and confirmed is closed once, verified closed, then removed once, and a failed removal is classified from disk as gone, remaining or unknown with no retry.
- Lottie export writes the disposable copy only when the candidate path is confirmed free and the saved file is confirmed present; an unreadable `FLfile.exists` stops the run instead of risking an overwrite, and a file it cannot prove it created is never deleted.
- Lottie export removes the disposable copy only after the document list and the active document confirm it closed; a copy still listed or active, a pathless or unreadable entry that could be the copy, or an unreadable list keeps the file and reports its path. The copy's name is captured before closing, so a post-close readback failure cannot fail an export whose other open documents are unrelated.

See [Lottie diagnostics](docs/lottie-diagnostics.md) and `verification-runs/` for live-smoke evidence.

### Changed

- The `search_tools`, `execute_readonly`, `execute_write` and `run_jsfl` parameters now carry a description and a usage example, and the `run_jsfl` description is shorter, for a better MCP schema quality score. Tool names are unchanged.

### Fixed

- The Run queue no longer stalls on a hung Animate process check (`pgrep`/`tasklist`): the check is bounded by the Run deadline and killed, and the next Run proceeds. A custom `ANIMATE_MCP_LAUNCH_COMMAND` child is also killed when its launch times out.
- Stale-file cleanup in `ANIMATE_MCP_RUNS_DIR` removes only files the Runner itself created (`<uuid>.jsfl`, `.result.json`, `.started`); other files in that directory survive, and a pre-existing directory keeps its mode instead of being changed to 0700.
- `install_greensock` refuses a download above 50 MB and kills an extraction that runs longer than 60 seconds.
- `export_scripts` stages the new export and swaps it in only on success, so a failed export keeps the previous workspace. Export and Apply also refuse symlinked workspace paths that escape the export directory, and manifest writes use a unique temporary file so concurrent Export and Apply do not race on it.

## 0.4.0

### Added

- Added `get_air_descriptor` and `set_air_descriptor` to read and patch an existing AIR `-app.xml` by open document or absolute path. Editing supports `dryRun`, field validation, and a same-folder `.bak`; the AIR settings dialog may rewrite the file.
- `preflight_publish` checks AIR Desktop, Android and iOS documents: the adjacent application descriptor (well-formed, `<id>`, `<versionNumber>`), declared icon PNGs and sizes, iOS `Assets.car` presence and the Android `<resdir>` adaptive icon (`mipmap-anydpi-v26/icon.xml`). Signing files, `Assets.car` contents and packaging remain unchecked.
- Added `npm run call -- <tool> '<json>'` to call a tool on the locally built server.

### Changed

- **Breaking (0.4.0):** The MCP server now lists only `search_tools`, `execute_readonly`, `execute_write`, and direct `run_jsfl`. The other operation names (for example, `publish`) are no longer individual MCP tools. Use `search_tools` with `{"query":"publish"}` to read its schema and warnings, then call `execute_write` with `{"name":"publish","arguments":{}}`; use `execute_readonly` for operations marked read-only (for example, `{"name":"get_status","arguments":{}}`). Existing client permission rules such as `mcp__animate__publish` stop matching; replace them with rules for the corresponding entrance (using your configured server name), and deny `run_jsfl` directly if needed. Approvals are per entrance, **not per inner operation**: inspect `name` and `arguments` before approval, because “always allow” for `execute_write` permits future calls to all write operations.

### Fixed

- `set_air_descriptor` rejects icon paths that escape the descriptor directory through symlinks.
- `test_movie` now polls the Output panel for up to about 6 seconds, so startup `trace` output that appears after the first 2-second read is no longer missed.
- `edit_tween` description now says `createTween` ease goes on the destination keyframe.

## 0.3.2

### Fixed

- Fixed npm/npx symlink startup by resolving the executable path before checking the server entrypoint.

## 0.3.1

### Fixed

- The publish workflow waits for npm package visibility before publishing to the MCP Registry and can recover a failed registry publish without republishing an existing npm version.

## 0.3.0

### Added

- Added `get_status` for a short Animate responsiveness probe and open-document summary; it does not report unsaved changes.
- Added read-only `preflight_publish` checks and audit findings without saving or publishing. Output-file checks are limited to safe candidate names beside the FLA, and compilation remains unchecked.
- Added `visual_regression` to save and compare named frame Baselines, with guarded overwrite and diff images for failed comparisons.

- Added `createShapeTween` to `edit_tween` for shape tweens between raw-shape keyframes, with `ease` (-100–100) and `blend` (`distributive` or `angular`). `setEase` accepts a number for shape tweens. Shape hints are not supported.

### Changed

- `inspect_timeline` reports shape tween spans with `ease` and `blend`.
- `inspect_timeline` accepts `geometry: true` to read bounds and symbol playback metadata, including interpolated tween values when available.

## 0.2.0

### Added

- Added `audit_document` to suggest unused Library items, empty keyframes, and default-looking names. Findings are review hints, not proof that items are safe to delete.
- Added `diff_captures` to compare two captured PNGs and report changed pixels with a highlighted difference image.
- Added `verify_canvas_output` to publish HTML5 Canvas output, check it in Chrome for loading errors, and capture a screenshot. Publishing is the default and overwrites existing outputs; use `publish: false` to check existing output.
- Added a tool reference in English and Japanese (`TOOLS.md` and `TOOLS.ja.md`) and included both in the npm package.

### Changed

- `publish` distinguishes verified AS3 compiler diagnostics from unavailable output and unchecked Canvas output; an empty error list does not always prove a clean build.
- `audit_document` accepts an optional document selector when multiple documents are open.
- Updated both READMEs with usage examples, architecture diagrams, and smoke-test instructions.

### Fixed

- Timeline edits report partial failures and restore the original layer by identity rather than by stale index.
- Canvas verification uses platform-native paths and ignores the browser's favicon 404.

## 0.1.9

### Added

- Added `edit_text` for adding and updating whole text fields, with text read-back in `inspect_timeline`.
- Added `import_assets` for images and audio, refusing Library name collisions before Animate can open a blocking dialog.
- Added `set_document_properties` for stage size, frame rate, and background color; `get_document_info` now reports background color.
- Added `edit_library` operations `findUsages`, `createSymbol`, and `duplicateItem`.
- Added graphic `loop`/`firstFrame` and symbol swapping to `edit_elements`.

## 0.1.8

### Added

- Added `open_document`, `save_document`, and `close_document` for explicitly targeted document operations; overwrite and discard require explicit confirmation.
- Added `convert_to_symbol` to convert explicitly addressed elements on one frame into a named symbol; linkage remains a separate `edit_library` operation.
- Added read-only `read_output` to return raw Output and Compiler Errors panel text with parsed compiler diagnostics when available; panel contents may be stale or mixed.
- Added `test_movie` for saved AS3 documents; it leaves the Player open and returns compiler diagnostics plus one bounded Output-panel delta.
- `edit_elements` can add a Library item to a named layer and frame (`{ op: "add", item, layer, frame, x?, y?, set? }`), creating the layer and extending the timeline if needed. Omitted coordinates default to the stage center.
- `edit_library` gained `getLinkage` and `setLinkage` to read and update AS3 linkage (`exportForAS`, `className`, `baseClass`, `exportInFirstFrame`) on Flash/AS3 documents. HTML5 Canvas linkage is not supported.
- `capture_frame` accepts `range: { start, end, step? }` to capture up to 24 frames as ordered PNG images, returned in `structuredContent.captures`.

### Changed

- `apply_scripts` detects linkage export/class-name changes after `export_scripts` and rejects stale exports. Existing exports created before this fingerprint change must be re-exported; preserve any unapplied script edits before using `force: true` (which discards them).
- `publish` now reports `compilerOutput` as `verified`, `unavailable`, or `not_checked` (HTML5 Canvas); `ok: true` with unavailable or unchecked diagnostics does not confirm an error-free build.
- `edit_elements` is no longer marked idempotent (`idempotentHint: false`), because `add` creates new elements on each call.

## 0.1.7

### Added

- Added `edit_elements` to set instance properties on validated timeline keyframes.
- Added `capture_frame` to return a PNG of one frame from the active AS3 or HTML5 Canvas timeline.
- Added `publish` for AS3 and HTML5 Canvas documents; Canvas compile errors cannot be detected.

### Changed

- Retry empty AS3 publish compiler output once; if it remains empty, report that no errors were reported instead of failing.
- `edit_elements` now rejects non-instance elements and marks its changes as destructive; supplied `filters` replace all existing filters, and `[]` clears them.
- `edit_elements` read-back elements now use the same fields as `inspect_timeline`, plus operation references. **Breaking:** the old `colorMode` field is replaced by `colorEffect.mode`.
- `publish` now reads the code of AS3 compiler warnings correctly (Animate prefixes them with `Warning:`, which was reported as the code).
- `edit_elements` and `edit_tween` now switch to the requested scene before editing (and restore the original) instead of silently doing nothing for color effects on a scene that is not open.
- Preserve compiler error and warning lines as plain diagnostics when Animate's location/code format cannot be parsed.

## 0.1.6

### Changed

- Added npm package description and search keywords.

## 0.1.5

### Changed

- Prepared the package for publication to the official MCP Registry.
- Changed the recommended MCP client registration name from `animate` to `animate-mcp`.

## 0.1.4

### Added

- Added `inspect_timeline` to inspect layers, keyframes, instances, and tweens.
- Added `edit_tween` to create motion and classic tweens with preset or custom easing.
- Added an `edit_timeline` operation to distribute instances across separate layers.
- Added `install_greensock` to install GreenSock-AS3 for ActionScript 3 documents.

### Changed

- `get_document_info` now reports the ActionScript version and GreenSock installation status.
- Consolidated Export workspace manifest handling and updated usage and tool documentation in both READMEs.

### Fixed

- Failed GreenSock installations no longer leave an empty `com/` directory behind.

## 0.1.3

### Added

- Added `edit_library` to create folders, move, rename, or delete items, and list unused items. Deletion requires confirmation and refuses items in use.

### Changed

- `apply_scripts` now rejects stale exports and requires a new export when the library has changed since Export.

## 0.1.2

### Added

- Added `edit_timeline` to edit layers and frames in scenes and library symbols, including shifting one layer's contents later without affecting other layers.
- `apply_scripts` can now add ActionScript or HTML5 Canvas scripts to previously scriptless frames; insertion into tween spans is refused.

### Fixed

- Re-export no longer overwrites unapplied scripts added to previously scriptless frames.
- Removed trailing commas that caused script application to fail in some JSFL environments.
