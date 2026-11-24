import { type ChildProcess, spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import type { Launcher } from "./runner.js";

const IS_WINDOWS = process.platform === "win32";
/** Default time limit for the Animate process check, in milliseconds */
const DEFAULT_CHECK_TIMEOUT_MS = 5_000;

/**
 * Returns the newest "Adobe Animate <year>" in /Applications (2024 if none is found).
 * @returns App name to pass to `open -a`
 */
const installedMacApp = () => {
    try {
        const apps = readdirSync("/Applications")
            .filter(
                /** Keeps application directory names for Adobe Animate releases.
                 * @param name Application directory entry
                 * @returns Whether the entry names an Adobe Animate release
                 */
                (name) => /^Adobe Animate \d{4}$/.test(name),
            )
            .sort();
        return apps.at(-1) ?? "Adobe Animate 2024";
    } catch {
        return "Adobe Animate 2024";
    }
};

/** Returns the pgrep -f pattern for the Animate process (overridable for tests).
 * @returns pgrep pattern
 */
const macProcessPattern = () =>
    process.env.ANIMATE_MCP_PROCESS_PATTERN ?? "Adobe Animate [0-9]{4}\\.app/Contents/MacOS/Adobe Animate";

/**
 * Arms the timeout of one Animate process check, so a hung command cannot block Runs forever.
 * @param child Spawned process-check command
 * @param command Command name used in the timeout error
 * @param reject Rejects the check promise
 * @returns Timer to clear when the child settles
 */
function armCheckTimeout(child: ChildProcess, command: string, reject: (error: Error) => void): NodeJS.Timeout {
    // The override exists so tests can use a short limit; users never need to set it.
    const timeoutMs = Number(process.env.ANIMATE_MCP_PROCESS_CHECK_TIMEOUT_MS ?? DEFAULT_CHECK_TIMEOUT_MS);
    return setTimeout(
        /** Kills the check and reports that it did not answer in time.
         * @returns Nothing
         */
        () => {
            child.kill("SIGKILL");
            reject(new Error(`${command} timed out after ${timeoutMs} ms`));
        },
        timeoutMs,
    );
}

/**
 * Returns the .app bundle of the running Animate, so a Run never starts a second installed version.
 * @returns Absolute .app path, or undefined when none is found or pgrep fails
 */
const runningMacApp = () =>
    new Promise<string | undefined>(
        /** Resolves with the first running Animate bundle path.
         * @param resolve Resolves with the bundle path or undefined
         * @returns Nothing
         */
        (resolve) => {
            let output = "";
            const child = spawn("pgrep", ["-lf", macProcessPattern()], { stdio: ["ignore", "pipe", "ignore"] });
            child.stdout.on(
                "data",
                /** Appends a pgrep output chunk.
                 * @param chunk Output bytes to append
                 * @returns Nothing
                 */
                (chunk) => {
                    output += chunk;
                },
            );
            child.once("error", () => resolve(undefined));
            child.once(
                "close",
                /** Extracts the bundle path from "pid /path/X.app/Contents/MacOS/...".
                 * @returns Nothing
                 */
                () => resolve(/(\/[^\n]*?\.app)\/Contents\/MacOS\//.exec(output)?.[1]),
            );
        },
    );

/**
 * Creates a Launcher that opens a Run file in Animate. Success means exit code 0.
 * @returns Launcher that opens runFile (absolute path of the Run file); the returned Promise<void> resolves when the launch command exits normally and rejects on failure or abnormal exit
 */
export function launcher(): Launcher {
    // For tests: a fake Animate
    const custom = process.env.ANIMATE_MCP_LAUNCH_COMMAND;
    // Windows opens via the .jsfl association (Animate); macOS names the app explicitly
    let command: string;
    let args: string[];
    if (custom) {
        [command, args] = [custom, []];
    } else if (IS_WINDOWS) {
        [command, args] = ["cmd", ["/c", "start", ""]];
    } else {
        [command, args] = ["open", []];
    }
    const isMac = !custom && !IS_WINDOWS;
    return (
        /** Opens the Run file with the selected launch command.
         * @param runFile Absolute path of the Run file
         * @param signal Aborts the launch and kills its child process when the Run deadline expires
         * @returns Resolves when the launch command exits normally; rejects on launch failure or abnormal exit
         */
        async (runFile, signal) => {
            // Target the running Animate; the newest installed one is only a fallback.
            const launchArgs = isMac ? ["-a", (await runningMacApp()) ?? installedMacApp()] : args;
            return new Promise<void>(
                /** Settles according to the launch command's exit status.
                 * @param resolve Resolves after a successful launch
                 * @param reject Rejects when spawning fails or the command exits abnormally
                 * @returns Nothing
                 */
                (resolve, reject) => {
                    const child = spawn(command, [...launchArgs, runFile], { stdio: "ignore", signal });
                    child.once("error", reject);
                    child.once(
                        "exit",
                        /** Resolves or rejects based on the child process exit code.
                         * @param code Child process exit code, or null when terminated by a signal
                         * @returns Nothing
                         */
                        (code) => (code === 0 ? resolve() : reject(new Error(`Launcher exited with code ${code}`))),
                    );
                },
            );
        }
    );
}

/**
 * Tells whether Animate is running. pgrep -f matches the whole command line, and the pattern can be overridden for tests.
 * @returns Promise<boolean>, true when running (rejects when pgrep cannot be run or the check times out)
 */
function isAnimateRunning(): Promise<boolean> {
    if (IS_WINDOWS) {
        // tasklist exits 0 even with no match, so check whether the output contains the process name (the image name can be overridden by an env var)
        const image = process.env.ANIMATE_MCP_PROCESS_PATTERN ?? "Animate.exe";
        return new Promise(
            /** Resolves whether the matching process is listed.
             * @param resolve Resolves with the process-presence result
             * @param reject Rejects if tasklist cannot be started
             * @returns Nothing
             */
            (resolve, reject) => {
                let output = "";
                const child = spawn("tasklist", ["/FI", `IMAGENAME eq ${image}`, "/NH"], {
                    stdio: ["ignore", "pipe", "ignore"],
                });
                const timer = armCheckTimeout(child, "tasklist", reject);
                child.stdout.on(
                    "data",
                    /** Appends a tasklist output chunk for the process check.
                     * @param chunk Output bytes to append
                     * @returns Nothing
                     */
                    (chunk) => {
                        output += chunk;
                    },
                );
                child.once("error", (error) => {
                    clearTimeout(timer);
                    reject(error);
                });
                // "close" (not "exit") fires after stdout is fully read
                child.once(
                    "close",
                    /**
                     * Resolves whether tasklist output contains the process image.
                     * @returns Nothing.
                     */
                    () => {
                        clearTimeout(timer);
                        resolve(output.toLowerCase().includes(image.toLowerCase()));
                    },
                );
            },
        );
    }
    const pattern = macProcessPattern();
    return new Promise(
        /** Resolves whether pgrep found a matching process.
         * @param resolve Resolves with the process-presence result
         * @param reject Rejects if pgrep cannot be started
         * @returns Nothing
         */
        (resolve, reject) => {
            const child = spawn("pgrep", ["-f", pattern], { stdio: "ignore" });
            const timer = armCheckTimeout(child, "pgrep", reject);
            child.once("error", (error) => {
                clearTimeout(timer);
                reject(error);
            });
            child.once(
                "exit",
                /** Resolves based on pgrep's exit status.
                 * @param code pgrep exit code
                 * @returns Whether pgrep found a matching process
                 */
                (code) => {
                    clearTimeout(timer);
                    resolve(code === 0);
                },
            );
        },
    );
}

export { installedMacApp, isAnimateRunning };
