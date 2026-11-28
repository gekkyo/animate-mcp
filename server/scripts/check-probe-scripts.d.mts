export function findProbeScripts(targets?: string[], root?: string): Promise<string[]>;
export function lintProbeScripts(
    files: string[],
    cwd?: string,
): Promise<{
    files: number;
    errors: { file: string; line: number | undefined; ruleId: string | null; message: string }[];
}>;
export function findSmokeScripts(root?: string): Promise<string[]>;
export function findJsflJson(source: string): number[];
export function findDuplicatedHelpers(source: string): { line: number; name: string }[];
