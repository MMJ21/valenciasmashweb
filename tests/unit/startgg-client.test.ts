import { describe, expect, it } from "vitest";
import { getRateLimitWait } from "@/modules/tournaments/infra/startgg-client";

describe("getRateLimitWait", () => {
  it("does not wait while under the sliding-window limit", () => {
    expect(getRateLimitWait([1_000, 2_000], 2_000, 3, 60_000)).toBe(0);
  });

  it("waits until the oldest request leaves the window", () => {
    expect(getRateLimitWait([1_000, 2_000, 3_000], 3_000, 3, 60_000)).toBe(58_000);
  });

  it("ignores requests outside the window", () => {
    expect(getRateLimitWait([1_000, 2_000, 3_000], 61_000, 3, 60_000)).toBe(0);
  });
});
