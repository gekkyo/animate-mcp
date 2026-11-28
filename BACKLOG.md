# Backlog

All items in this backlog are intended for completion before release. Conditional platform checks apply when the platform is included in the supported release scope.

## Suggested order

1. Define supported release environments; investigate export completeness, diagnostics, and the source-document dirty state.
2. Implement nested MovieClip playback and stacking, then nested alpha and color effects and related tween/script behavior.
3. Expand fills and strokes, masks, outlined text, and embedded images; add bitmap fallback for effects that need it.
4. Complete tween fidelity and cubic Bézier optimization, then measure and optimize representative output.
5. Verify remaining edge cases and supported environments, then run the release gates on the release commit.

## Lottie export

- [ ] Preserve independent playback, stacking order, and alpha for nested MovieClips. Verified cases for lottie-web 5.13.0 SVG are listed in `docs/lottie-diagnostics.md`. dotLottie 0.83.2 (WASM) matches on all 29 nested-alpha and Motion frame comparisons re-rendered from ten earlier exports, including the nested-opacity case the lottie-web Canvas renderer gets wrong (`verification-runs/dotlottie-renderer-20261127T050654Z`). The lottie-web 5.13.0 Canvas renderer draws the same as SVG on 40 of 41 frames of six earlier exports, but not for a stage Graphic with instance alpha 50 over an inner Motion alpha 50: Canvas shows 50% where SVG and Animate show 25% (`verification-runs/lottie-canvas-renderer-20261127T043500Z`). Cause: lottie-web 5.13.0 `CVContextData.opacity` sets `globalAlpha` to the layer's own opacity instead of the accumulated product, so a nested layer opacity replaces its parent's rather than multiplying (hand-edited exports: row 50 over inner 30 draws 30%, row 25 over inner 100 draws 25%); a player limitation, not fixed in the converter.
- [ ] Export nested color effects, including tint and brightness, correctly.
- [ ] Preserve effects that cannot be represented directly, such as blur, with a bitmap fallback where appropriate; evaluate visual quality, file size, and player compatibility.
- [ ] Make partial exports and unsupported elements hard to miss. Before the diagnostic fix, a merged shape with solid and linear-gradient interiors silently lost the visible gradient: `verification-runs/probe-gradient-20261125T013605Z-64051` observed this in one AS3 fixture. After the fix, `verification-runs/probe-gradient-fix-20261125T031305Z-52722` confirms that the solid portion remains and `non-solid-fill` reports the missing gradient in an AS3 stage shape. `verification-runs/probe-gradient-expanded-rerun-20261125T042208Z-74560` also checks an AS3 Graphic symbol structurally, Canvas stage linear-gradient/solid, radial-only and bitmap-only shapes, and AS3 stage radial/solid and bitmap-only shapes. Symbol pixels, nested or Canvas symbols, radial or bitmap fills with strokes, and other fill combinations remain unverified in Animate.
- [ ] Expand support for masks, text, and bitmaps, using direct representation or a bitmap fallback as appropriate. Outline fonts for text and embed image assets in the Lottie output.
- [ ] Consider how to report incomplete exports with their location, reason, and possible alternatives.
- [ ] Support Animate fill types and strokes in Lottie export, preserving their appearance through direct representation or a bitmap fallback where appropriate; verify flattened and nested content as well.
- [ ] Preserve appearance and timing for multi-frame MovieClip Classic alpha tweens, unsupported Motion channels, and frame scripts.
- [ ] Verify remaining real-Animate edge cases for the source-FLA dirty-state fix. The core fix is in `93508f3`, with VM regression coverage and passing live smokes (`verification-runs/smoke-2026-11-25T00-33-18-324Z-44747`, rerun after the gradient work in `verification-runs/lottie-render-2026-11-27T00-19-36-030Z-41770`). `verification-runs/hoist-motion-dirty-state-20261127T000932Z` covers the basic hoist case live (Graphic holding a MovieClip under a Motion span: document state, source FLA hash and temp residue unchanged, Lottie matches Animate at frames 1, 6 and 11; frame 1 is blank because the clip starts off-stage). The same hoist with a Classic tween in range, which forces the disposable copy, also leaves state, source FLA hash and temp files unchanged and matches Animate at frames 1, 6 and 11 (verification-runs/hoist-classic-copy-dirty-state-20261127T042500Z). Live verification remains open (`unverified:`) for exception-path preservation of other open documents, slot-retry-only cases, and the copy-ownership/adoption branches that no mutation check covered.
- [ ] Measure JSON and embedded-image sizes on representative projects and optimize them without sacrificing visual quality.
- [ ] Reduce custom-eased tween output size by representing it with a cubic Bézier curve when the approximation stays within an acceptable error tolerance; retain a faithful fallback otherwise.

## Verification backlog

- [ ] Verify flattened, partially exposed Graphics with other stroke styles, different fill types, nested content, other ineligible-instance conditions, and exposures at range boundaries or lasting one frame. The fill-only 241-frame and shear cases passed (the 241-frame case then flattened; a symbol of any length is now an Instance row, so a flattened 241-frame comparison needs a sheared fixture) in `verification-runs/lottie-flatten-oversized-2026-11-24T06-06-38-178Z-16125`; a non-sheared 241-frame case with a 2 px solid stroke passed in `verification-runs/lottie-flatten-stroke-2026-11-24T06-19-52-841Z-35325`.
- [ ] Verify Shape tweens with interior export ranges, empty endpoints, multiple elements or layers, symbol timelines, locked layers, mixed topology, non-default easing or blend, and interpolated fill and stroke colors or alpha. Manually authored shape hints are currently out of scope.
- [ ] Verify Classic compact output with curved contours and other Lottie players, nested rotating group transforms, and a real numeric-ease span exceeding the fitting tolerance (the fallback has VM coverage).
- [ ] Extend Motion color-effect verification beyond the tested channels and AS3 fixture, including Canvas documents.
- [ ] Verify frame-script readback on non-keyframes, Canvas script syntax and out-of-range numeric `goto` behavior, and MovieClip-to-Graphic behavior changes combined with holds and tweens.
- [ ] Investigate whether non-finite or unreadable matrices can be reproduced in Animate; current coverage is VM-only.
- [ ] Verify supported Animate versions and deployment environments, including Animate 2024 and AIR signing/iOS assets, when these are included in the release scope.

- [ ] Future: verify Reflect 3-stop gradient output on other device pixel ratios and browsers; dotLottie 0.83.2 (WASM) matches the gradient exports checked under the outline band extended to the rendered side's partial coverage: its rasteriser antialiases each clipped period-band edge, leaving a ~1px partial seam on the shared boundary where Animate's single shape is opaque (interior mean <= 1.28, max 7; `verification-runs/dotlottie-renderer-band-20261127T051953Z`; the seam exceeded the tolerance by exactly 1, max 65 vs 64, before the extension, `verification-runs/dotlottie-renderer-20261127T050654Z`); currently guaranteed only for lottie-web 5.13.0 on AS3 and Canvas documents at one DPR.
- [x] Shared real-Animate probe pieces live in `server/verification/probe-session.mjs` (MCP client, call log, no-documents gate, tracked-document close, unchanged-state checks, summary) and `server/verification/pixel-compare.mjs` (`compareRegions` reports `full` and `interior`, the latter excluding the 1px anti-aliased outline band). Capture and lottie-web rendering stay per probe (not shared). New probes should import them; `npm run check:probe-scripts -- <run>/` flags redefined helpers. The 46 earlier `probe.mjs` copies stay as recorded evidence. `runProbe` start gate, failure cleanup and `expectUnchanged` are covered offline by `server/test/verification/probe-session.test.ts` (fake client). Wiring checked live in `verification-runs/probe-session-selfcheck-20261127T000000Z` (connect, gate, summary only); the pixel path is covered offline by `server/test/verification/pixel-compare.test.ts` and has not yet driven a real-Animate comparison.

## Release verification

- [ ] Run the full test suite and real Animate smoke tests against the release commit; CI does not currently run the real Animate smoke tests.
- [ ] Verify on Windows with a real Animate installation if Windows is included in the supported platforms.
- [ ] Verify Canvas Publish output and browser behavior separately; a successful response alone does not guarantee compilation without errors.
