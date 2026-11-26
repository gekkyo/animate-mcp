import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { classifySurvivors, countOccurrences, parseArguments, refusesWorktree } from "../../scripts/mutation-check.mjs";

test("mutation driver counts exact snippets", () => {
    assert.equal(countOccurrences("a b a b a", "a"), 3);
    assert.equal(countOccurrences("abc", "zz"), 0);
    assert.equal(countOccurrences("abc", ""), 0);
});

test("mutation driver classifies survivors with the equivalence data", () => {
    const equivalence = { known: { category: "equivalent", reason: "overlap" } };
    assert.deepEqual(classifySurvivors(["known"], equivalence), { equivalent: ["known"], unclassified: [] });
    assert.deepEqual(classifySurvivors(["unknown"], equivalence), { equivalent: [], unclassified: ["unknown"] });
    assert.deepEqual(classifySurvivors(["noreason"], { noreason: { category: "equivalent" } }), {
        equivalent: [],
        unclassified: ["noreason"],
    });
});

test("mutation driver refuses a git worktree unless allowed", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mutation-root-"));
    try {
        assert.equal(refusesWorktree(directory, false), false);
        await mkdir(join(directory, ".git"));
        assert.equal(refusesWorktree(directory, false), true);
        assert.equal(refusesWorktree(directory, true), false);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test("mutation driver parses the focused-test and path options", () => {
    const options = parseArguments(["--root", "/tmp/copy", "--tests", "a.test.ts,b.test.ts", "--allow-worktree"]);
    assert.equal(options.root, "/tmp/copy");
    assert.deepEqual(options.tests, ["a.test.ts", "b.test.ts"]);
    assert.equal(options.allowWorktree, true);
    assert.match(options.report, /mutation-report\.json$/);
    assert.equal(parseArguments([]).tests.length, 3);
});
