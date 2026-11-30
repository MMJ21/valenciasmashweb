import { describe, expect, it } from "vitest";
import { z } from "zod";
import { previewTournament } from "@/modules/tournaments/application/preview-tournament";
import { tournamentInputSchema } from "@/modules/tournaments/domain/tournament-input";

describe("tournamentInputSchema", () => {
  it.each([
    ["project-x-4-fiesta-en-la-piscina", "tournament/project-x-4-fiesta-en-la-piscina"],
    ["tournament/project-x-4-fiesta-en-la-piscina", "tournament/project-x-4-fiesta-en-la-piscina"],
    [
      "https://www.start.gg/tournament/project-x-4-fiesta-en-la-piscina/details",
      "tournament/project-x-4-fiesta-en-la-piscina",
    ],
    [
      "HTTPS://www.start.gg/tournament/project-x-4-fiesta-en-la-piscina/details",
      "tournament/project-x-4-fiesta-en-la-piscina",
    ],
  ])("normalizes %s", (tournament, slug) => {
    expect(tournamentInputSchema.parse({ tournament })).toEqual({ tournament: slug });
  });

  it("rejects URLs outside start.gg", () => {
    expect(
      tournamentInputSchema.safeParse({ tournament: "https://start.gg.example/tournament/foo" })
        .success,
    ).toBe(false);
  });

  it("rejects malformed slugs", () => {
    expect(tournamentInputSchema.safeParse({ tournament: "tournament/foo/bar" }).success).toBe(
      false,
    );
  });
});

describe("previewTournament", () => {
  it("keeps Smash Ultimate events and reports ignored events", async () => {
    const data = {
      tournament: {
        id: 1,
        name: "Torneo",
        slug: "tournament/torneo",
        startAt: 1_787_387_400,
        city: "Xirivella",
        isOnline: false,
        state: 3,
        numAttendees: 150,
        events: [
          { id: 2, name: "Singles", videogame: { id: 1386 }, entrantSizeMin: 1, numEntrants: 100 },
          { id: 3, name: "Dobles", videogame: { id: 1386 }, entrantSizeMin: 2, numEntrants: 50 },
          { id: 4, name: "Otro juego", videogame: { id: 1 }, entrantSizeMin: 1, numEntrants: 50 },
        ],
      },
    };
    const client = {
      query: async <T>(_query: string, schema: z.ZodType<T>): Promise<T> => schema.parse(data),
    };

    await expect(previewTournament(client, "tournament/torneo")).resolves.toMatchObject({
      id: "1",
      events: [{ id: "2", name: "Singles", videogameId: "1386" }],
      ignoredEvents: 2,
      url: "https://www.start.gg/tournament/torneo",
    });
  });

  it("returns null when start.gg has no matching tournament", async () => {
    const client = {
      query: async <T>(_query: string, schema: z.ZodType<T>): Promise<T> =>
        schema.parse({ tournament: null }),
    };
    await expect(previewTournament(client, "tournament/missing")).resolves.toBeNull();
  });
});
