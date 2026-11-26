export function countOccurrences(text: string, snippet: string): number;
export function classifySurvivors(
    survivors: string[],
    equivalence: Record<string, { category?: string; reason?: string }>,
): { equivalent: string[]; unclassified: string[] };
export function refusesWorktree(root: string, allowWorktree: boolean): boolean;
export interface MutationOptions {
    root: string;
    logs: string;
    report: string;
    tests: string[];
    mutations: string;
    equivalence: string;
    allowWorktree: boolean;
}
export function parseArguments(argv: string[]): MutationOptions;
