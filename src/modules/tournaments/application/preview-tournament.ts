import { z } from "zod";
import { env } from "@/lib/config/env";
import type { StartggClient } from "../infra/startgg-client";
import { getStartggClient } from "../infra/startgg-client";
import { createTournamentDatabase } from "../infra/database";
import { startggImportLog } from "../infra/schema";

const externalIdSchema = z.union([z.string(), z.number()]).transform(String);

const tournamentResponseSchema = z.object({
  tournament: z
    .object({
      id: externalIdSchema,
      name: z.string(),
      slug: z.string(),
      startAt: z.number().nullable(),
      city: z.string().nullable(),
      isOnline: z.boolean(),
      state: z.number(),
      numAttendees: z.number().nullable(),
      events: z.array(
        z.object({
          id: externalIdSchema,
          name: z.string(),
          videogame: z.object({ id: externalIdSchema }).nullable(),
          entrantSizeMin: z.number().nullable(),
          numEntrants: z.number().nullable(),
        }),
      ),
    })
    .nullable(),
});

export const tournamentPreviewQuery = `
  query StartggTournamentPreview($slug: String!) {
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

export interface TournamentPreview {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly startAt: number | null;
  readonly city: string | null;
  readonly isOnline: boolean;
  readonly state: number;
  readonly numAttendees: number | null;
  readonly events: readonly {
    readonly id: string;
    readonly name: string;
    readonly videogameId: string | null;
    readonly numEntrants: number | null;
  }[];
  readonly ignoredEvents: number;
  readonly url: string;
}

export async function previewTournament(
  client: Pick<StartggClient, "query">,
  slug: string,
): Promise<TournamentPreview | null> {
  const result = await client.query(tournamentPreviewQuery, tournamentResponseSchema, { slug });
  const tournament = result.tournament;
  if (!tournament) return null;

  const smashEvents = tournament.events.filter(
    (event) => event.videogame?.id === "1386" && event.entrantSizeMin === 1,
  );
  return {
    id: tournament.id,
    name: tournament.name,
    slug: tournament.slug,
    startAt: tournament.startAt,
    city: tournament.city,
    isOnline: tournament.isOnline,
    state: tournament.state,
    numAttendees: tournament.numAttendees,
    events: smashEvents.map((event) => ({
      id: event.id,
      name: event.name,
      videogameId: event.videogame?.id ?? null,
      numEntrants: event.numEntrants,
    })),
    ignoredEvents: tournament.events.length - smashEvents.length,
    url: `https://www.start.gg/${tournament.slug}`,
  };
}

export type TournamentPreviewResult =
  | { readonly status: "found"; readonly preview: TournamentPreview }
  | { readonly status: "not_found" }
  | { readonly status: "failed" };

export async function previewTournamentForUser(input: {
  readonly userId: string;
  readonly slug: string;
}): Promise<TournamentPreviewResult> {
  if (!env.STARTGG_API_TOKEN) throw new Error("La integración con start.gg no está configurada.");

  const database = await createTournamentDatabase();
  let preview: TournamentPreview | null;
  try {
    preview = await previewTournament(getStartggClient(env.STARTGG_API_TOKEN), input.slug);
  } catch (error: unknown) {
    await database.insert(startggImportLog).values({
      userId: input.userId,
      action: "preview",
      status: "failed",
      details: {
        slug: input.slug,
        error: error instanceof Error ? error.message.slice(0, 500) : "Error desconocido",
      },
    });
    return { status: "failed" };
  }

  if (!preview) {
    await database.insert(startggImportLog).values({
      userId: input.userId,
      action: "preview",
      status: "not_found",
      details: { slug: input.slug },
    });
    return { status: "not_found" };
  }

  await database.insert(startggImportLog).values({
    userId: input.userId,
    action: "preview",
    status: "success",
    details: {
      slug: preview.slug,
      startggId: preview.id,
      eventCount: preview.events.length,
      ignoredEventCount: preview.ignoredEvents,
    },
  });
  return { status: "found", preview };
}
