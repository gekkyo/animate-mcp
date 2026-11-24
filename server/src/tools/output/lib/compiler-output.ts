export type Diagnostic = {
    location: string;
    line?: number;
    column?: number;
    code?: string;
    message: string;
};

export type BuildResult = {
    ok: boolean;
    compilerOutput: "verified" | "unavailable" | "not_checked";
    errors: Diagnostic[];
    warnings: Diagnostic[];
    note?: string;
};

/** Parses compiler errors and warnings saved by Animate.
 * @param output Text written by fl.compilerErrors.save
 * @returns Deduplicated diagnostics, or throws when the compiler output is incomplete
 */
export function parseCompilerOutput(output: string): { errors: Diagnostic[]; warnings: Diagnostic[] } {
    const lines = output.split(/\r?\n/);
    const lastLine =
        lines
            .slice()
            .reverse()
            .find((line) => line.trim().length > 0)
            ?.trim() ?? "";
    // Animate appends localized error and warning totals; require that footer before trusting the listing.
    if (!/^\d+\D+,\s*\d+\D+$/.test(lastLine)) {
        throw new Error("Compiler output unavailable; retry publish");
    }

    const errors: Diagnostic[] = [];
    const warnings: Diagnostic[] = [];
    const seen = new Set<string>();
    for (const line of lines) {
        let severity: "error" | "warning" | null = null;
        if (line.startsWith("**Error**")) {
            severity = "error";
        } else if (line.startsWith("**Warning**")) {
            severity = "warning";
        }
        if (!severity) {
            continue;
        }
        const prefix = severity === "error" ? "**Error**" : "**Warning**";
        // Parse both English and Japanese compiler labels while preserving the source location and message.
        const match = /^\*\*(?:Error|Warning)\*\*\s*(.*?)\t(?:(?:Warning|警告):\s*)?([^:]+):\s*(.*)$/.exec(line);
        const parsed = match?.[1].trim() && match[2].trim() ? match : null;
        const location = parsed ? parsed[1] : "";
        const lineNumber = /(?:\bLine|行)\s+(\d+)/i.exec(location)?.[1];
        const columnNumber = /(?:\bColumn|列)\s+(\d+)/i.exec(location)?.[1];
        const diagnostic: Diagnostic = {
            location,
            ...(lineNumber ? { line: Number(lineNumber) } : {}),
            ...(columnNumber ? { column: Number(columnNumber) } : {}),
            code: parsed ? parsed[2].trim() : "",
            message: parsed ? parsed[3] : line.slice(prefix.length).trim(),
        };
        const key = `${severity}:${JSON.stringify(diagnostic)}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        (severity === "error" ? errors : warnings).push(diagnostic);
    }
    return { errors, warnings };
}
