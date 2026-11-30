# Glossary

**Animate**: Adobe Animate 2027, the application this project controls.

**JSFL**: Animate's built-in scripting language. The only way to drive Animate from outside.

**Server**: the MCP server process (stdio to the MCP client).

**Run**: one JSFL execution request from the MCP client, with a timeout, and its result.

**Launcher**: the part of the Server that opens a generated `.jsfl` file in Animate through the OS. Injectable, so tests use a fake.

**Run file**: the generated `.jsfl` for one Run. It wraps the client's code, catches errors, and writes the Result file.

**Result file**: JSON written by the Run file (`{result}` or `{error}`); the Server polls for it. Both files live in `~/.animate-mcp/runs/`.

**Timeline script**: the code attached to one frame of one layer of one timeline (a scene or a library symbol). Instance code (AS2 `onClipEvent`) and external class files are not Timeline scripts.

**As layer**: the layer named `as` (case-insensitive; topmost wins if several) that holds new Timeline scripts written by the client. Apply creates it at the top of the timeline when missing.

**New script**: an exported-tree file at `<timeline>/<layer>/<frame>.as|js` that is not in the manifest. Apply writes it to that frame, inserting a keyframe first if needed. It is refused inside a tween span, beyond the timeline length, or when the frame already has a script. Only the As layer may be created; other layers must already exist.

**Linked class**: the class a library symbol is linked to (linkage). Its source is an external `.as` file; the Server only reports which file, it never reads or writes it.

**Export**: writing every Timeline script of the active document to files for the client to read and edit.

**Export workspace**: the editable collection of Timeline scripts and timeline descriptions produced by Export, together with the record needed to compare them with the document during Apply.

**Apply**: writing edited exported files back into the Timeline scripts of the active document.

**Layer operation**: an `edit_timeline` operation that adds, deletes, moves, renames, or changes the type of a layer.

**Frame operation**: an `edit_timeline` operation that inserts, removes, or shifts layer frames, changes keyframes or labels, or changes a span length.

**Structure fingerprint**: a hash of one timeline's layer names, types, parent relationships, and keyframe starts and lengths. Apply compares it with the Export to reject edits made against a stale structure.

**GreenSock library**: the TweenLite/TweenMax tween library (GreenSock-AS3 12.1.5), placed as `com/greensock` next to an ActionScript 3 document's .fla. It is fetched on the user's request, never bundled with this server.

**Motion tween**: Animate's newer tween (a motion object) whose per-property keyframes and Bezier curves are edited in the Motion Editor graph. The default kind for `edit_tween`.
_Avoid_: JSFL's `createMotionTween`, which actually makes a Classic tween.

**Classic tween**: the older tween between two layer keyframes, eased per property group (position, rotation, scale, color, filters). Used when asked for or when the span already has one.

**Shape tween**: a morph between two layer keyframes that contain only raw shapes (no groups, drawing objects, symbols or text). Created by `edit_tween`'s `createShapeTween`; eased by one number (-100..100) and blended `distributive` or `angular`. Shape hints are not supported.

**Ease preset**: a named easing such as `quartInOut`, approximated by a cubic Bezier. Not identical to Animate's built-in presets.

**Publish**: running Animate's Publish for the active document, as if the user pressed Publish. Writes the output files (SWF, HTML, JS, ...) to the locations in the document's publish settings, overwriting what is there.

**Test Movie**: running an AS3 document in Animate's test Player to inspect its behavior without using Publish. The Player window is distinct from the editable `.fla` document.

**Runtime output**: `trace()` messages and uncaught runtime exceptions emitted while a Test Movie runs. It is distinct from compiler diagnostics, which report compilation errors and warnings before the movie runs.

**Browser output**: console errors, uncaught page exceptions, and failed requests a Publish output of an HTML5 Canvas document produces when loaded in a browser. It is distinct from Runtime output (AS3 Test Movie) and from the Build result.

**Build result**: what Publish reports back: whether it compiled, and the compiler errors (file, line, message). A failed compile is a Build result, not a tool error.

**Capture**: rendering one frame of the active document's current timeline to a PNG image, as the stage looks (stage size). Returned to the client as an image and also saved under `~/.animate-mcp/captures/<document>/` (separate from Export, whose files are edited and applied). Captures accumulate; the Server never deletes them.

**Status**: Animate's state as seen from the Server: whether it responds to a Run, which documents are open, and which one is active. "Not responding" is a Status, not an error.

**Element geometry**: the bounds and transform (position, scale, rotation, matrix) of an element on a given frame. Reported by timeline inspection on request; reading it never changes the document.

**Preflight**: a read-only check of whether the active document is ready to Publish. Each check is reported as pass, fail, or unchecked. It never Publishes, writes output files, or fixes anything.

**AIR document**: an Animate document whose publish target is Adobe AIR for desktop, Android, or iOS, as opposed to Flash Player or HTML5 Canvas. Preflight checks its packaging inputs, never the package itself.

**Application descriptor**: the `-app.xml` file an AIR document publishes with. It names the app's id, version, and icon files, and the packager reads it.

**Icon list**: the image files an Application descriptor names as the app's icons, one per pixel size.

**Signing files**: the certificate and, for iOS, the provisioning profile used to sign an AIR package.

**Baseline**: a named set of Captures kept as the reference for one document. Later Captures of the same timeline and frame are compared with it. Stored by the Server beside Captures, never in the user's project folder.

**Text element**: a text field on the stage (static, dynamic, or input). Edited by `edit_text`, which is separate from `edit_elements` (symbol instances only). Styling is whole-field only, never per character run.

**Asset import**: bringing an image or audio file into a document's Library. Never overwrites: an item with the same Library name is refused before anything is written. Video is out of scope.

**Usage**: a place where a Library item is directly placed (timeline, layer, frame, element). Nesting is not followed; ask again for the parent symbol.

**Document properties**: stage size, frame rate, and background color. Changing the stage size does not scale or move existing content. Editable on the active document by default.

**Document operation**: opening, creating, saving, or closing an Animate document (a `.fla`). Saving over an existing file requires explicit confirmation; closing discards unsaved changes and requires explicit consent. Targets are named explicitly, never the active document by default.

**Entrance**: one of the few MCP tools the Server lists to the client (`search_tools`, `execute_readonly`, `execute_write`) instead of one listing per tool. A tool's full description and input schema are fetched through search; the tool is run by naming it in the execute entrance that matches its read-only or writing nature, so the client can approve the two kinds separately.

**Lottie export**: writing a frame range of a document's current timeline as a Lottie animation file for web and app players. It reads the document and never changes it; baked spans, Motion frames that the first read-only pass actually omits, and a Motion span on a mask pair are read through a disposable copy. Supports solid raw rectangles and curve shapes, plus Graphic instances and MovieClips as one shared precomp definition per symbol (each instance shows only for its visible frames, which may be part of the range; a MovieClip keeps its own playback below Graphics and is folded into its ancestor below another MovieClip); an ineligible instance (non-similarity matrix, or a tween that cannot be a group or compact span) is flattened into its vertices instead. A curve shape is a single closed contour with a solid or supported static linear/radial gradient fill, no stroke and at least one curved edge; shapes with holes or several filled contours are skipped. A straight rectangle path supports the same gradient fills plus linear `Repeat` or `Reflect` overflow, within the stop and alpha scope described in [Lottie diagnostics](docs/lottie-diagnostics.md). Each mask layer — on the stage or in a Graphic/MovieClip definition — with one or more unstroked solid contours and interior no-fill holes may cover every masked layer directly beneath it (solid contours become additive mask entries, holes subtractive ones, all adds before the subtracts); and a scope may hold several independent mask stacks, each exporting as its masked layers' `masksProperties`; the mask content may be that contour set or a single-frame Graphic or MovieClip instance (inside a symbol definition its definition's one raw shape may hold the same several contours and holes; a multi-contour MovieClip form is live-verified and a stage instance stays single-contour) (on the stage or inside a symbol definition; a MovieClip mask must be visible, filter-free and use the normal blend mode, with alpha and color effect ignored like the Graphic's; the one-frame clip matches its Graphic twin in the published clip), the masked layer may hold one supported static raw shape or one single-frame Graphic instance whose Classic or Motion (translation) tween moves it (each exported frame becomes its own flattened contour row; a range that holds only the tween's terminal pose after the span exports that pose as static masked content, while a plain keyframe that jumps the pose outside the converted span stays skipped), and its mask may be static, a Shape tween (stage only), or a Classic- or Motion-tweened instance whose per-frame matrix places the symbol contour (converted contours become hold keys; a Motion span is sampled per frame and must be a translation in both scopes, and a Classic span inside a symbol definition must be a translation too). A symbol definition's mask is read in symbol-local coordinates, attached to the masked layers of its shared precomp and never composed with a placing instance's matrix; a static instance mask there uses the same instance-matrix composition over every contour, and a Classic instance span on either pair layer (translation only) converts on the disposable copy exactly as on the stage, while a Motion translation span is sampled per frame and reads the copied poses; a Shape span there, nested/multi-frame instances and rotation/scale spans stay out of the subset. Every other mask or masked layer (a mask-on-mask layer that is itself masked, a mask-layer Shape tween inside a symbol, a multi-frame MovieClip or Graphic, a nested instance, a Shape-tweened or frame-by-frame masked content, a contour that changes without a span, stroked, mixed with an ignored interior fill, or with a sibling slot that changes across frames) is skipped with a `mask` diagnostic for its own pair, while the scope's other pairs still export (see [Lottie diagnostics](docs/lottie-diagnostics.md)). A stroked shape is a single closed contour or an open contour graph with no interior contour or cycles, whose edges all share one solid stroke (including alpha; same color, thickness, cap, join and miter limit; a gradient `shapeFill` is diagnosed as `non-solid-stroke`); open chains are split at branches into independent paths. Branch join and endpoint cap appearance is not verified against Animate. Its supported solid fill is optional; a gradient fill with a stroke is not supported (see [Lottie diagnostics](docs/lottie-diagnostics.md)). A shape with neither fill nor stroke exports nothing; unsupported interior fills may be diagnosed while a supported solid contour is exported (see [Lottie diagnostics](docs/lottie-diagnostics.md)). Mixed or non-solid strokes and non-similarity composed symbol matrices on stroked paths are skipped. Graphic `firstFrame` is a zero-based start frame; `loop` and `play once` advance from it by the frames elapsed since the instance layer exposure began, while `single frame` holds it. A MovieClip follows its published runtime playback: its inner timeline loops from the instance's exposure start, a `stop()` frame holds, and the interpreted frame scripts (`stop()`, `play()`, `gotoAndPlay()`, `gotoAndStop()`) drive it; a Classic tween on it does not change that playback and keeps one instance row for the whole continuous appearance (a rotating auto/zero-turn multi-frame target keeps the row with a group transform), while a Classic alpha tween on a multi-frame clip keeps its instance row with per-frame alpha hold keys (a shortened end-swap span re-fits its ease or bakes per frame), so its playback cannot freeze; an unsupported script or a script-jump cycle falls back to simple looping with a `frame-script` diagnostic. The exporter keeps Flash semantics, so a bare `stop();` stops (a published Canvas movie resolves it to `window.stop` instead; see [Animate quirks](docs/animate-quirks.md)). Unsupported symbol types and contents are skipped. Distinct from Export, which writes Timeline scripts. Defaults to the active document, to a `lottie` folder beside its `.fla`, and to the whole timeline. An existing file is never overwritten unless asked; a numbered name is used instead.

**Symbol-internal mask**: a mask layer authored inside a Graphic or MovieClip definition, covering the masked layers directly beneath it in that definition's timeline. It exports in the definition's symbol-local coordinates as the masked layers' `masksProperties` inside the shared precomp, without composing a placing instance's matrix, and supports the same static raw-shape forms as a stage mask. A Shape tween, a rotation or scale span, a nested or multi-frame instance, or a contour that changes without a span stays out of the subset with a `mask` diagnostic. The symbol-scope counterpart of a stage mask; see [Lottie diagnostics](docs/lottie-diagnostics.md).

**Baked tween**: a tween span that a Lottie export writes as one hold key per frame from Animate's interpolation; used for supported Classic and Shape spans that do not take a group transform, compact path or instance row (a Classic alpha span bakes so its per-frame opacity is kept; a multi-frame MovieClip keeps its instance row and bakes as hold keys on it), and reported as `tween-baked` (see [Lottie diagnostics](docs/lottie-diagnostics.md)).

**Span**: the frames of one tween from its start keyframe through its end keyframe, both included.
_Avoid_: segment, range (a range is the exported frame range)

**Hold key**: a Lottie keyframe with `h: 1` that holds one value until the next key. A Baked tween writes one per frame.

**Instance row**: the Lottie layer that shows one symbol instance for the visible frames of one Instance run (the `I` row on the wire); for a MovieClip it also carries the playhead. A layer that swaps items or restarts a Graphic gets one row per run, all on the layer's Slot.

**Instance run**: the contiguous exported frames of one layer in which the same instance holds: same item, behavior, alpha and, within 1e-6 frame to frame, the same matrix. A Graphic run also ends at each keyframe because Animate restarts its playhead there; a MovieClip run continues across keyframes that only move it. Runs on a layer never share a frame. Canonical tests: `server/test/lottie/extraction-graphic-runs.test.ts` (`Instance run (a)`-`(f)`).

**Slot**: the frame-local sibling stacking index an instance or contour occupies in its scope. It is a position among the siblings on a frame, not the layer index, so a partially exposed layer reserves its slot on blank frames and every run of a layer keeps the same Slot.

**Instance alpha**: the opacity of a symbol instance (Animate's Color effect "Alpha"), written to the Lottie instance layer's opacity. A nested instance's alpha is the product of its ancestors' and its own. A Motion tween's alpha is a Motion curve where its handles allow, otherwise a Baked tween; a Classic tween's alpha is a Baked tween, or a multi-frame MovieClip's hold keys on its Instance row so its playhead keeps advancing.

**Color effect**: an instance's brightness, tint or advanced color setting. Alpha is not a Color effect here: it is Instance alpha. A Lottie export reports a Color effect as `color-effect` and leaves the instance out; a Classic tween with one at either endpoint is reported the same way.

**Motion curve**: a Motion tween channel written as Lottie keyframes with Bézier handles taken from the Motion XML, instead of one hold key per frame. Alpha rides the layer opacity; position, rotation and scale ride an instance row's `p`/`r`/`s` (position and scale only when both dimensions share one normalized curve). A channel whose handles cannot be written as Lottie segments, whose span falls outside the exported range, or whose estimated transform point misses the sampled poses stays a Baked tween.

**Easing approximation**: two cubic Bézier path keys for an eligible Classic translate/scale span, checked against Animate's per-frame values; otherwise the span stays a Baked tween (see [Lottie diagnostics](docs/lottie-diagnostics.md)).

**Group transform**: a Lottie vector group (`gr`) with a shared animated transform (`tr`), used for eligible rotating Classic tween spans instead of baking every frame. Its path remains in symbol-local coordinates; the transform animates position, rotation, and scale. One group can carry several or partial spans on a layer: adjacent spans share an endpoint key, a gap holds with `h: 1`, and an off-pose hold run gets its own degenerate `G` hold key (a moving or color-effect run bakes).

**End-swap**: a Classic alpha span on a MovieClip whose end keyframe N holds a different item. The old item owns frames start..N-1 and the new item starts its own static row at N. A numeric ease is recomputed for the shortened span (`k' = k*c/(1+k-k*c)`, `c = (N-1)/N`) and stays one `G` row, including position keys when the span moves; a custom ease, a failed fit, an old item with two frames or fewer, or an old terminal on the range start bakes one hold key per old frame on the same instance row (`tween-baked`). A range ending before N clamps the old row's visible end. Canonical tests: the `end-swap (a)`-`(f)` cases in `server/test/lottie/group-classic-alpha.test.ts`.

**Pivot**: the local point `c` that a rotating Classic tween moves along an eased straight world-space path. The group transform uses `c` as its anchor and its world position as the animated position; the exporter solves `c` from converted frame matrices.

**`G` row**: the JSFL-to-Server wire record for an eligible group transform, one row per span. It carries the span, shape slot, numeric ease, local pivot `c`, and both endpoint world positions, rotations, and scales.

**Lottie diagnostic**: a report that a Lottie export left out or approximated something it cannot express (for example, an unsupported element, nested symbol, or unreadable symbol matrix). Each names the frame, layer, and kind of element. A diagnostic is a result, not a tool error.
