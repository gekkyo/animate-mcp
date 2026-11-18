---
status: proposed
---

# List three Entrances instead of one MCP tool per tool

The Server's `tools/list` plus `instructions` costs about 46 KB on every client turn and grows with each new tool. We will list only `search_tools`, `execute_readonly` and `execute_write` (plus `run_jsfl`, kept direct so it can be denied on its own). A compact name list in `instructions` tells the model what exists; `search_tools` returns a tool's full description, guidance and schema; the execute Entrance is chosen automatically from the tool's `readOnlyHint`. Target: initial definitions at or under 25% of today's bytes, enforced by a test. Ships in the next 0.x minor as a breaking change.

## Considered Options

- **Keep per-tool listing, trim schemas** (done: `$ref` reuse saved ~10%; description trims saved ~134 B): too little.
- **Direct tools stay, add `search_tools` only**: saves nothing, since the list is unchanged.
- **Rely on Claude Code's native MCP ToolSearch**: not available on OpenCode, Codex or Claude Desktop.
- **Opt-in switch with both modes**: contradicts the goal of no client-side configuration, and doubles maintenance.
- **One generic `execute_tool`**: loses read-only vs write approval separation.

## Consequences

- Clients can no longer allow or deny individual tools (except `run_jsfl`); approval is per Entrance.
- A model that executes without searching can miss tool-local warnings; execute errors return the schema and warnings to compensate.
- Existing per-tool tests keep the direct registration as an internal path; Entrance behaviour gets its own integration tests.
- Existing user permission rules naming individual tools (e.g. `mcp__animate__publish`) break; the CHANGELOG must say so.
