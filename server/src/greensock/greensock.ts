import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const GREEN_SOCK_VERSION = "12.1.5";
export const GREEN_SOCK_LICENSE_URL = "https://gsap.com/standard-license/";
const GREEN_SOCK_URL = `https://codeload.github.com/greensock/GreenSock-AS3/tar.gz/refs/tags/${GREEN_SOCK_VERSION}`;
/** Largest downloaded archive accepted, in bytes */
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
/** Time limit for extracting the archive, in milliseconds */
const TAR_TIMEOUT_MS = 60_000;

/** Converts a caught value to displayable text.
 * @param error Caught value
 * @returns Its message text
 */
function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** Checks for the installed GreenSock entry point next to a saved document.
 * @param folder Platform path of the document folder, or null when unsaved
 * @returns Whether com/greensock/TweenLite.as exists
 */
export function isGreensockInstalled(folder: string | null): boolean {
    return folder ? existsSync(join(folder, "com", "greensock", "TweenLite.as")) : false;
}

/** Downloads and installs the GreenSock-AS3 sources beside a saved document.
 * @param folder Platform path of the document folder
 * @returns Resolves after installation completes.
 */
export async function installGreensock(folder: string): Promise<void> {
    const packageDirectory = join(folder, "com");
    const destination = join(packageDirectory, "greensock");
    const tempDirectory = await mkdtemp(join(tmpdir(), "animate-mcp-greensock-"));
    // What this call created in the user's folder, removed again if the install fails.
    let createdPath: string | undefined;
    try {
        const archive = join(tempDirectory, "greensock.tar.gz");
        try {
            // Test seam: override the GitHub archive URL with a local HTTP server in tests.
            // shortcut: no proxy support, upgrade when users need proxy-aware downloads.
            const response = await fetch(process.env.ANIMATE_MCP_GREENSOCK_URL ?? GREEN_SOCK_URL, {
                signal: AbortSignal.timeout(60_000),
            });
            if (!response.ok) {
                throw new Error(`HTTP ${response.status} ${response.statusText}`);
            }
            await writeFile(archive, await readArchive(response));
        } catch (error) {
            throw new Error(`Download failed: ${errorMessage(error)}`);
        }

        await extractTar(archive, tempDirectory);
        const source = await findGreensockSource(tempDirectory);
        if (!source) {
            throw new Error("Extract failed: GreenSock-AS3 src/com/greensock folder not found");
        }

        try {
            // Returns the first directory it had to create, or undefined when com/ already existed.
            createdPath = await mkdir(packageDirectory, { recursive: true });
            // Non-recursive on purpose: a concurrent install makes this throw instead of being overwritten.
            await mkdir(destination);
            createdPath ??= destination;
            await cp(source, destination, { recursive: true });
        } catch (error) {
            throw new Error(`Install failed: ${errorMessage(error)}`);
        }
    } catch (error) {
        if (createdPath) {
            await rm(createdPath, { recursive: true, force: true });
        }
        throw error;
    } finally {
        await rm(tempDirectory, { recursive: true, force: true });
    }
}

/** Reads a response body, refusing an archive larger than the size cap.
 * @param response HTTP response to read
 * @returns Body bytes
 */
async function readArchive(response: Response): Promise<Uint8Array> {
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_ARCHIVE_BYTES) {
        throw new Error(`archive exceeds the ${MAX_ARCHIVE_BYTES} byte limit (content-length ${declared})`);
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of response.body ?? []) {
        total += chunk.length;
        if (total > MAX_ARCHIVE_BYTES) {
            throw new Error(`archive exceeds the ${MAX_ARCHIVE_BYTES} byte limit`);
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

/** Extracts a gzip tar archive with the system tar command.
 * @param archive Path to the downloaded archive
 * @param destination Directory to extract into
 * @returns Resolves after extraction completes.
 */
function extractTar(archive: string, destination: string): Promise<void> {
    return new Promise(
        /** Runs tar and resolves when the archive has been extracted.
         * @param resolve Resolves after successful extraction
         * @param reject Rejects when tar fails
         * @returns Nothing
         */
        (resolve, reject) => {
            const child = spawn("tar", ["-xzf", archive, "-C", destination], { stdio: ["ignore", "ignore", "pipe"] });
            const timer = setTimeout(
                /** Kills a tar that never finishes, so the install cannot hang forever.
                 * @returns Nothing
                 */
                () => {
                    child.kill("SIGKILL");
                    reject(new Error(`Extract failed: tar timed out after ${TAR_TIMEOUT_MS} ms`));
                },
                TAR_TIMEOUT_MS,
            );
            let stderr = "";
            child.stderr?.setEncoding("utf8");
            child.stderr?.on(
                "data",
                /** Accumulates tar's error output for a useful failure message.
                 * @param chunk Text from the tar process
                 * @returns Nothing
                 */
                (chunk: string) => {
                    stderr += chunk;
                },
            );
            child.on(
                "error",
                /** Converts process startup errors to a user-facing extraction error.
                 * @param error Process startup error
                 * @returns Nothing
                 */
                (error: NodeJS.ErrnoException) => {
                    clearTimeout(timer);
                    reject(
                        error.code === "ENOENT"
                            ? new Error("tar command not found")
                            : new Error(`Extract failed: ${error.message}`),
                    );
                },
            );
            child.on(
                "close",
                /** Resolves the process result or reports tar's stderr.
                 * @param code Process exit code, or null when terminated by a signal
                 * @returns Nothing
                 */
                (code) => {
                    clearTimeout(timer);
                    if (code === 0) {
                        resolve();
                    } else {
                        reject(new Error(`Extract failed: ${stderr.trim() || `tar exited with code ${String(code)}`}`));
                    }
                },
            );
        },
    );
}

/** Finds the expected GreenSock source directory in the extracted archive.
 * @param directory Extraction root
 * @returns Source directory path, or null if it is absent
 */
async function findGreensockSource(directory: string): Promise<string | null> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (!entry.isDirectory()) {
            continue;
        }
        const candidate = join(directory, entry.name, "src", "com", "greensock");
        try {
            if ((await stat(candidate)).isDirectory()) {
                return candidate;
            }
        } catch {
            // Continue searching the extracted top-level directories.
        }
    }
    return null;
}
