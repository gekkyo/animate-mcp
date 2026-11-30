# Architecture map

Where things live. For terms see [GLOSSARY.md](../GLOSSARY.md); for rules see [docs/CODING_STANDARDS.md](CODING_STANDARDS.md); for decisions see [docs/adr/](adr/).

## Repository layout

```
.
├── server/
│   ├── src/            TypeScript MCP server
│   │   ├── index.ts        process entry
│   │   ├── runtime/        launching Animate, JSFL bundling
│   │   └── tools/          one folder per area, plus core/
│   ├── jsfl/           Animate-side scripts, one folder per area, plus shared/
│   ├── test/           tests mirroring the areas, plus fixtures/ helpers/ cross/
│   ├── scripts/        dev checks and the call-tool helper
│   ├── verification/   real-Animate smoke and verification runners
│   └── dist/           build output
├── docs/               architecture, ADRs, agent docs, CODING_STANDARDS, SMOKE_TESTS, BACKLOG
├── assets/             logo and README images
├── README.md  TOOLS.md                          user docs (each has a .ja.md)
└── GLOSSARY.md  SECURITY.md  CHANGELOG.md
```

## Feature areas mirror each other

Every feature area has the same name in three places:

| Area | Server code | Animate-side script | Tests |
|---|---|---|---|
| document | `server/src/tools/document/` | `server/jsfl/document/` | `server/test/document/` |
| library | `server/src/tools/library/` | `server/jsfl/library/` | `server/test/library/` |
| timeline | `server/src/tools/timeline/` | `server/jsfl/timeline/` | `server/test/timeline/` |
| frame-scripts | `server/src/tools/frame-scripts/` | `server/jsfl/frame-scripts/` | `server/test/frame-scripts/` |
| output | `server/src/tools/output/` | `server/jsfl/output/` | `server/test/output/` |
| lottie | `server/src/tools/lottie/` | `server/jsfl/lottie/` | `server/test/lottie/` |

One tool = one `.ts` file in its area (plus its `.jsfl` of the same name when it drives Animate). To find a tool, start from the area, not from a layer.

## Layers (server/src)

- `index.ts`: process entry; registers the Entrances.
- `tools/core/`: what every tool shares: `tool-definition`, `registry`, `entrance`, `run-jsfl`, `paths`. Tools import only from here, never from another area.
- `runtime/`: process-level plumbing below the tools: launching Animate, running a script, and bundling JSFL (`jsfl-bundle.ts`). `tools/core/run-jsfl.ts` is the only bridge from a tool to it.
- `tools/<area>/lib/` (`output/lib/`, `frame-scripts/lib/`): helpers used by several tools of that one area; not tools themselves.

## JSFL (server/jsfl)

- One file per tool entry; shared code is pulled in by the `// @requires <area>/<file>, ...` header on line 1, resolved by `runtime/jsfl-bundle.ts`. Dependencies must be listed explicitly; a test checks the closure.
- `shared/`: used by more than one area (`edit-state`, `element-read`, `export-common`, `output-panels`, `select-document`).
- `timeline/helpers.jsfl`: common functions for the timeline area (`frames`, `layers`, `distribute`, `tween*`, `edit-elements`).
- `lottie/export-lottie.jsfl` is a thin entry; `symbol`, `motion`, `extraction`, `hoist`, `tween-*`, `contours`, ... hold the logic.
- Function names must be unique across a bundle (`npm run lint` checks duplicates).

## Dev tooling (server)

- `server/scripts/`: repo checks run by `npm run lint` / `check:*` and `call`. `.d.mts` files beside `.mjs` give the TypeScript tests and lint their types; keep them in step with the `.mjs`.
- `server/verification/`: checks against real Animate and agents (`smoke/`, `prompt-e2e/`, `verify-batch.mjs`); see [docs/SMOKE_TESTS.md](SMOKE_TESTS.md). Not part of `npm test`.
- `server/test/`: `npm test` (tsx `--test`). `helpers/` holds the fake Animate; `cross/` holds tests that span areas.

## Adding a tool

1. `server/src/tools/<area>/<tool>.ts` (+ `server/jsfl/<area>/<tool>.jsfl` if it drives Animate).
2. Register it in `tools/core/registry.ts`.
3. Test in `server/test/<area>/`; update `TOOLS.md`, `TOOLS.ja.md`.
