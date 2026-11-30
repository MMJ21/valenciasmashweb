import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { env } from "@/lib/config/env";
import { ensureStartggPlayers } from "@/modules/players";
import { createTournamentDatabase } from "../infra/database";
import {
  startggEvents,
  startggImportLog,
  startggSets,
  startggStandings,
  startggTournaments,
} from "../infra/schema";
import {
  fetchSetsPage,
  fetchStandingsPage,
  fetchTournamentData,
  type StartggSetsPage,
  type StartggStandingsPage,
} from "../infra/startgg-import-api";
import { getStartggClient } from "../infra/startgg-client";
import { isDisqualifiedSet, normalizeSetScore } from "../domain/set-result";
import { user } from "../../../lib/db/auth-schema";

const importDetailsSchema = z.object({
  slug: z.string(),
  tournamentId: z.string(),
  startggTournamentId: z.string(),
  pages: z
    .object({
      standings: z.record(
        z.string(),
        z.object({ totalPages: z.number(), completedPages: z.array(z.number()) }),
      ),
      sets: z.record(
        z.string(),
        z.object({ totalPages: z.number(), completedPages: z.array(z.number()) }),
      ),
    })
    .default({ standings: {}, sets: {} }),
  eventsImported: z.number().optional(),
});

export type ImportStep = "events" | "standings" | "sets";

export interface ImportPageResult {
  readonly importId: string;
  readonly step: ImportStep;
  readonly eventId?: string;
  readonly page?: number;
  readonly rowsImported: number;
  readonly totalPages?: number;
  readonly hasMore?: boolean;
  readonly importCompleted?: boolean;
  readonly events?: readonly {
    readonly eventId: string;
    readonly name: string;
    readonly numEntrants: number | null;
  }[];
  readonly warnings: readonly string[];
}

export interface TournamentImportHistoryItem {
  readonly id: string;
  readonly action: string;
  readonly status: string;
  readonly slug: string | null;
  readonly eventCount: number | null;
  readonly createdAt: string;
  readonly userName: string;
}

export interface TournamentImportProgress {
  readonly id: string;
  readonly status: string;
  readonly slug: string;
  readonly events: readonly {
    readonly eventId: string;
    readonly name: string;
    readonly numEntrants: number | null;
    readonly standings: {
      readonly completedPages: readonly number[];
      readonly totalPages: number | null;
    };
    readonly sets: {
      readonly completedPages: readonly number[];
      readonly totalPages: number | null;
    };
  }[];
}

function createClient() {
  if (!env.STARTGG_API_TOKEN) throw new Error("La integración con start.gg no está configurada.");
  return getStartggClient(env.STARTGG_API_TOKEN);
}

function tournamentState(
  startggState: number,
  startAt: number | null,
): "upcoming" | "ongoing" | "completed" {
  if (startggState === 3) return "completed";
  if (startAt !== null && startAt * 1_000 > Date.now()) return "upcoming";
  return "ongoing";
}

function toDate(timestamp: number | null): Date | null {
  return timestamp === null ? null : new Date(timestamp * 1_000);
}

function detailsForLog(details: unknown): z.infer<typeof importDetailsSchema> {
  return importDetailsSchema.parse(details);
}

function detailRecord(details: unknown): Record<string, unknown> {
  const parsed = z.record(z.string(), z.unknown()).safeParse(details);
  return parsed.success ? parsed.data : {};
}

export async function listTournamentImportHistory(): Promise<
  readonly TournamentImportHistoryItem[]
> {
  const database = await createTournamentDatabase();
  const logs = await database
    .select({
      id: startggImportLog.id,
      action: startggImportLog.action,
      status: startggImportLog.status,
      details: startggImportLog.details,
      createdAt: startggImportLog.createdAt,
      userName: user.name,
    })
    .from(startggImportLog)
    .innerJoin(user, eq(startggImportLog.userId, user.id))
    .orderBy(desc(startggImportLog.createdAt))
    .limit(25);

  return logs.map((log) => {
    const details = detailRecord(log.details);
    return {
      id: log.id,
      action: log.action,
      status: log.status,
      slug: typeof details.slug === "string" ? details.slug : null,
      eventCount:
        typeof details.eventCount === "number"
          ? details.eventCount
          : typeof details.eventsImported === "number"
            ? details.eventsImported
            : null,
      createdAt: log.createdAt.toISOString(),
      userName: log.userName,
    };
  });
}

export async function getTournamentImportProgress(
  importId: string,
): Promise<TournamentImportProgress | null> {
  const database = await createTournamentDatabase();
  const [log] = await database
    .select({
      id: startggImportLog.id,
      status: startggImportLog.status,
      details: startggImportLog.details,
    })
    .from(startggImportLog)
    .where(
      and(
        eq(startggImportLog.id, importId),
        inArray(startggImportLog.action, ["import", "reimport"]),
      ),
    )
    .limit(1);
  if (!log) return null;
  if (log.status === "failed") {
    const details = detailRecord(log.details);
    return {
      id: log.id,
      status: log.status,
      slug: typeof details.slug === "string" ? details.slug : "",
      events: [],
    };
  }

  const details = detailsForLog(log.details);
  const storedEvents = await database
    .select({
      startggId: startggEvents.startggId,
      name: startggEvents.name,
      numEntrants: startggEvents.numEntrants,
    })
    .from(startggEvents)
    .where(eq(startggEvents.tournamentId, details.tournamentId));

  return {
    id: log.id,
    status: log.status,
    slug: details.slug,
    events: storedEvents.map((event) => ({
      eventId: event.startggId,
      name: event.name,
      numEntrants: event.numEntrants,
      standings: {
        completedPages: details.pages.standings[event.startggId]?.completedPages ?? [],
        totalPages: details.pages.standings[event.startggId]?.totalPages ?? null,
      },
      sets: {
        completedPages: details.pages.sets[event.startggId]?.completedPages ?? [],
        totalPages: details.pages.sets[event.startggId]?.totalPages ?? null,
      },
    })),
  };
}

export async function beginTournamentImport(input: {
  readonly userId: string;
  readonly slug: string;
}): Promise<{
  readonly importId: string;
  readonly tournamentId: string;
  readonly eventCount: number;
}> {
  const database = await createTournamentDatabase();
  const [existingTournament] = await database
    .select({ id: startggTournaments.id })
    .from(startggTournaments)
    .where(eq(startggTournaments.slug, input.slug))
    .limit(1);
  const action = existingTournament ? "reimport" : "import";
  const [log] = await database
    .insert(startggImportLog)
    .values({
      userId: input.userId,
      action,
      status: "in_progress",
      details: {
        slug: input.slug,
        pages: { standings: {}, sets: {} },
      },
    })
    .returning();
  if (!log) throw new Error("No se pudo iniciar el registro de importación.");

  try {
    const response = await fetchTournamentData(createClient(), input.slug);
    const tournament = response.tournament;
    if (!tournament) throw new Error("No se encontró el torneo en start.gg.");

    const [storedTournament] = await database
      .insert(startggTournaments)
      .values({
        startggId: tournament.id,
        name: tournament.name,
        slug: tournament.slug,
        startAt: toDate(tournament.startAt),
        city: tournament.city,
        isOnline: tournament.isOnline,
        state: tournamentState(tournament.state, tournament.startAt),
        numAttendees: tournament.numAttendees,
        url: `https://www.start.gg/${tournament.slug}`,
        importedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: startggTournaments.startggId,
        set: {
          name: tournament.name,
          slug: tournament.slug,
          startAt: toDate(tournament.startAt),
          city: tournament.city,
          isOnline: tournament.isOnline,
          state: tournamentState(tournament.state, tournament.startAt),
          numAttendees: tournament.numAttendees,
          url: `https://www.start.gg/${tournament.slug}`,
          importedAt: new Date(),
        },
      })
      .returning();
    if (!storedTournament) throw new Error("No se pudo guardar el torneo.");

    const details = {
      slug: tournament.slug,
      tournamentId: storedTournament.id,
      startggTournamentId: tournament.id,
      pages: { standings: {}, sets: {} },
    };
    await database
      .update(startggImportLog)
      .set({ tournamentId: storedTournament.id, details })
      .where(eq(startggImportLog.id, log.id));

    if (tournament.events.every((event) => event.videogame?.id !== "1386")) {
      await database
        .update(startggImportLog)
        .set({ status: "completed" })
        .where(eq(startggImportLog.id, log.id));
    }

    return {
      importId: log.id,
      tournamentId: storedTournament.id,
      eventCount: tournament.events.filter(
        (event) => event.videogame?.id === "1386" && event.entrantSizeMin === 1,
      ).length,
    };
  } catch (error: unknown) {
    await database
      .update(startggImportLog)
      .set({
        status: "failed",
        details: {
          slug: input.slug,
          pages: { standings: {}, sets: {} },
          error: error instanceof Error ? error.message.slice(0, 500) : "Error desconocido",
        },
      })
      .where(eq(startggImportLog.id, log.id));
    throw error;
  }
}

async function getImportContext(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  importId: string,
) {
  const [log] = await database
    .select({
      id: startggImportLog.id,
      status: startggImportLog.status,
      details: startggImportLog.details,
    })
    .from(startggImportLog)
    .where(
      and(
        eq(startggImportLog.id, importId),
        inArray(startggImportLog.action, ["import", "reimport"]),
      ),
    )
    .limit(1);
  if (!log) throw new Error("No se encontró la importación.");
  if (log.status !== "in_progress" && log.status !== "completed") {
    throw new Error("La importación ya no está en curso.");
  }
  return { log, details: detailsForLog(log.details) };
}

async function updateImportProgress(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  importId: string,
  details: z.infer<typeof importDetailsSchema>,
): Promise<void> {
  await database.update(startggImportLog).set({ details }).where(eq(startggImportLog.id, importId));
}

async function recordPageProgress(input: {
  readonly database: Awaited<ReturnType<typeof createTournamentDatabase>>;
  readonly importId: string;
  readonly details: z.infer<typeof importDetailsSchema>;
  readonly step: "standings" | "sets";
  readonly eventId: string;
  readonly page: number;
  readonly totalPages: number;
}): Promise<{
  readonly details: z.infer<typeof importDetailsSchema>;
  readonly importCompleted: boolean;
}> {
  const pagesForStep = input.details.pages[input.step];
  const priorProgress = pagesForStep[input.eventId];
  const nextProgress = {
    totalPages: input.totalPages,
    completedPages: [...new Set([...(priorProgress?.completedPages ?? []), input.page])].sort(
      (left, right) => left - right,
    ),
  };
  const nextDetails = {
    ...input.details,
    pages: {
      ...input.details.pages,
      [input.step]: { ...pagesForStep, [input.eventId]: nextProgress },
    },
  };
  await updateImportProgress(input.database, input.importId, nextDetails);

  const eventIds = await input.database
    .select({ startggId: startggEvents.startggId })
    .from(startggEvents)
    .where(eq(startggEvents.tournamentId, input.details.tournamentId));
  const completeStep = (step: "standings" | "sets"): boolean =>
    eventIds.every(({ startggId }) => {
      const progress = nextDetails.pages[step][startggId];
      return (
        progress !== undefined &&
        (progress.totalPages === 0 || progress.completedPages.length >= progress.totalPages)
      );
    });
  const importCompleted = completeStep("standings") && completeStep("sets");
  if (importCompleted) {
    await input.database
      .update(startggImportLog)
      .set({ status: "completed" })
      .where(eq(startggImportLog.id, input.importId));
  }
  return { details: nextDetails, importCompleted };
}

export async function importTournamentEvents(importId: string): Promise<ImportPageResult> {
  const database = await createTournamentDatabase();
  const { details } = await getImportContext(database, importId);
  const result = await fetchTournamentData(createClient(), details.slug);
  if (!result.tournament) throw new Error("No se encontró el torneo en start.gg.");

  const events = result.tournament.events.filter(
    (event) => event.videogame?.id === "1386" && event.entrantSizeMin === 1,
  );
  const ignoredEvents = result.tournament.events.length - events.length;
  if (events.length > 0) {
    await database
      .insert(startggEvents)
      .values(
        events.map((event) => ({
          startggId: event.id,
          tournamentId: details.tournamentId,
          name: event.name,
          videogameId: "1386",
          numEntrants: event.numEntrants,
        })),
      )
      .onConflictDoUpdate({
        target: startggEvents.startggId,
        set: {
          tournamentId: details.tournamentId,
          name: sql`excluded.name`,
          videogameId: "1386",
          numEntrants: sql`excluded.num_entrants`,
        },
      });
    await database.delete(startggEvents).where(
      and(
        eq(startggEvents.tournamentId, details.tournamentId),
        notInArray(
          startggEvents.startggId,
          events.map((event) => event.id),
        ),
      ),
    );
  } else {
    await database
      .delete(startggEvents)
      .where(eq(startggEvents.tournamentId, details.tournamentId));
  }

  const updatedDetails = { ...details, eventsImported: events.length };
  await updateImportProgress(database, importId, updatedDetails);
  if (events.length === 0) {
    await database
      .update(startggImportLog)
      .set({ status: "completed" })
      .where(eq(startggImportLog.id, importId));
  }
  return {
    importId,
    step: "events",
    rowsImported: events.length,
    importCompleted: events.length === 0,
    events: events.map((event) => ({
      eventId: event.id,
      name: event.name,
      numEntrants: event.numEntrants,
    })),
    warnings:
      ignoredEvents === 0
        ? []
        : [`Se omitieron ${ignoredEvents} eventos por ser de otro juego o por equipos.`],
  };
}

function getSinglePlayer(
  entrantId: string,
  participants: readonly {
    readonly player: { readonly id: string; readonly gamerTag: string | null } | null;
  }[],
) {
  const linkedPlayers = participants.flatMap((participant) =>
    participant.player === null ? [] : [participant.player],
  );
  if (linkedPlayers.length !== 1) {
    throw new Error(
      `El entrant ${entrantId} no tiene exactamente un player.id; este lote solo admite eventos individuales y no puede asociar un fantasma de forma idempotente.`,
    );
  }
  const [player] = linkedPlayers;
  if (!player) throw new Error(`El entrant ${entrantId} no tiene player.id.`);
  return player;
}

function candidatesFromStandings(page: StartggStandingsPage) {
  const rows = page.event?.standings.nodes ?? [];
  return rows.flatMap((row) => {
    if (!row.entrant) return [];
    const player = getSinglePlayer(row.entrant.id, row.entrant.participants);
    return [{ startggId: player.id, gamertag: player.gamerTag }];
  });
}

function candidatesFromSets(page: StartggSetsPage) {
  const rows = page.event?.sets.nodes ?? [];
  return rows.flatMap((row) =>
    row.slots.flatMap((slot) => {
      if (!slot.entrant) return [];
      const player = getSinglePlayer(slot.entrant.id, slot.entrant.participants);
      return [{ startggId: player.id, gamertag: player.gamerTag }];
    }),
  );
}

async function getLocalEvent(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  externalEventId: string,
  tournamentId: string,
) {
  const [event] = await database
    .select({ id: startggEvents.id })
    .from(startggEvents)
    .where(
      and(
        eq(startggEvents.startggId, externalEventId),
        eq(startggEvents.tournamentId, tournamentId),
      ),
    )
    .limit(1);
  if (!event)
    throw new Error("El evento no pertenece a esta importación o todavía no se ha importado.");
  return event;
}

export async function importStandingsPage(input: {
  readonly importId: string;
  readonly eventId: string;
  readonly page: number;
}): Promise<ImportPageResult> {
  const database = await createTournamentDatabase();
  const { details } = await getImportContext(database, input.importId);
  const event = await getLocalEvent(database, input.eventId, details.tournamentId);
  const response = await fetchStandingsPage(createClient(), input.eventId, input.page);
  const connection = response.event?.standings;
  if (!connection) throw new Error("No se encontró el evento en start.gg.");
  const totalPages = connection.pageInfo.totalPages ?? (connection.pageInfo.total === 0 ? 0 : 1);
  if ((totalPages === 0 && input.page !== 1) || (totalPages > 0 && input.page > totalPages)) {
    throw new Error("El número de página excede las páginas disponibles.");
  }
  const candidates = candidatesFromStandings(response);
  const playerIds = await ensureStartggPlayers(candidates);
  const placements = connection.nodes.flatMap((row) => {
    const participant = row.entrant?.participants.find((item) => item.player !== null);
    const externalPlayerId = participant?.player?.id;
    const playerId = externalPlayerId ? playerIds.get(externalPlayerId) : undefined;
    return row.placement !== null && playerId
      ? [{ eventId: event.id, playerId, placement: row.placement }]
      : [];
  });
  if (placements.length > 0) {
    await database
      .insert(startggStandings)
      .values(placements)
      .onConflictDoUpdate({
        target: [startggStandings.eventId, startggStandings.playerId],
        set: { placement: sql`excluded.placement` },
      });
  }

  const progress = await recordPageProgress({
    database,
    importId: input.importId,
    details,
    step: "standings",
    eventId: input.eventId,
    page: input.page,
    totalPages,
  });
  return {
    importId: input.importId,
    step: "standings",
    eventId: input.eventId,
    page: input.page,
    rowsImported: placements.length,
    totalPages,
    hasMore: input.page < totalPages,
    importCompleted: progress.importCompleted,
    warnings: [],
  };
}

function resolveSetPlayer(
  entrantId: string | undefined,
  entrantPlayers: ReadonlyMap<string, string>,
): string | null {
  return entrantId === undefined ? null : (entrantPlayers.get(entrantId) ?? null);
}

function entrantPlayerMap(
  page: StartggSetsPage,
  playerIds: ReadonlyMap<string, string>,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const set of page.event?.sets.nodes ?? []) {
    for (const slot of set.slots) {
      const entrant = slot.entrant;
      const player = entrant ? getSinglePlayer(entrant.id, entrant.participants) : null;
      const localPlayerId = player ? playerIds.get(player.id) : undefined;
      if (entrant && localPlayerId) result.set(entrant.id, localPlayerId);
    }
  }
  return result;
}

export async function importSetsPage(input: {
  readonly importId: string;
  readonly eventId: string;
  readonly page: number;
}): Promise<ImportPageResult> {
  const database = await createTournamentDatabase();
  const { details } = await getImportContext(database, input.importId);
  const event = await getLocalEvent(database, input.eventId, details.tournamentId);
  const response = await fetchSetsPage(createClient(), input.eventId, input.page);
  const connection = response.event?.sets;
  if (!connection) throw new Error("No se encontró el evento en start.gg.");
  const totalPages = connection.pageInfo.totalPages ?? (connection.pageInfo.total === 0 ? 0 : 1);
  if ((totalPages === 0 && input.page !== 1) || (totalPages > 0 && input.page > totalPages)) {
    throw new Error("El número de página excede las páginas disponibles.");
  }

  const candidates = candidatesFromSets(response);
  const playerIds = await ensureStartggPlayers(candidates);
  const entrantPlayers = entrantPlayerMap(response, playerIds);
  const setRows = connection.nodes.map((set) => {
    const first = set.slots[0];
    const second = set.slots[1];
    const rawScore1 = first?.standing?.stats?.score?.value;
    const rawScore2 = second?.standing?.stats?.score?.value;
    const firstEntrantId = first?.entrant?.id;
    const secondEntrantId = second?.entrant?.id;
    const winnerId = set.winnerId ? resolveSetPlayer(set.winnerId, entrantPlayers) : null;
    return {
      startggId: set.id,
      eventId: event.id,
      roundText: set.fullRoundText,
      player1Id: resolveSetPlayer(firstEntrantId, entrantPlayers),
      player2Id: resolveSetPlayer(secondEntrantId, entrantPlayers),
      winnerId,
      score1: normalizeSetScore(rawScore1),
      score2: normalizeSetScore(rawScore2),
      isDq: isDisqualifiedSet(set.displayScore, [rawScore1, rawScore2]),
      completedAt: toDate(set.completedAt),
    };
  });
  if (setRows.length > 0) {
    await database
      .insert(startggSets)
      .values(setRows)
      .onConflictDoUpdate({
        target: startggSets.startggId,
        set: {
          eventId: sql`excluded.event_id`,
          roundText: sql`excluded.round_text`,
          player1Id: sql`excluded.player1_id`,
          player2Id: sql`excluded.player2_id`,
          winnerId: sql`excluded.winner_id`,
          score1: sql`excluded.score1`,
          score2: sql`excluded.score2`,
          isDq: sql`excluded.is_dq`,
          completedAt: sql`excluded.completed_at`,
        },
      });
  }

  const progress = await recordPageProgress({
    database,
    importId: input.importId,
    details,
    step: "sets",
    eventId: input.eventId,
    page: input.page,
    totalPages,
  });
  return {
    importId: input.importId,
    step: "sets",
    eventId: input.eventId,
    page: input.page,
    rowsImported: setRows.length,
    totalPages,
    hasMore: input.page < totalPages,
    importCompleted: progress.importCompleted,
    warnings: [],
  };
}
