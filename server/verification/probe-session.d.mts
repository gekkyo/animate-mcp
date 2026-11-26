export type ProbeClient = {
    callTool(request: { name: string; arguments: unknown }): Promise<Record<string, unknown>>;
    close(): Promise<void>;
};
export type Probe = {
    runDir: string;
    summary: Record<string, unknown>;
    call(name: string, args: unknown): Promise<Record<string, unknown>>;
    runJsfl(code: string, operation: string): Promise<unknown>;
    ensureNoDocuments(where: string): Promise<unknown>;
    sha(bytes: string | Uint8Array): string;
    check(name: string, pass: unknown, detail?: unknown): boolean;
    track(uri: string): void;
    closeDocument(): Promise<string>;
    expectUnchanged<T>(options: { stateCode: string; flaPath: string }, work: () => Promise<T>): Promise<T>;
};
export function sha(bytes: string | Uint8Array): string;
export function runProbe(
    options: { runDir: string; summary?: Record<string, unknown>; client?: ProbeClient },
    body: (probe: Probe) => Promise<void>,
): Promise<Record<string, unknown>>;
