import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  fetchSetsPage,
  fetchStandingsPage,
  fetchTournamentData,
} from "@/modules/tournaments/infra/startgg-import-api";

function clientWithResponse(response: unknown) {
  const calls: Array<{ readonly query: string; readonly variables: Record<string, unknown> }> = [];
  return {
    calls,
    client: {
      query: async <T>(
        query: string,
        schema: z.ZodType<T>,
        variables: Record<string, unknown> = {},
      ): Promise<T> => {
        calls.push({ query, variables });
        return schema.parse(response);
      },
    },
  };
}

describe("start.gg import queries", () => {
  it("loads tournament and event metadata using the normalized slug", async () => {
    const fixture = {
      tournament: {
        id: 11,
        name: "Torneo",
        slug: "tournament/torneo",
        startAt: 1_787_387_400,
        city: null,
        isOnline: false,
        state: 3,
        numAttendees: 20,
        events: [
          {
            id: 22,
            name: "Singles",
            videogame: { id: 1386 },
            entrantSizeMin: 1,
            numEntrants: 20,
          },
        ],
      },
    };
    const { client, calls } = clientWithResponse(fixture);
    const result = await fetchTournamentData(client, "tournament/torneo");

    expect(result.tournament?.id).toBe("11");
    expect(calls[0]?.variables).toEqual({ slug: "tournament/torneo" });
  });

  it("uses the verified 100-row standings page size", async () => {
    const { client, calls } = clientWithResponse({
      event: {
        standings: {
          pageInfo: { total: 1, totalPages: 1, perPage: 100 },
          nodes: [
            {
              placement: 1,
              entrant: {
                id: 31,
                participants: [{ player: { id: 41, gamerTag: "Player" } }],
              },
            },
          ],
        },
      },
    });
    const result = await fetchStandingsPage(client, "22", 1);

    expect(result.event?.standings.nodes).toHaveLength(1);
    expect(calls[0]?.variables).toEqual({ eventId: "22", page: 1, perPage: 100 });
    expect(calls[0]?.query).toContain("standings(query:");
  });

  it("uses the verified 49-row sets page size and maps the nested score shape", async () => {
    const { client, calls } = clientWithResponse({
      event: {
        sets: {
          pageInfo: { total: 1, totalPages: 1, perPage: 49 },
          nodes: [
            {
              id: 51,
              fullRoundText: "Winners Round 1",
              displayScore: "2 - 0",
              completedAt: 1_787_387_400,
              winnerId: 61,
              slots: [
                {
                  entrant: { id: 61, participants: [{ player: { id: 41, gamerTag: "A" } }] },
                  standing: { stats: { score: { value: "2" } } },
                },
                {
                  entrant: { id: 62, participants: [{ player: { id: 42, gamerTag: "B" } }] },
                  standing: { stats: { score: { value: "0" } } },
                },
              ],
            },
          ],
        },
      },
    });
    const result = await fetchSetsPage(client, "22", 1);

    expect(result.event?.sets.nodes[0]?.slots[0]?.standing?.stats?.score?.value).toBe("2");
    expect(calls[0]?.variables).toEqual({ eventId: "22", page: 1, perPage: 49 });
    expect(calls[0]?.query).toContain("sets(page:");
    expect(calls[0]?.query).not.toContain("sets(query:");
  });
});
