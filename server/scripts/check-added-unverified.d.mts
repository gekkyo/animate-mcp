export type UnverifiedGrowth = {
    file: string;
    added: number;
    removed: number;
    lines: Array<{ line: number; text: string }>;
};

export function unverifiedGrowth(diffText: string): UnverifiedGrowth[];
