Status: superseded by [0002](0002-jsfl-file-launch.md)

# Control Animate through a CEP Panel and a local WebSocket

Animate has no external API, so JSFL must be run inside it. We chose a resident CEP Panel that connects to the Server over a localhost WebSocket (token-authenticated), instead of generating `.jsfl` files and launching them with `open -a`.

Rejected: file launch. It is simpler (no extension, no debug mode), but every Run brings Animate to the front and results come back by polling a file.

Cost accepted: an extension to install, `PlayerDebugMode` for unsigned extensions, and dependence on CEP, which Adobe is moving away from. Keep the Server's core as `execute(jsfl) -> result` so the transport can be swapped.
