import assert from "node:assert/strict";
import { test } from "node:test";
import { unverifiedGrowth } from "../../scripts/check-added-unverified.mjs";

test("unverified: growth counts labels per file, not per added line", () => {
    const diff = [
        "diff --git a/docs/a.md b/docs/a.md",
        "--- a/docs/a.md",
        "+++ b/docs/a.md",
        "@@ -1,3 +1,4 @@",
        " context line",
        "+plain added line",
        "+a guess: unverified: needs a probe",
        "-removed unverified: line",
        "+another unverified: claim",
        "diff --git a/docs/b.md b/docs/b.md",
        "--- a/docs/b.md",
        "+++ b/docs/b.md",
        "@@ -40,1 +40,1 @@",
        "-a long paragraph with one unverified: label",
        "+a long paragraph with one unverified: label and a rewrite",
        "diff --git a/server/c.ts b/server/c.ts",
        "--- a/server/c.ts",
        "+++ b/server/c.ts",
        "@@ -10,0 +11,1 @@",
        "+// unverified: second file",
    ].join("\n");
    assert.deepEqual(unverifiedGrowth(diff), [
        {
            file: "docs/a.md",
            added: 2,
            removed: 1,
            lines: [
                { line: 3, text: "a guess: unverified: needs a probe" },
                { line: 4, text: "another unverified: claim" },
            ],
        },
        {
            file: "server/c.ts",
            added: 1,
            removed: 0,
            lines: [{ line: 11, text: "// unverified: second file" }],
        },
    ]);
    // A modified line that keeps a pre-existing label has no growth: the same label was removed.
    assert.deepEqual(
        unverifiedGrowth(
            ["+++ b/docs/a.md", "@@ -40,1 +40,1 @@", "-one unverified: label", "+one unverified: label edited"].join(
                "\n",
            ),
        ),
        [],
    );
    // Two occurrences on one added line count twice, and the text is cut to 200 characters.
    const long = ["+++ b/a.md", "@@ -0,0 +1,1 @@", `+unverified: x unverified: ${"x".repeat(300)}`].join("\n");
    const [entry] = unverifiedGrowth(long);
    assert.equal(entry.added, 2);
    assert.equal(entry.lines[0].line, 1);
    assert.equal(entry.lines[0].text.length, 200);
    // A deleted file has no added lines, and a clean diff yields nothing.
    assert.deepEqual(unverifiedGrowth("+++ /dev/null\n@@ -1 +0,0 @@\n-unverified: gone"), []);
    assert.deepEqual(unverifiedGrowth(""), []);
});
