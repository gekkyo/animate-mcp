// Offline lottie-web rendering helpers for the Lottie smoke scenario and tween runner (not in CI).
import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";
import { compareLottieFrames } from "../../smoke-lib.mjs";

export const PLAYER_VERSION = "5.13.0";
export const PLAYER_SHA256 = "2eb762973aec914d981f426123040bfac9d26217239605e225ddc7cee17618ac";
export const DOTLOTTIE_VERSION = "0.83.2";
export const DOTLOTTIE_SHA256 = "3c2e97589baa386ff4e5cb4d879c92cd06db5a01f19c038ab9a2442497be85d8";
export const DOTLOTTIE_WASM_SHA256 = "70c460be2e3723737823562727526eda36d4f115b947d0c24a11715951d752f8";

/** Loads an exported animation into the pinned lottie-web player in an offline headless Chrome page.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param use Callback receiving the loaded page and the player's reported version.
 * @param renderer lottie-web renderer, `svg` (default) or `canvas`.
 * @returns The callback's result, after the browser is closed.
 */
export async function withLottiePlayer(animation, playerBytes, browserPath, use, renderer = "svg") {
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: animation.w, height: animation.h },
            deviceScaleFactor: 1,
            serviceWorkers: "block",
        });
        await page.route("**/*", (route) => route.abort("blockedbyclient"));
        await page.setContent(
            `<div id="stage" style="width:${animation.w}px;height:${animation.h}px;background:white"></div>`,
        );
        await page.addScriptTag({ content: playerBytes.toString("utf8") });
        await page.evaluate((name) => {
            globalThis.__lottieRenderer = name;
        }, renderer);
        await page.evaluate((data) => {
            globalThis.__lottieStatus = "loading";
            const instance = globalThis.lottie.loadAnimation({
                container: globalThis.document.getElementById("stage"),
                renderer: globalThis.__lottieRenderer,
                loop: false,
                autoplay: false,
                animationData: data,
            });
            globalThis.__lottie = instance;
            instance.setSubframe(false);
            instance.addEventListener(
                "DOMLoaded",
                () => {
                    globalThis.__lottieStatus = "loaded";
                },
                { once: true },
            );
            instance.addEventListener(
                "data_failed",
                () => {
                    globalThis.__lottieStatus = "failed:data_failed";
                },
                { once: true },
            );
            if (instance.isLoaded) {
                globalThis.__lottieStatus = "loaded";
            }
        }, animation);
        await page.waitForFunction(() => globalThis.__lottieStatus !== "loading", undefined, { timeout: 10000 });
        const loadStatus = await page.evaluate(() => globalThis.__lottieStatus);
        assert.equal(loadStatus, "loaded", `lottie-web load failed: ${loadStatus}`);
        // unverified: the pinned SHA-256 is the version guard; lottie.version is only recorded as the bundle reports it.
        const playerVersion = (await page.evaluate(() => globalThis.lottie.version)) ?? PLAYER_VERSION;
        return await use(page, playerVersion);
    } finally {
        await browser?.close();
    }
}

/** Renders one frame of the loaded animation.
 * @param page Page returned by withLottiePlayer.
 * @param frame Zero-based animation frame.
 * @returns Decoded PNG of the stage.
 */
export async function renderLottieFrame(page, frame) {
    await page.evaluate((index) => globalThis.__lottie.goToAndStop(index, true), frame);
    return PNG.sync.read(await page.locator("#stage").screenshot({ omitBackground: false }));
}

/** Loads an exported animation into the pinned dotLottie web player in an offline headless Chrome page.
 * The page imports the pinned jsDelivr URLs, which the route handler fulfills from the local bytes;
 * every other request is blocked, so the run stays offline and deterministic.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local dotLottie-web ESM bundle.
 * @param wasmBytes Pinned local dotLottie WASM binary.
 * @param browserPath Local Chrome executable.
 * @param use Callback receiving the loaded page.
 * @returns The callback's result, after the browser is closed.
 */
export async function withDotLottiePlayer(animation, playerBytes, wasmBytes, browserPath, use) {
    const jsUrl = `https://cdn.jsdelivr.net/npm/@lottiefiles/dotlottie-web@${DOTLOTTIE_VERSION}/dist/index.js`;
    const wasmUrl = `https://cdn.jsdelivr.net/npm/@lottiefiles/dotlottie-web@${DOTLOTTIE_VERSION}/dist/dotlottie-player.wasm`;
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: browserPath });
        const page = await browser.newPage({
            viewport: { width: animation.w, height: animation.h },
            deviceScaleFactor: 1,
            serviceWorkers: "block",
        });
        await page.route("**/*", async (route) => {
            const url = route.request().url();
            if (url === jsUrl) {
                await route.fulfill({ body: playerBytes, contentType: "text/javascript" });
            } else if (url === wasmUrl) {
                await route.fulfill({ body: wasmBytes, contentType: "application/wasm" });
            } else {
                await route.abort("blockedbyclient");
            }
        });
        await page.setContent(
            `<div id="stage" style="width:${animation.w}px;height:${animation.h}px;background:white">` +
                `<canvas id="canvas" width="${animation.w}" height="${animation.h}"></canvas></div>` +
                `<script type="module">import { DotLottie } from "${jsUrl}";` +
                `globalThis.DotLottie = DotLottie; DotLottie.setWasmUrl("${wasmUrl}"); globalThis.__dotReady = true;</script>`,
        );
        await page.waitForFunction(() => globalThis.__dotReady === true, undefined, { timeout: 30000 });
        await page.evaluate((data) => {
            globalThis.__dotStatus = "loading";
            const player = new globalThis.DotLottie({
                canvas: globalThis.document.getElementById("canvas"),
                data,
                autoplay: false,
                loop: false,
                useFrameInterpolation: false,
            });
            globalThis.__dot = player;
            player.addEventListener(
                "load",
                () => {
                    globalThis.__dotStatus = "loaded";
                },
                { once: true },
            );
            player.addEventListener(
                "loadError",
                () => {
                    globalThis.__dotStatus = "failed:loadError";
                },
                { once: true },
            );
        }, animation);
        await page.waitForFunction(() => globalThis.__dotStatus !== "loading", undefined, { timeout: 30000 });
        const loadStatus = await page.evaluate(() => globalThis.__dotStatus);
        assert.equal(loadStatus, "loaded", `dotLottie load failed: ${loadStatus}`);
        return await use(page);
    } finally {
        await browser?.close();
    }
}

/** Renders one frame of the loaded dotLottie animation; `setFrame` paints synchronously.
 * @param page Page returned by withDotLottiePlayer.
 * @param frame Zero-based animation frame.
 * @returns Decoded PNG of the canvas with true alpha (transparent background, partial coverage kept).
 */
export async function renderDotLottieFrame(page, frame) {
    await page.evaluate((index) => globalThis.__dot.setFrame(index), frame);
    const dataUrl = await page.evaluate(() => globalThis.document.getElementById("canvas").toDataURL("image/png"));
    return PNG.sync.read(Buffer.from(dataUrl.split(",")[1], "base64"));
}

/** Renders the exported animation offline and compares all frames.
 * @param animation Lottie JSON document.
 * @param playerBytes Pinned local lottie-web bundle.
 * @param browserPath Local Chrome executable.
 * @param animateFrames Animate reference PNG paths.
 * @param paths Output, rendered, difference and log paths, plus the frame count.
 * @returns Per-frame comparison records and player metadata.
 */
export async function renderAndCompare(animation, playerBytes, browserPath, animateFrames, paths) {
    const frames = [];
    return withLottiePlayer(animation, playerBytes, browserPath, async (page, playerVersion) => {
        await writeFile(
            join(paths.outputDir, "player.json"),
            `${JSON.stringify({ pinnedVersion: PLAYER_VERSION, reportedVersion: playerVersion, sha256: PLAYER_SHA256 }, null, 2)}\n`,
        );
        for (let frame = 0; frame < paths.frameCount; frame++) {
            const frameName = `frame-${String(frame).padStart(2, "0")}.png`;
            const renderedPath = join(paths.renderedDir, frameName);
            const differencePath = join(paths.differenceDir, frameName);
            const rendered = await renderLottieFrame(page, frame);
            await writeFile(renderedPath, PNG.sync.write(rendered));
            const expected = PNG.sync.read(await readFile(animateFrames[frame]));
            const comparison = compareLottieFrames(expected, rendered);
            await writeFile(differencePath, PNG.sync.write(comparison.difference));
            const record = {
                frame,
                animatePng: animateFrames[frame],
                lottiePng: renderedPath,
                differencePng: differencePath,
                metrics: comparison.metrics,
                errors: comparison.errors,
                status: comparison.errors.length ? "fail" : "pass",
            };
            frames.push(record);
            await appendFile(paths.logPath, `${JSON.stringify({ event: "frame-comparison", ...record })}\n`);
            if (comparison.errors.length) {
                const error = new Error(`Frame ${frame} comparison failed: ${comparison.errors.join("; ")}`);
                error.frames = frames;
                error.playerVersion = playerVersion;
                throw error;
            }
        }
        return { frames, playerVersion };
    });
}
