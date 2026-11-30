import { describe, expect, it } from "vitest";
import { startggUserSlugSchema } from "@/modules/players/domain/startgg-link";

describe("startggUserSlugSchema", () => {
  it.each([
    ["user/2ee9b1d9", "user/2ee9b1d9"],
    ["2ee9b1d9", "user/2ee9b1d9"],
    ["https://www.start.gg/user/2ee9b1d9", "user/2ee9b1d9"],
    ["https://start.gg/user/2ee9b1d9/profile", "user/2ee9b1d9"],
  ])("normalizes %s", (input, slug) => {
    expect(startggUserSlugSchema.parse(input)).toBe(slug);
  });

  it("rejects URLs outside start.gg", () => {
    expect(startggUserSlugSchema.safeParse("https://start.gg.example/user/alice").success).toBe(
      false,
    );
  });

  it("rejects non-user routes and malformed slugs", () => {
    expect(startggUserSlugSchema.safeParse("https://start.gg/tournament/event").success).toBe(
      false,
    );
    expect(startggUserSlugSchema.safeParse("user/name/extra").success).toBe(false);
  });
});
