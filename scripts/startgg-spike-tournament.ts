import { createRequire } from "node:module";
import { z } from "zod";

const require = createRequire(import.meta.url);
const { loadEnvConfig } = require("@next/env") as typeof import("@next/env");
loadEnvConfig(process.cwd());

const [{ env }, { StartggClient }] = await Promise.all([
  import("../src/lib/config/env"),
  import("../src/modules/tournaments/infra/startgg-client"),
]);

const token = env.STARTGG_API_TOKEN;
if (!token) {
  throw new Error("Configura STARTGG_API_TOKEN en .env.local antes de ejecutar el spike.");
}

const providedSlug =
  process.argv.slice(2).find((argument) => argument !== "--") ?? "project-x-4-fiesta-en-la-piscina";
const slug = providedSlug.startsWith("tournament/") ? providedSlug : `tournament/${providedSlug}`;
const client = new StartggClient({ token });
const identifier = z.union([z.string(), z.number()]);
const tournamentSchema = z.object({
  tournament: z
    .object({
      id: identifier,
      name: z.string(),
      slug: z.string(),
      startAt: z.number().nullable(),
      city: z.string().nullable(),
      isOnline: z.boolean(),
      state: z.number(),
      numAttendees: z.number().nullable(),
      events: z.array(
        z.object({
          id: identifier,
          name: z.string(),
          videogame: z.object({ id: identifier }).nullable(),
          entrantSizeMin: z.number().nullable(),
          numEntrants: z.number().nullable(),
        }),
      ),
    })
    .nullable(),
});

const query = `
  query StartggTournamentSpike($slug: String!) {
    tournament(slug: $slug) {
      id
      name
      slug
      startAt
      city
      isOnline
      state
      numAttendees
      events {
        id
        name
        videogame { id }
        entrantSizeMin
        numEntrants
      }
    }
  }
`;

const startedAt = Date.now();
let requestCount = 0;
const tournamentData = await client.query(query, tournamentSchema, { slug });
requestCount += 1;
const tournament = tournamentData.tournament;
if (!tournament) throw new Error(`No se encontró el torneo ${slug}.`);

const smashEvents = tournament.events.filter((event) => String(event.videogame?.id) === "1386");
const pageSizes = [25, 49, 50, 100] as const;
const probes: Array<{
  readonly eventId: string;
  readonly eventName: string;
  readonly kind: "standings" | "sets";
  readonly pageSize: number;
  readonly accepted: boolean;
  readonly observed: number | null;
  readonly total: number | null;
  readonly totalPages: number | null;
  readonly sampleProfile?: Readonly<Record<string, number>>;
  readonly error?: string;
}> = [];

const pageSchema = z.object({
  pageInfo: z.object({ total: z.number().nullable(), totalPages: z.number().nullable() }),
  nodes: z.array(z.unknown()),
});

for (const event of smashEvents) {
  for (const pageSize of pageSizes) {
    for (const kind of ["standings", "sets"] as const) {
      const field = kind === "standings" ? "standings" : "sets";
      const argumentsList =
        kind === "standings"
          ? "query: { page: $page, perPage: $perPage }"
          : "page: $page, perPage: $perPage";
      const selection =
        kind === "standings"
          ? "nodes { placement entrant { id participants { player { id gamerTag } } } }"
          : "nodes { id fullRoundText displayScore completedAt winnerId slots { entrant { id participants { player { id gamerTag } } } standing { stats { score { value } } } } }";
      const pageQuery = `
        query StartggPageSpike($eventId: ID!, $page: Int!, $perPage: Int!) {
          event(id: $eventId) {
            ${field}(${argumentsList}) {
              ${selection}
              pageInfo { total totalPages }
            }
          }
        }
      `;
      const responseSchema = z.object({
        event: z
          .object({
            [field]: pageSchema,
          })
          .nullable(),
      });

      try {
        requestCount += 1;
        const page = await client.query(pageQuery, responseSchema, {
          eventId: String(event.id),
          page: 1,
          perPage: pageSize,
        });
        const connection = page.event?.[field];
        let sampleProfile: Readonly<Record<string, number>> | undefined;
        if (connection && kind === "standings") {
          const standingsSchema = z.array(
            z.object({
              entrant: z
                .object({
                  participants: z.array(
                    z.object({
                      player: z
                        .object({ id: identifier, gamerTag: z.string().nullable() })
                        .nullable(),
                    }),
                  ),
                })
                .nullable(),
            }),
          );
          const rows = standingsSchema.parse(connection.nodes);
          sampleProfile = {
            entrantsWithoutPlayer: rows.filter(
              (row) =>
                !row.entrant ||
                row.entrant.participants.length === 0 ||
                row.entrant.participants.some((participant) => participant.player === null),
            ).length,
          };
        } else if (connection && kind === "sets") {
          const setsSchema = z.array(
            z.object({
              completedAt: z.number().nullable(),
              displayScore: z.string().nullable(),
              slots: z.array(
                z.object({
                  entrant: z
                    .object({
                      participants: z.array(
                        z.object({
                          player: z
                            .object({ id: identifier, gamerTag: z.string().nullable() })
                            .nullable(),
                        }),
                      ),
                    })
                    .nullable(),
                }),
              ),
            }),
          );
          const rows = setsSchema.parse(connection.nodes);
          sampleProfile = {
            completedSets: rows.filter((row) => row.completedAt !== null).length,
            dqDisplayScores: rows.filter((row) => /\bDQ\b/i.test(row.displayScore ?? "")).length,
            slotsWithoutPlayer: rows.reduce(
              (total, row) =>
                total +
                row.slots.filter(
                  (slot) =>
                    !slot.entrant ||
                    slot.entrant.participants.length === 0 ||
                    slot.entrant.participants.some((participant) => participant.player === null),
                ).length,
              0,
            ),
          };
        }
        probes.push({
          eventId: String(event.id),
          eventName: event.name,
          kind,
          pageSize,
          accepted: connection !== undefined,
          observed: connection?.nodes.length ?? 0,
          total: connection?.pageInfo.total ?? null,
          totalPages: connection?.pageInfo.totalPages ?? null,
          ...(sampleProfile ? { sampleProfile } : {}),
        });
      } catch (error) {
        probes.push({
          eventId: String(event.id),
          eventName: event.name,
          kind,
          pageSize,
          accepted: false,
          observed: null,
          total: null,
          totalPages: null,
          error: error instanceof Error ? error.message : "Error desconocido",
        });
      }
    }
  }
}

console.log(
  JSON.stringify(
    {
      slug: tournament.slug,
      tournament: {
        id: String(tournament.id),
        name: tournament.name,
        startAt: tournament.startAt,
        startAtFormat: typeof tournament.startAt,
        city: tournament.city,
        isOnline: tournament.isOnline,
        state: tournament.state,
        numAttendees: tournament.numAttendees,
      },
      smashEvents: smashEvents.map((event) => ({
        id: String(event.id),
        name: event.name,
        entrantSizeMin: event.entrantSizeMin,
        numEntrants: event.numEntrants,
      })),
      probes,
      requestCount,
      elapsedMs: Date.now() - startedAt,
      note: "Las probes miden tamaños de página y profundidad de selección; start.gg no expone aquí un contador de complejidad GraphQL.",
    },
    null,
    2,
  ),
);
