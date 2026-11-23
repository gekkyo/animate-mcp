// Tween smoke fixture layout and the JSFL that authors it (not in CI).
// Shared by the scenario, the replay runner and the offline tween-render assertions.

import { CLASSIC_FIXTURES } from "./fixtures-classic.mjs";
import { GROUP_FIXTURES } from "./fixtures-groups.mjs";
import { INSTANCE_FIXTURES } from "./fixtures-instances.mjs";

// Tween layers live in two documents so a bulk stage read in one cannot leave the other stale (docs/animate-quirks.md).
// Each spec also creates its layer; specs[0] is the base layer and the rest stack above it in order.
export const TWEEN_FIXTURES = {
    ...CLASSIC_FIXTURES,
    ...GROUP_FIXTURES,
    ...INSTANCE_FIXTURES,
};

export { buildTweenFixtureCode, tweenKeysForExport } from "./fixtures-jsfl.mjs";
export { TWEEN_FRAME_COUNT } from "./fixtures-shared.mjs";
