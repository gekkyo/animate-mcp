type RunValue = (code: string, operation: string) => Promise<unknown>;
export function createLongSymbolFixture(runValue: RunValue, pathURI: string): Promise<unknown>;
export function shearLongSymbolInstance(runValue: RunValue, pathURI: string): Promise<void>;
export function createLongRangeFixture(runValue: RunValue, pathURI: string): Promise<void>;
