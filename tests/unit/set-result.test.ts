import { describe, expect, it } from "vitest";
import { isDisqualifiedSet, normalizeSetScore } from "@/modules/tournaments/domain/set-result";

describe("start.gg set DQ mapping", () => {
  it("recognizes the exact DQ display score", () => {
    expect(isDisqualifiedSet("DQ", [null, null])).toBe(true);
    expect(isDisqualifiedSet(" dq ", [null, null])).toBe(true);
  });

  it("recognizes a negative slot score as a DQ", () => {
    expect(isDisqualifiedSet("", ["-1", null])).toBe(true);
  });

  it("does not classify ordinary display scores as DQ", () => {
    expect(isDisqualifiedSet("DQFan 2 - Player 0", [2, 0])).toBe(false);
    expect(isDisqualifiedSet("2 - 0", ["2", "0"])).toBe(false);
  });

  it("does not store a negative DQ sentinel as a game score", () => {
    expect(normalizeSetScore("-1")).toBeNull();
    expect(normalizeSetScore(2)).toBe(2);
    expect(normalizeSetScore("not a score")).toBeNull();
  });
});
