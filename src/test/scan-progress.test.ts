import { describe, expect, it } from "vitest";

import { estimateRemainingSeconds, updateScanPause } from "@/lib/scan-progress";

describe("scan time estimates", () => {
  it("does not count time spent paused in the remaining-time estimate", () => {
    const running = { startedAt: 1_000, initialCount: 0, pausedMs: 0 };
    const paused = updateScanPause(running, true, 2_000);

    expect(estimateRemainingSeconds(paused, 1, 1, 10_000)).toBe(1);

    const resumed = updateScanPause(paused, false, 10_000);
    expect(estimateRemainingSeconds(resumed, 1, 1, 11_000)).toBe(2);
  });
});