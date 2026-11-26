// Runs the full test suite (or the patterns given as arguments) and prints only the test runner's
// `tests|pass|fail|skipped` summary lines (`ℹ` on Node 25, `#` TAP on Node 22); the test exit code is preserved.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tsxCli = require.resolve("tsx/cli");
const patterns = process.argv.slice(2);
const child = spawn(
    process.execPath,
    [tsxCli, "--test", ...(patterns.length ? patterns : ["server/test/**/*.test.ts"])],
    {
        // stderr stays visible so a crash that prints no summary is still diagnosable.
        stdio: ["ignore", "pipe", "inherit"],
    },
);

const summary = /^(?:ℹ|#) (tests|pass|fail|skipped)\b/;
let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
        if (summary.test(line)) {
            console.log(line);
        }
    }
});
child.on("close", (code) => {
    if (buffer && summary.test(buffer)) {
        console.log(buffer);
    }
    process.exitCode = code ?? 1;
});
