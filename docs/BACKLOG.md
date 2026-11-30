# Backlog

All items in this backlog are intended for completion before the stable release. A **beta** may ship earlier once every "Beta gate = Yes" row is done or explicitly documented as unsupported (principle: never output silently wrong results). Conditional platform checks apply when the platform is included in the supported release scope.

Status: Done / Partial / Todo / Unverified (real-Animate check open). Status was surveyed 2026-11-30 from docs and code; evidence lives in `docs/lottie-diagnostics.md`, `CHANGELOG.md` and the "Details" sections below.

## Overview

| Category | Feature | Status | Beta gate | Remaining |
|---|---|---|---|---|
| Nesting | Nested MovieClip playback, stacking, alpha | Partial | Yes | Under a MovieClip the content is flattened (`nested-movieclip`); playback limits remain |
| Nesting | Nested color effects (tint, brightness, advanced) | Todo | No | Omitted with `color-effect` |
| Effects | Bitmap fallback for blur and other filters | Todo | No | No filter-specific diagnostic kind exists today (needs confirmation); at least report them |
| Diagnostics | Unsupported / partial export reporting | Partial | Yes | Reported with frame, layer, kind, reason; no symbol-name field, no suggested alternative |
| Fills | Solid | Done | Yes | |
| Fills | Linear / radial gradient | Partial | Yes | Static and conditional; nested/Canvas symbols unverified |
| Fills | Bitmap fill | Todo | No | `non-solid-fill`; only the solid part is kept |
| Strokes | Solid stroke (width, color, alpha, cap, join) | Done | Yes | |
| Strokes | Gradient stroke, dashed and other styles | Todo | No | Omitted (`non-solid-stroke`, `mixed-stroke`) |
| Masks | Stage solid mask incl. multiple contours / holes, Shape tween | Done | Yes | |
| Masks | Instance mask (Graphic / MovieClip), inside symbols | Partial | Yes | Remaining: stage instance mask with multiple contours/holes (omitted with `mask`); masked-side multi-contour (omitted); Motion-tweened MovieClip mask is VM-only (not live) |
| Masks | Island (nested contours) in a mask | Todo | No | Omitted with `mask` |
| Masks | Instance mask with multiple raw shapes / normal layers | Todo | No | Omitted with `mask` |
| Text | Outline fonts for text | Todo | No | Omitted with `text`; beta ships it as unsupported (document in README) |
| Images | Embed bitmap images | Todo | Yes | Omitted with `image` |
| Tweens | Classic / Motion / Shape tween | Partial | Yes | Outside the supported conditions: baked or omitted |
| Tweens | MovieClip Classic alpha tween, unsupported Motion channels, frame scripts | Partial | No | Conditional support; unsupported channels fall back with a diagnostic |
| Size | Cubic Bézier for custom eases, size measurement and optimization | Partial | No | Classic custom ease is baked; no mask sharing; sizes unmeasured on real projects |
| Verification | Edge cases listed under "Verification backlog" | Unverified | No | See Details |
| Release | Full tests + real-Animate smoke on the release commit | Todo | Yes | CI does not run live smoke |
| Release | Windows, Animate 2024, AIR/iOS, Canvas Publish | Unverified | No | Only if in the supported scope |

## Details

One section per overview category. **Open** is what remains; **Evidence** keeps the recorded runs and commits verbatim. Update the overview table when a section changes.

### Nesting

**Open**
- [ ] Preserve independent playback, stacking order and alpha for nested MovieClips (player limitation noted below; not fixed in the converter).
- [ ] Export nested color effects, including tint and brightness, correctly.
- [ ] Extend Motion color-effect verification beyond the tested channels and AS3 fixture, including Canvas documents.
- [ ] Verify flattened, partially exposed Graphics with other stroke styles, different fill types, nested content, other ineligible-instance conditions, and exposures at range boundaries or lasting one frame.
- [ ] Verify remaining real-Animate edge cases for the source-FLA dirty-state fix: exception-path preservation of other open documents, slot-retry-only cases, and the copy-ownership/adoption branches that no mutation check covered (`unverified:`).

**Evidence**
- Verified cases for lottie-web 5.13.0 SVG are listed in `docs/lottie-diagnostics.md`.
- dotLottie 0.83.2 (WASM) matches on all 29 nested-alpha and Motion frame comparisons re-rendered from ten earlier exports, including the nested-opacity case the lottie-web Canvas renderer gets wrong (`verification-runs/dotlottie-renderer-20261127T050654Z`).
- The lottie-web 5.13.0 Canvas renderer draws the same as SVG on 40 of 41 frames of six earlier exports, but not for a stage Graphic with instance alpha 50 over an inner Motion alpha 50: Canvas shows 50% where SVG and Animate show 25% (`verification-runs/lottie-canvas-renderer-20261127T043500Z`). Cause: lottie-web 5.13.0 `CVContextData.opacity` sets `globalAlpha` to the layer's own opacity instead of the accumulated product, so a nested layer opacity replaces its parent's rather than multiplying (hand-edited exports: row 50 over inner 30 draws 30%, row 25 over inner 100 draws 25%); a player limitation, not fixed in the converter.
- Flatten verification: the fill-only 241-frame and shear cases passed (the 241-frame case then flattened; a symbol of any length is now an Instance row, so a flattened 241-frame comparison needs a sheared fixture) in `verification-runs/lottie-flatten-oversized-2026-11-24T06-06-38-178Z-16125`; a non-sheared 241-frame case with a 2 px solid stroke passed in `verification-runs/lottie-flatten-stroke-2026-11-24T06-19-52-841Z-35325`.
- Dirty-state fix: the core fix is in `93508f3`, with VM regression coverage and passing live smokes (`verification-runs/smoke-2026-11-25T00-33-18-324Z-44747`, rerun after the gradient work in `verification-runs/lottie-render-2026-11-27T00-19-36-030Z-41770`). `verification-runs/hoist-motion-dirty-state-20261127T000932Z` covers the basic hoist case live (Graphic holding a MovieClip under a Motion span: document state, source FLA hash and temp residue unchanged, Lottie matches Animate at frames 1, 6 and 11; frame 1 is blank because the clip starts off-stage). The same hoist with a Classic tween in range, which forces the disposable copy, also leaves state, source FLA hash and temp files unchanged and matches Animate at frames 1, 6 and 11 (verification-runs/hoist-classic-copy-dirty-state-20261127T042500Z).

### Effects

**Open**
- [ ] Preserve effects that cannot be represented directly, such as blur, with a bitmap fallback where appropriate; evaluate visual quality, file size, and player compatibility.

### Diagnostics

**Open**
- [ ] Make partial exports and unsupported elements hard to miss.
- [ ] Consider how to report incomplete exports with their location, reason, and possible alternatives.
- [ ] Investigate whether non-finite or unreadable matrices can be reproduced in Animate; current coverage is VM-only.

**Evidence**
- Before the diagnostic fix, a merged shape with solid and linear-gradient interiors silently lost the visible gradient: `verification-runs/probe-gradient-20261125T013605Z-64051` observed this in one AS3 fixture. After the fix, `verification-runs/probe-gradient-fix-20261125T031305Z-52722` confirms that the solid portion remains and `non-solid-fill` reports the missing gradient in an AS3 stage shape.

### Fills

**Open**
- [ ] Support Animate fill types in Lottie export, preserving their appearance through direct representation or a bitmap fallback where appropriate; verify flattened and nested content as well.
- [ ] Symbol pixels, nested or Canvas symbols, radial or bitmap fills with strokes, and other fill combinations remain unverified in Animate.
- [ ] Future: verify Reflect 3-stop gradient output on other device pixel ratios and browsers; currently guaranteed only for lottie-web 5.13.0 on AS3 and Canvas documents at one DPR.

**Evidence**
- `verification-runs/probe-gradient-expanded-rerun-20261125T042208Z-74560` checks an AS3 Graphic symbol structurally, Canvas stage linear-gradient/solid, radial-only and bitmap-only shapes, and AS3 stage radial/solid and bitmap-only shapes.
- dotLottie 0.83.2 (WASM) matches the gradient exports checked under the outline band extended to the rendered side's partial coverage: its rasteriser antialiases each clipped period-band edge, leaving a ~1px partial seam on the shared boundary where Animate's single shape is opaque (interior mean <= 1.28, max 7; `verification-runs/dotlottie-renderer-band-20261127T051953Z`; the seam exceeded the tolerance by exactly 1, max 65 vs 64, before the extension, `verification-runs/dotlottie-renderer-20261127T050654Z`).

### Strokes

**Open**
- [ ] Support Animate stroke styles in Lottie export, preserving their appearance through direct representation or a bitmap fallback where appropriate; verify flattened and nested content as well.

### Masks

**Open**
- [ ] Expand mask support, using direct representation or a bitmap fallback as appropriate (shipped forms are listed in `CHANGELOG.md` and `docs/lottie-diagnostics.md` § `mask`).

### Text

**Open**
- [ ] Outline fonts for text in the Lottie output (not in the beta).

### Images

**Open**
- [ ] Embed image assets in the Lottie output.

### Tweens

**Open**
- [ ] Preserve appearance and timing for multi-frame MovieClip Classic alpha tweens, unsupported Motion channels, and frame scripts.
- [ ] Verify Shape tweens with interior export ranges, empty endpoints, multiple elements or layers, symbol timelines, locked layers, mixed topology, non-default easing or blend, and interpolated fill and stroke colors or alpha. Manually authored shape hints are currently out of scope.
- [ ] Verify Classic compact output with curved contours and other Lottie players, nested rotating group transforms, and a real numeric-ease span exceeding the fitting tolerance (the fallback has VM coverage).
- [ ] Verify frame-script readback on non-keyframes, Canvas script syntax and out-of-range numeric `goto` behavior, and MovieClip-to-Graphic behavior changes combined with holds and tweens.
- [ ] Live-probe a 4-frame Graphic with `firstFrame` 6 and `loop` (clamp to inner frame 3 vs. modulo wrap) to confirm the exporter's VM-only clamp matches Animate.

### Size

**Open**
- [ ] Measure JSON and embedded-image sizes on representative projects and optimize them without sacrificing visual quality.
- [ ] Reduce custom-eased tween output size by representing it with a cubic Bézier curve when the approximation stays within an acceptable error tolerance; retain a faithful fallback otherwise.

### Release

**Open**
- [ ] Run the full test suite and real Animate smoke tests against the release commit; CI does not currently run the real Animate smoke tests.
- [ ] Verify on Windows with a real Animate installation if Windows is included in the supported platforms.
- [ ] Verify Canvas Publish output and browser behavior separately; a successful response alone does not guarantee compilation without errors.
- [ ] Verify supported Animate versions and deployment environments, including Animate 2024 and AIR signing/iOS assets, when these are included in the release scope.

**Done**
- [x] Shared real-Animate probe pieces live in `server/verification/probe-session.mjs` (MCP client, call log, no-documents gate, tracked-document close, unchanged-state checks, summary) and `server/verification/pixel-compare.mjs` (`compareRegions` reports `full` and `interior`, the latter excluding the 1px anti-aliased outline band). Capture and lottie-web rendering stay per probe (not shared). New probes should import them; `npm run check:probe-scripts -- <run>/` flags redefined helpers. The 46 earlier `probe.mjs` copies stay as recorded evidence. `runProbe` start gate, failure cleanup and `expectUnchanged` are covered offline by `server/test/verification/probe-session.test.ts` (fake client). Wiring checked live in `verification-runs/probe-session-selfcheck-20261127T000000Z` (connect, gate, summary only); the pixel path is covered offline by `server/test/verification/pixel-compare.test.ts` and has not yet driven a real-Animate comparison.
