# Publish via fl.publishDocument, read errors with fl.compilerErrors

Verified on Animate 2027 (macOS, ja and en UI). Animate 2024 and AS3 warnings-only output are unverified.

- Use `fl.publishDocument(doc.pathURI)`. `doc.publish()` throws "currently unavailable". It blocks until output is written and returns `true` even with compile errors, so `ok` comes from the error count.
- After publish, `fl.compilerErrors.save(uri)` gives `**Error** <location>\t<code>: <message>` lines plus a summary line (`N Error(s), M Warning(s)` / ja equivalent). Parse language-independently. Syntax error 1084 has no line/column; external `.as` errors carry `<path>.as, Line L, Column C`. Error order is unstable.
- A first clean publish can leave no compilerErrors file: treat as no errors, not failure.
- `fl.setActiveWindow(doc)` takes effect only after the Run returns, and `fl.compilerErrors` follows the previously focused window. Activate in one Run, publish and save in a second.
- HTML5 Canvas: `fl.compilerErrors` throws and errors are undetectable, so `ok:true` only means Publish ran. Check `doc.type` first.
- Unsaved documents have no `pathURI`; refuse them. Do not use `.swf` existence as a success signal (stale files persist).
- Real-Animate check: `server/verification/smoke/scenarios/smoke-publish.mjs`.
