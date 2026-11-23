import assert from "node:assert/strict";
import { test } from "node:test";
import { addedUnverifiedLines } from "../../scripts/check-added-unverified.mjs";

test("only added unverified: lines are listed with their new-file line numbers", () => {
    const diff = [
        "diff --git a/docs/a.md b/docs/a.md",
        "--- a/docs/a.md",
        "+++ b/docs/a.md",
        "@@ -1,2 +1,3 @@",
        " context line",
        "+plain added line",
        "+a guess: unverified: needs a probe",
        "-removed unverified: line",
        "diff --git a/server/b.ts b/server/b.ts",
        "--- a/server/b.ts",
        "+++ b/server/b.ts",
        "@@ -10,0 +11,1 @@",
        "+// unverified: second file",
    ].join("\n");
    assert.deepEqual(addedUnverifiedLines(diff), [
        "docs/a.md:3: a guess: unverified: needs a probe",
        "server/b.ts:11: // unverified: second file",
    ]);
    // Long lines are cut to 200 characters of text, keeping the location prefix.
    const long = ["+++ b/a.md", "@@ -0,0 +1,1 @@", `+unverified: ${"x".repeat(300)}`].join("\n");
    const [entry] = addedUnverifiedLines(long);
    assert.equal(entry.length, "a.md:1: ".length + 200);
    // A deleted file has no added lines, and a clean diff yields nothing.
    assert.deepEqual(addedUnverifiedLines("+++ /dev/null\n@@ -1 +0,0 @@\n-unverified: gone"), []);
    assert.deepEqual(addedUnverifiedLines(""), []);
});
