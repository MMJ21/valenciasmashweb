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
          videogame: z.object({ id: externalId }).nullable(),
        }),
      ),
    })
    .nullable(),
});
const setPageSchema = z.object({
  event: z
    .object({
      sets: z.object({
        pageInfo: z.object({ total: z.number().nullable(), totalPages: z.number().nullable() }),
        nodes: z.array(
          z.object({
            displayScore: z.string().nullable(),
            completedAt: z.number().nullable(),
            winnerId: externalId.nullable(),
            slots: z.array(
              z.object({
                standing: z
                  .object({
                    stats: z
                      .object({
                        score: z
                          .object({ value: z.union([z.string(), z.number()]).nullable() })
                          .nullable(),
                      })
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

const tournamentResponse = await client.query(
  `query StartggDqTournament($slug: String!) {
    tournament(slug: $slug) {
      slug
      events { id name videogame { id } }
    }
  }`,
  tournamentSchema,
  { slug },
);
const tournament = tournamentResponse.tournament;
if (!tournament) throw new Error(`No se encontró el torneo ${slug}.`);

const events = tournament.events.filter((event) => event.videogame?.id === "1386");
const perPageCandidates = [100, 49] as const;
let requestCount = 1;

async function fetchPage(eventId: string, page: number, perPage: number) {
  requestCount += 1;
  return client.query(
    `query StartggDqSets($eventId: ID!, $page: Int!, $perPage: Int!) {
      event(id: $eventId) {
        sets(page: $page, perPage: $perPage) {
          nodes {
            displayScore completedAt winnerId
            slots { standing { stats { score { value } } } }
          }
          pageInfo { total totalPages }
        }
      }
    }`,
    setPageSchema,
    { eventId, page, perPage },
  );
}

const eventReports: Array<{
  readonly eventName: string;
  readonly totalSets: number;
  readonly totalPages: number;
  readonly perPage: number;
  readonly incompleteSets: number;
  readonly displayScoreCategories: Readonly<Record<string, number>>;
  readonly slotScoreCounts: Readonly<Record<string, number>>;
  readonly displayScoreDqSets: number;
  readonly negativeScoreSets: number;
  readonly negativeScoreSlots: number;
  readonly winnerWithoutScore: number;
  readonly dqSignalsOverlap: number;
  readonly displayDqWithoutNegativeScore: number;
  readonly negativeScoreWithoutDisplayDq: number;
}> = [];

for (const event of events) {
  let firstPage: z.infer<typeof setPageSchema> | undefined;
  let selectedPerPage: number | undefined;
  for (const perPage of perPageCandidates) {
    try {
      firstPage = await fetchPage(event.id, 1, perPage);
      selectedPerPage = perPage;
      break;
    } catch (error) {
      if (perPage === perPageCandidates.at(-1)) throw error;
    }
  }
  if (!firstPage?.event?.sets || selectedPerPage === undefined) {
    throw new Error(`No se pudieron leer los sets del evento ${event.name}.`);
  }

  const firstConnection = firstPage.event.sets;
  const totalPages = firstConnection.pageInfo.totalPages ?? 1;
  const allSets = [...firstConnection.nodes];
  for (let page = 2; page <= totalPages; page += 1) {
    const response = await fetchPage(event.id, page, selectedPerPage);
    if (!response.event?.sets) throw new Error(`La página ${page} no devolvió sets.`);
    allSets.push(...response.event.sets.nodes);
  }

  const displayScoreCategories = new Map<string, number>();
  const slotScores = new Map<string, number>();
  let incompleteSets = 0;
  let displayScoreDqSets = 0;
  let negativeScoreSets = 0;
  let negativeScoreSlots = 0;
  let winnerWithoutScore = 0;
  let dqSignalsOverlap = 0;
  let displayDqWithoutNegativeScore = 0;
  let negativeScoreWithoutDisplayDq = 0;

  for (const set of allSets) {
    if (set.completedAt === null) incompleteSets += 1;
    const isDisplayDq = set.displayScore?.trim().toUpperCase() === "DQ";
    const scoreCategory = isDisplayDq ? "DQ" : set.displayScore?.trim() ? "other" : "empty";
    displayScoreCategories.set(scoreCategory, (displayScoreCategories.get(scoreCategory) ?? 0) + 1);
    if (isDisplayDq) displayScoreDqSets += 1;

    let hasNegativeScore = false;
    let hasScore = false;
    for (const slot of set.slots) {
      const score = slot.standing?.stats?.score?.value ?? null;
      const normalizedScore = score === null ? "(null)" : String(score);
      slotScores.set(normalizedScore, (slotScores.get(normalizedScore) ?? 0) + 1);
      if (score !== null) hasScore = true;
      const numericScore = typeof score === "number" ? score : Number(score);
      if (score !== null && Number.isFinite(numericScore) && numericScore < 0) {
        hasNegativeScore = true;
        negativeScoreSlots += 1;
      }
    }
    if (hasNegativeScore) negativeScoreSets += 1;
    if (isDisplayDq && hasNegativeScore) dqSignalsOverlap += 1;
    if (isDisplayDq && !hasNegativeScore) displayDqWithoutNegativeScore += 1;
    if (!isDisplayDq && hasNegativeScore) negativeScoreWithoutDisplayDq += 1;
    if (set.winnerId !== null && !hasScore) winnerWithoutScore += 1;
  }

  eventReports.push({
    eventName: event.name,
    totalSets: allSets.length,
    totalPages,
    perPage: selectedPerPage,
    incompleteSets,
    displayScoreCategories: Object.fromEntries(displayScoreCategories),
    slotScoreCounts: Object.fromEntries(
      [...slotScores.entries()].sort(([a], [b]) => a.localeCompare(b)),
    ),
    displayScoreDqSets,
    negativeScoreSets,
    negativeScoreSlots,
    winnerWithoutScore,
    dqSignalsOverlap,
    displayDqWithoutNegativeScore,
    negativeScoreWithoutDisplayDq,
  });
}

console.log(
  JSON.stringify(
    {
      slug: tournament.slug,
      eventCount: events.length,
      events: eventReports,
      requestCount,
      dataCollected: "solo agregados de marcadores; no se consultan ni imprimen jugadores",
    },
    null,
    2,
  ),
);
