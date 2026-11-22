import assert from "node:assert/strict";
import { test } from "node:test";
import { duplicateFunctions } from "../../scripts/check-jsfl-duplicate-functions.mjs";

test("a JSFL function defined in two files is a duplicate", () => {
    const duplicates = duplicateFunctions({
        "export-lottie.jsfl": "    function helper() {\n}\n    function only_here() {\n}",
        "tween-group.jsfl": "function helper() {\n}\nfunction other() {\n}",
        "shared.jsfl": "// no definitions\n",
    });
    assert.deepEqual(duplicates, [{ name: "helper", files: ["export-lottie.jsfl", "tween-group.jsfl"] }]);
});

test("repeating a function in one file stays accepted, and names allow $ and _", () => {
    assert.deepEqual(
        duplicateFunctions({
            "a.jsfl": "function $same_1() {\n}\nfunction $same_1() {\n}",
            "b.jsfl": "function different() {\n}",
        }),
        [],
    );
});
