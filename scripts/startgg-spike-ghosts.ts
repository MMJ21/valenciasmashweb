import { createRequire } from "node:module";
import { z } from "zod";

const require = createRequire(import.meta.url);
const { loadEnvConfig } = require("@next/env") as typeof import("@next/env");
loadEnvConfig(process.cwd());

const [{ env }, { StartggClient }] = await Promise.all([
  import("../src/lib/config/env"),
  import("../src/modules/tournaments/infra/startgg-client"),
]);

if (!env.STARTGG_API_TOKEN) {
  throw new Error("Configura STARTGG_API_TOKEN en .env.local antes de ejecutar el spike.");
}

const argument =
  process.argv.slice(2).find((value) => value !== "--") ?? "project-x-4-fiesta-en-la-piscina";
const slug = argument.startsWith("tournament/") ? argument : `tournament/${argument}`;
const client = new StartggClient({ token: env.STARTGG_API_TOKEN });
const externalId = z.union([z.string(), z.number()]).transform(String);

const tournamentSchema = z.object({
  tournament: z
    .object({
      slug: z.string(),
      events: z.array(
        z.object({
          id: externalId,
          name: z.string(),
          entrantSizeMin: z.number().nullable(),
          videogame: z.object({ id: externalId }).nullable(),
        }),
      ),
    })
    .nullable(),
});

const standingsSchema = z.object({
  event: z
    .object({
      standings: z.object({
        pageInfo: z.object({ total: z.number().nullable(), totalPages: z.number().nullable() }),
        nodes: z.array(
          z.object({
            entrant: z
              .object({
                id: externalId,
                participants: z.array(
                  z.object({
                    id: externalId.nullable(),
                    player: z.object({ id: externalId.nullable() }).nullable(),
                  }),
                ),
              })
              .nullable(),
          }),
        ),
      }),
    })
    .nullable(),
});

const tournamentResponse = await client.query(
  `query StartggGhostIdentityTournament($slug: String!) {
    tournament(slug: $slug) {
      slug
      events { id name entrantSizeMin videogame { id } }
    }
  }`,
  tournamentSchema,
  { slug },
);
const tournament = tournamentResponse.tournament;
if (!tournament) throw new Error(`No se encontró el torneo ${slug}.`);

const events = tournament.events.filter((event) => event.videogame?.id === "1386");
const participantEvents = new Map<string, Set<string>>();
const playerIdsByParticipant = new Map<string, Set<string>>();
const eventReports: Array<{
  readonly eventName: string;
  readonly entrantSizeMin: number | null;
  readonly totalEntrants: number;
  readonly entrantsWithoutParticipants: number;
  readonly entrantsWithoutPlayerId: number;
  readonly participantsWithoutId: number;
  readonly participantsWithoutPlayerId: number;
  readonly multiParticipantEntrants: number;
}> = [];
let requestCount = 1;

for (const event of events) {
  const firstPage = await fetchPage(event.id, 1);
  const firstConnection = firstPage.event?.standings;
  if (!firstConnection) throw new Error(`No se pudieron leer standings del evento ${event.name}.`);
  const totalPages = firstConnection.pageInfo.totalPages ?? 1;
  const rows = [...firstConnection.nodes];
  for (let page = 2; page <= totalPages; page += 1) {
    const response = await fetchPage(event.id, page);
    const connection = response.event?.standings;
    if (!connection) throw new Error(`La página ${page} no devolvió standings.`);
    rows.push(...connection.nodes);
  }

  let entrantsWithoutParticipants = 0;
  let entrantsWithoutPlayerId = 0;
  let participantsWithoutId = 0;
  let participantsWithoutPlayerId = 0;
  let multiParticipantEntrants = 0;
  let totalEntrants = 0;

  for (const row of rows) {
    const entrant = row.entrant;
    if (!entrant) continue;
    totalEntrants += 1;
    if (entrant.participants.length === 0) {
      entrantsWithoutParticipants += 1;
      entrantsWithoutPlayerId += 1;
      continue;
    }
    if (entrant.participants.length > 1) multiParticipantEntrants += 1;

    let entrantHasPlayer = false;
    for (const participant of entrant.participants) {
      const hasPlayerId = participant.player?.id !== null && participant.player?.id !== undefined;
      if (hasPlayerId) entrantHasPlayer = true;
      else participantsWithoutPlayerId += 1;
      if (participant.id === null) {
        participantsWithoutId += 1;
        continue;
      }
      const eventSet = participantEvents.get(participant.id) ?? new Set<string>();
      eventSet.add(event.id);
      participantEvents.set(participant.id, eventSet);

      if (participant.player?.id) {
        const playerSet = playerIdsByParticipant.get(participant.id) ?? new Set<string>();
        playerSet.add(participant.player.id);
        playerIdsByParticipant.set(participant.id, playerSet);
      }
    }
    if (!entrantHasPlayer) entrantsWithoutPlayerId += 1;
  }

  eventReports.push({
    eventName: event.name,
    entrantSizeMin: event.entrantSizeMin,
    totalEntrants,
    entrantsWithoutParticipants,
    entrantsWithoutPlayerId,
    participantsWithoutId,
    participantsWithoutPlayerId,
    multiParticipantEntrants,
  });
}

const participantIdsInMultipleEvents = [...participantEvents.values()].filter(
  (eventIds) => eventIds.size > 1,
).length;
const participantIdsWithConflictingPlayers = [...playerIdsByParticipant.values()].filter(
  (playerIds) => playerIds.size > 1,
).length;

console.log(
  JSON.stringify(
    {
      slug: tournament.slug,
      eventCount: events.length,
      events: eventReports,
      participantIdsInMultipleEvents,
      participantIdsWithConflictingPlayers,
      requestCount,
      conclusion:
        "El informe solo contiene conteos agregados; no contiene nombres ni IDs externos.",
    },
    null,
    2,
  ),
);

async function fetchPage(eventId: string, page: number) {
  requestCount += 1;
  return client.query(
    `query StartggGhostIdentityStandings($eventId: ID!, $page: Int!, $perPage: Int!) {
      event(id: $eventId) {
        standings(query: { page: $page, perPage: $perPage }) {
          nodes {
            entrant {
              id
              participants { id player { id } }
            }
          }
          pageInfo { total totalPages }
        }
      }
    }`,
    standingsSchema,
    { eventId, page, perPage: 100 },
  );
}
