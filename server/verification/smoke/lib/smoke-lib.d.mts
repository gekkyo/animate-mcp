export function createSavedHtmlCanvasDocument(
    runJsfl: (args: { code: string }) => Promise<unknown>,
    fileUri: string,
): Promise<{ name: string; pathURI: string }>;
export function whiteForeground(png: { width: number; height: number; data: ArrayLike<number> }): {
    rgb: Uint8Array;
    mask: Uint8Array;
};
export function toolHandler(
    register: (server: {
        registerTool: (
            _name: string,
            _config: { annotations?: { readOnlyHint?: boolean } },
            callback: (...args: unknown[]) => unknown,
        ) => unknown;
    }) => unknown,
    checkModal?: () => unknown,
    call?: (entranceName: string, requestArgs: unknown) => Promise<unknown>,
): (...args: unknown[]) => Promise<unknown>;
