# Capture a frame with document.exportPNG in a single Run

Verified on Animate 2027 (macOS), AS3 and HTML5 Canvas, saved and unsaved. Animate 2024 unverified.

- `doc.exportPNG(uri, true, true)` writes exactly `uri` (current frame only) and blocks until the file exists. With the last argument `false` it writes a numbered sequence (`name0001.png`, ...) and no file at `uri`.
- `timeline.currentFrame = n` (0-based) takes effect inside the same Run, so frame selection and export need one Run. Assigning past the end clamps silently: validate against `frameCount` first. Restore the original frame in `finally`.
- Output is the stage size (`doc.width` x `doc.height`); content outside the stage is clipped. While a library symbol is being edited, the symbol's timeline is captured.
- Works with an explicit URI on unsaved documents and on Canvas, unlike `fl.compilerErrors`.
- Captures go to `~/.animate-mcp/captures/<document>/`, not `exports/`, which `export_scripts` owns and replaces.
- `doc.modified` is always `undefined`: Animate's dirty marker after a capture is unchecked.
- JSFL: calling `JSON.stringify` after saving a new document failed in a smoke-setup script; create and save in one Run, verify in another.
- Real-Animate check: `server/verification/smoke/scenarios/smoke-capture-frame.mjs`.
