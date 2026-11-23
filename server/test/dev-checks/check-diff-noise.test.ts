import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNumstat, whitespaceOnlyFiles } from "../../scripts/check-diff-noise.mjs";

test("whitespace-only diff lines are reported per file above the threshold", () => {
    // 12 added lines vanish under -w: whitespace-only noise above the default 10-line threshold.
    const plain = ["12\t0\tserver/noise.ts", "4\t2\tfile-retained.ts", "-\t-\tasset.png"].join("\n");
    const ignoreWhitespace = ["0\t0\tserver/noise.ts", "4\t2\tfile-retained.ts", "-\t-\tasset.png"].join("\n");
    assert.deepEqual(whitespaceOnlyFiles(plain, ignoreWhitespace), ["server/noise.ts"]);
    // A file at the threshold stays accepted, and binary entries are ignored.
    assert.deepEqual(whitespaceOnlyFiles("10\t0\ta.ts", "0\t0\ta.ts"), []);
    assert.deepEqual(parseNumstat("-\t-\tasset.png").size, 0);
});

test("a real change with unchanged line counts is not diff noise", () => {
    const plain = "20\t10\tserver/real.ts";
    assert.deepEqual(whitespaceOnlyFiles(plain, plain), []);
    // A file missing from the whitespace-insensitive diff counts all its lines as noise.
    assert.deepEqual(whitespaceOnlyFiles("11\t0\tgone.ts", ""), ["gone.ts"]);
});
