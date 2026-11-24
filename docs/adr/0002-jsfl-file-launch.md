# Control Animate by launching generated JSFL files

Supersedes [0001](0001-cep-panel-websocket-bridge.md).

Animate has no external API, so JSFL must be run inside it. We now generate a `.jsfl` file per Run, launch it with the OS (`open -a "Adobe Animate 2024" file.jsfl` on macOS), and read the result from a result file the JSFL writes itself (`FLfile.write`).

Why we reversed 0001: Adobe announced (Sept 2026) that CEP will be retired at the end of 2029. Animate has no announced UXP path or CEP date yet, but a CEP Panel is a dead-end investment. JSFL itself is Animate's own scripting and is not part of that transition. File launch also needs no extension, no `PlayerDebugMode`, no WebSocket and no Token.

Cost accepted (the reasons 0001 rejected it): no resident connection, so each Run launches a file and the Server polls for the result file; Animate may come to the foreground (try `open -g`; verify in the real-Animate ticket); Animate must already be running (the Server does not start it); Runs are serialized, one at a time.

Keep the Server's core as `execute(jsfl) -> result`. The launcher is injected, so tests use a fake launcher and a future transport (e.g. UXP) can replace it.

Security: generated files and results live in `~/.animate-mcp/runs/` (a directory the Server creates gets mode 0700; an existing one keeps its mode), named with a random id and deleted after the Run. Cleanup removes only files with that id pattern, never other files in the directory.

Verified on real Animate 2024 (24.0.15, macOS, 2026-11-02): `open -a "Adobe Animate 2024" x.jsfl` runs the script and `FLfile.write('file://...')` works (result file appeared in ~4 s). It brings Animate to the foreground. `open -g` did not run the script while Animate was in the background; the output panel showed 4 `fl.trace` lines for 4 opens, so `-g` launches are queued and only run once Animate is activated. `-g` is therefore unusable. `fl.trace` output confirmed. Not checked: modal-dialog behavior. Foreground stealing is accepted; ticket 03 may try restoring the previous app afterwards.
