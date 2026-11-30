import { describe, expect, it } from "vitest";
import { hasCompletedEveryPage } from "@/modules/tournaments/domain/import-progress";

describe("hasCompletedEveryPage", () => {
  it("requires every page number, not just a matching count", () => {
    expect(hasCompletedEveryPage({ totalPages: 3, completedPages: [1, 2, 3] })).toBe(true);
    expect(hasCompletedEveryPage({ totalPages: 3, completedPages: [1, 3, 3] })).toBe(false);
  });

  it("treats a zero-page connection as complete after its empty first-page probe", () => {
    expect(hasCompletedEveryPage({ totalPages: 0, completedPages: [] })).toBe(false);
    expect(hasCompletedEveryPage({ totalPages: 0, completedPages: [1] })).toBe(true);
  });

  it("does not consider unknown progress complete", () => {
    expect(hasCompletedEveryPage(undefined)).toBe(false);
  });
});
