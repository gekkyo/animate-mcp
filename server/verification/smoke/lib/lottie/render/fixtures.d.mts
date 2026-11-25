export const WIDTH: number;
export const HEIGHT: number;
export function addTransformedSymbolFixture(
    runValue: (code: string, description: string) => Promise<unknown>,
    pathURI: string,
): Promise<string>;
