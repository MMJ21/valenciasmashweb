import { z } from "zod";
import type { StartggClient } from "./startgg-client";

const externalId = z.union([z.string(), z.number()]).transform(String);
const scoreValue = z.union([z.string(), z.number()]).nullable();
const pageInfoSchema = z.object({
  total: z.number().nullable(),
  totalPages: z.number().nullable(),
  perPage: z.number().positive().nullable(),
});
const playerSchema = z.object({ id: externalId, gamerTag: z.string().nullable() }).nullable();
const participantSchema = z.object({ player: playerSchema });
const entrantSchema = z
  .object({ id: externalId, participants: z.array(participantSchema) })
  .nullable();

export const tournamentDataSchema = z.object({
  tournament: z
    .object({
      id: externalId,
      name: z.string(),
      slug: z.string(),
      startAt: z.number().nullable(),
      city: z.string().nullable(),
      isOnline: z.boolean(),
      state: z.number(),
      numAttendees: z.number().nullable(),
      events: z.array(
        z.object({
          id: externalId,
          name: z.string(),
          videogame: z.object({ id: externalId }).nullable(),
          entrantSizeMin: z.number().nullable(),
          numEntrants: z.number().nullable(),
        }),
      ),
    })
    .nullable(),
});

export const standingsPageSchema = z.object({
  event: z
    .object({
      standings: z.object({
        pageInfo: pageInfoSchema,
        nodes: z.array(
          z.object({
            placement: z.number().nullable(),
            entrant: entrantSchema,
          }),
        ),
      }),
    })
    .nullable(),
});

export const setsPageSchema = z.object({
  event: z
    .object({
      sets: z.object({
        pageInfo: pageInfoSchema,
        nodes: z.array(
          z.object({
            id: externalId,
            fullRoundText: z.string().nullable(),
            displayScore: z.string().nullable(),
            completedAt: z.number().nullable(),
            winnerId: externalId.nullable(),
            slots: z.array(
              z.object({
                entrant: entrantSchema,
                standing: z
                  .object({
                    stats: z
                      .object({ score: z.object({ value: scoreValue }).nullable() })
                      .nullable(),
                  })
                  .nullable(),
              }),
            ),
          }),
        ),
      }),
    })
    .nullable(),
});

export type StartggTournamentData = z.infer<typeof tournamentDataSchema>;
export type StartggStandingsPage = z.infer<typeof standingsPageSchema>;
export type StartggSetsPage = z.infer<typeof setsPageSchema>;

export async function fetchTournamentData(
  client: Pick<StartggClient, "query">,
  slug: string,
): Promise<StartggTournamentData> {
  return client.query(
    `query StartggImportTournament($slug: String!) {
      tournament(slug: $slug) {
        id name slug startAt city isOnline state numAttendees
        events { id name videogame { id } entrantSizeMin numEntrants }
      }
    }`,
    tournamentDataSchema,
    { slug },
  );
}

export async function fetchStandingsPage(
  client: Pick<StartggClient, "query">,
  eventId: string,
  page: number,
): Promise<StartggStandingsPage> {
  return client.query(
    `query StartggStandingsPage($eventId: ID!, $page: Int!, $perPage: Int!) {
      event(id: $eventId) {
        standings(query: { page: $page, perPage: $perPage }) {
          nodes { placement entrant { id participants { player { id gamerTag } } } }
          pageInfo { total totalPages perPage }
        }
      }
    }`,
    standingsPageSchema,
    { eventId, page, perPage: 100 },
  );
}

export async function fetchSetsPage(
  client: Pick<StartggClient, "query">,
  eventId: string,
  page: number,
): Promise<StartggSetsPage> {
  return client.query(
    `query StartggSetsPage($eventId: ID!, $page: Int!, $perPage: Int!) {
      event(id: $eventId) {
        sets(page: $page, perPage: $perPage) {
          nodes {
            id fullRoundText displayScore completedAt winnerId
            slots {
              entrant { id participants { player { id gamerTag } } }
              standing { stats { score { value } } }
            }
          }
          pageInfo { total totalPages perPage }
        }
      }
    }`,
    setsPageSchema,
    { eventId, page, perPage: 49 },
  );
}
