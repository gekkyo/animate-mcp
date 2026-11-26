export function probeCitationWarnings(markdown: string): string[];
export function abbreviatedCitationWarnings(markdown: string): string[];
export function badRunCitationWarnings(markdown: string, existingRuns?: Set<string> | null): string[];
