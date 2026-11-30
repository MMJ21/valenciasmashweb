import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { env } from "@/lib/config/env";
import { ensureStartggPlayers } from "@/modules/players";
import { createTournamentDatabase } from "../infra/database";
import {
  startggEvents,
  startggImportLog,
  startggTournaments,
  tournamentImportEvents,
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
import { hasCompletedEveryPage } from "../domain/import-progress";
import { user } from "../../../lib/db/auth-schema";

const importDetailsSchema = z.object({
  slug: z.string(),
  tournamentId: z.string(),
  startggTournamentId: z.string(),
  pendingTournament: z
    .object({
      startggId: z.string(),
      name: z.string(),
      slug: z.string(),
      startAt: z.number().nullable(),
      city: z.string().nullable(),
      isOnline: z.boolean(),
      state: z.number(),
      numAttendees: z.number().nullable(),
      url: z.string(),
    })
    .optional(),
  eventIds: z.array(z.string()).default([]),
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
  importedEvents: z
    .array(z.object({ id: z.string(), name: z.string(), numEntrants: z.number().nullable() }))
    .optional(),
});

export type ImportStep = "events" | "standings" | "sets";

export interface ImportAccess {
  readonly userId: string;
  readonly isAdmin: boolean;
}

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
  readonly eventsImported: number | null;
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

function resolveTotalPages(pageInfo: {
  readonly total: number | null;
  readonly totalPages: number | null;
  readonly perPage: number | null;
}): number {
  if (pageInfo.totalPages !== null) return pageInfo.totalPages;
  if (pageInfo.total === 0) return 0;
  if (pageInfo.total !== null && pageInfo.perPage !== null) {
    return Math.ceil(pageInfo.total / pageInfo.perPage);
  }
  throw new Error("start.gg no devolvió datos suficientes para determinar las páginas del lote.");
}

function detailsForLog(details: unknown): z.infer<typeof importDetailsSchema> {
  return importDetailsSchema.parse(details);
}

function detailRecord(details: unknown): Record<string, unknown> {
  const parsed = z.record(z.string(), z.unknown()).safeParse(details);
  return parsed.success ? parsed.data : {};
}

async function assertLatestImportForSlug(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  importId: string,
  slug: string,
  startggTournamentId?: string,
): Promise<void> {
  const [latest] = await database
    .select({ id: startggImportLog.id })
    .from(startggImportLog)
    .where(
      and(
        inArray(startggImportLog.action, ["import", "reimport"]),
        inArray(startggImportLog.status, ["initializing", "in_progress", "completed"]),
        startggTournamentId
          ? or(
              sql`${startggImportLog.details}->>'slug' = ${slug}`,
              sql`${startggImportLog.details}->>'startggTournamentId' = ${startggTournamentId}`,
            )
          : sql`${startggImportLog.details}->>'slug' = ${slug}`,
      ),
    )
    .orderBy(desc(startggImportLog.createdAt), desc(startggImportLog.id))
    .limit(1);
  if (!latest || latest.id !== importId) {
    throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
  }
}

function activeImportIdExpression(input: {
  readonly importId: string;
  readonly createdAt: Date;
  readonly slug: string;
  readonly startggTournamentId?: string;
}): SQL {
  const identityCondition = input.startggTournamentId
    ? sql`(
        newer.details->>'slug' = ${input.slug}
        OR newer.details->>'startggTournamentId' = ${input.startggTournamentId}
      )`
    : sql`newer.details->>'slug' = ${input.slug}`;
  return sql`CASE WHEN NOT EXISTS (
    SELECT 1 FROM import_log AS newer
    WHERE newer.id <> ${input.importId}
      AND newer.action IN ('import', 'reimport')
      AND newer.status IN ('initializing', 'in_progress', 'completed')
      AND ${identityCondition}
      AND (
        newer.created_at > ${input.createdAt}
        OR (newer.created_at = ${input.createdAt} AND newer.id > ${input.importId})
      )
  ) THEN ${input.importId} ELSE ${startggTournaments.activeImportId} END`;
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
  access: ImportAccess,
): Promise<TournamentImportProgress | null> {
  const database = await createTournamentDatabase();
  const [log] = await database
    .select({
      id: startggImportLog.id,
      userId: startggImportLog.userId,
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
  if (!access.isAdmin && log.userId !== access.userId) return null;
  if (log.status === "failed" || log.status === "superseded") {
    const details = detailRecord(log.details);
    return {
      id: log.id,
      status: log.status,
      slug: typeof details.slug === "string" ? details.slug : "",
      eventsImported: null,
      events: [],
    };
  }
  if (log.status === "initializing") {
    const details = detailRecord(log.details);
    return {
      id: log.id,
      status: log.status,
      slug: typeof details.slug === "string" ? details.slug : "",
      eventsImported: null,
      events: [],
    };
  }

  const details = detailsForLog(log.details);
  if (log.status === "in_progress") {
    await assertCurrentImport(database, log.id, details.tournamentId);
  }
  const storedEvents =
    details.eventsImported === undefined || details.eventIds.length === 0
      ? []
      : log.status === "completed"
        ? await database
            .select({
              startggId: startggEvents.startggId,
              name: startggEvents.name,
              numEntrants: startggEvents.numEntrants,
            })
            .from(startggEvents)
            .where(
              and(
                eq(startggEvents.tournamentId, details.tournamentId),
                inArray(startggEvents.startggId, details.eventIds),
              ),
            )
        : await database
            .select({
              startggId: tournamentImportEvents.startggId,
              name: tournamentImportEvents.name,
              numEntrants: tournamentImportEvents.numEntrants,
            })
            .from(tournamentImportEvents)
            .where(
              and(
                eq(tournamentImportEvents.importId, importId),
                inArray(tournamentImportEvents.startggId, details.eventIds),
              ),
            );

  return {
    id: log.id,
    status: log.status,
    slug: details.slug,
    eventsImported: details.eventsImported ?? null,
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
  const [existingBySlug] = await database
    .select({ id: startggTournaments.id, activeImportId: startggTournaments.activeImportId })
    .from(startggTournaments)
    .where(eq(startggTournaments.slug, input.slug))
    .limit(1);
  const action = existingBySlug ? "reimport" : "import";
  const [log] = await database
    .insert(startggImportLog)
    .values({
      userId: input.userId,
      tournamentId: existingBySlug?.id ?? null,
      action,
      status: "initializing",
      details: {
        slug: input.slug,
        ...(existingBySlug ? { tournamentId: existingBySlug.id } : {}),
        pages: { standings: {}, sets: {} },
      },
    })
    .returning();
  if (!log) throw new Error("No se pudo iniciar el registro de importación.");

  const activeImportExpression = activeImportIdExpression({
    importId: log.id,
    createdAt: log.createdAt,
    slug: input.slug,
  });

  if (existingBySlug) {
    try {
      await assertLatestImportForSlug(database, log.id, input.slug);
      const [activated] = await database
        .update(startggTournaments)
        .set({ activeImportId: activeImportExpression })
        .where(eq(startggTournaments.id, existingBySlug.id))
        .returning();
      if (activated?.activeImportId !== log.id) {
        throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
      }
      await supersedeImport(database, existingBySlug.activeImportId, log.id);
    } catch (error: unknown) {
      const status =
        error instanceof Error && error.message.includes("sustituida") ? "superseded" : "failed";
      await database
        .update(startggImportLog)
        .set({ status })
        .where(eq(startggImportLog.id, log.id));
      throw error;
    }
  }

  let affectedTournamentId = existingBySlug?.id ?? null;
  try {
    const response = await fetchTournamentData(createClient(), input.slug);
    const tournament = response.tournament;
    if (!tournament) throw new Error("No se encontró el torneo en start.gg.");
    await database
      .update(startggImportLog)
      .set({
        details: sql`${startggImportLog.details} || jsonb_build_object('startggTournamentId', ${String(tournament.id)})`,
      })
      .where(and(eq(startggImportLog.id, log.id), eq(startggImportLog.status, "initializing")));
    await assertLatestImportForSlug(database, log.id, input.slug, tournament.id);
    const activeExternalImportExpression = activeImportIdExpression({
      importId: log.id,
      createdAt: log.createdAt,
      slug: input.slug,
      startggTournamentId: tournament.id,
    });

    const [existingByExternalId] = await database
      .select({ id: startggTournaments.id, activeImportId: startggTournaments.activeImportId })
      .from(startggTournaments)
      .where(eq(startggTournaments.startggId, tournament.id))
      .limit(1);
    const storedTournamentId = existingByExternalId?.id ?? existingBySlug?.id;
    if (storedTournamentId) {
      affectedTournamentId = storedTournamentId;
      const [activated] = await database
        .update(startggTournaments)
        .set({ activeImportId: activeExternalImportExpression })
        .where(eq(startggTournaments.id, storedTournamentId))
        .returning();
      if (activated?.activeImportId !== log.id) {
        throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
      }
      await supersedeImport(database, existingByExternalId?.activeImportId ?? null, log.id);
    } else {
      const [createdTournament] = await database
        .insert(startggTournaments)
        .values({
          startggId: tournament.id,
          name: tournament.name,
          slug: tournament.slug,
          startAt: toDate(tournament.startAt),
          city: tournament.city,
          isOnline: tournament.isOnline,
          state: "importing",
          numAttendees: tournament.numAttendees,
          url: `https://www.start.gg/${tournament.slug}`,
          importedAt: new Date(),
          activeImportId: log.id,
        })
        .onConflictDoUpdate({
          target: startggTournaments.startggId,
          set: { activeImportId: activeExternalImportExpression },
        })
        .returning();
      if (!createdTournament) throw new Error("No se pudo reservar el torneo para importarlo.");
      if (createdTournament.activeImportId !== log.id) {
        throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
      }
      affectedTournamentId = createdTournament.id;
    }
    if (existingByExternalId && !existingBySlug) {
      await database
        .update(startggImportLog)
        .set({ action: "reimport" })
        .where(eq(startggImportLog.id, log.id));
    }

    const details = {
      slug: tournament.slug,
      tournamentId: affectedTournamentId,
      startggTournamentId: tournament.id,
      eventIds: [],
      pendingTournament: {
        startggId: tournament.id,
        name: tournament.name,
        slug: tournament.slug,
        startAt: tournament.startAt,
        city: tournament.city,
        isOnline: tournament.isOnline,
        state: tournament.state,
        numAttendees: tournament.numAttendees,
        url: `https://www.start.gg/${tournament.slug}`,
      },
      pages: { standings: {}, sets: {} },
    };
    await database
      .update(startggImportLog)
      .set({ tournamentId: affectedTournamentId, status: "in_progress", details })
      .where(eq(startggImportLog.id, log.id));

    return {
      importId: log.id,
      tournamentId: affectedTournamentId,
      eventCount: tournament.events.filter(
        (event) => event.videogame?.id === "1386" && event.entrantSizeMin === 1,
      ).length,
    };
  } catch (error: unknown) {
    const status =
      error instanceof Error && error.message.includes("sustituida") ? "superseded" : "failed";
    await database
      .update(startggImportLog)
      .set({
        status,
        details: {
          slug: input.slug,
          ...(affectedTournamentId ? { tournamentId: affectedTournamentId } : {}),
          pages: { standings: {}, sets: {} },
          error: error instanceof Error ? error.message.slice(0, 500) : "Error desconocido",
        },
      })
      .where(eq(startggImportLog.id, log.id));
    if (affectedTournamentId) {
      await database
        .update(startggTournaments)
        .set({ activeImportId: null })
        .where(
          and(
            eq(startggTournaments.id, affectedTournamentId),
            eq(startggTournaments.activeImportId, log.id),
          ),
        );
    }
    throw error;
  }
}

async function getImportContext(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  importId: string,
  access: ImportAccess,
  allowCompleted = false,
) {
  const [log] = await database
    .select({
      id: startggImportLog.id,
      userId: startggImportLog.userId,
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
  if (!access.isAdmin && log.userId !== access.userId) {
    throw new Error("No se encontró la importación.");
  }
  if (log.status !== "in_progress" && !(allowCompleted && log.status === "completed")) {
    throw new Error("La importación ya no está en curso.");
  }
  const details = detailsForLog(log.details);
  if (log.status === "in_progress") {
    await assertCurrentImport(database, importId, details.tournamentId);
  }
  return { log, details };
}

async function assertCurrentImport(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  importId: string,
  tournamentId: string,
): Promise<void> {
  const [tournament] = await database
    .select({ activeImportId: startggTournaments.activeImportId })
    .from(startggTournaments)
    .where(eq(startggTournaments.id, tournamentId))
    .limit(1);
  if (!tournament || tournament.activeImportId !== importId) {
    throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
  }
}

function currentImportGuard(importId: string, tournamentId: string): SQL {
  return sql`SELECT 1 / COUNT(*) FROM (
    SELECT id FROM tournaments
    WHERE id = ${tournamentId} AND active_import_id = ${importId}
    FOR UPDATE
  ) AS current_import`;
}

function stagedPageCompletionGuard(importId: string): SQL {
  return sql`WITH locked_import AS (
    SELECT id, details FROM import_log
    WHERE id = ${importId} AND status = 'in_progress'
    FOR UPDATE
  ), required_pages AS (
    SELECT progress.value AS progress
    FROM locked_import AS imported
    CROSS JOIN LATERAL jsonb_array_elements_text(
      COALESCE(imported.details->'eventIds', '[]'::jsonb)
    ) AS event(event_id)
    CROSS JOIN LATERAL (VALUES
      (imported.details #> ARRAY['pages', 'standings', event.event_id]),
      (imported.details #> ARRAY['pages', 'sets', event.event_id])
    ) AS progress(value)
  ), incomplete_pages AS (
    SELECT 1
    FROM required_pages
    WHERE progress IS NULL OR NOT COALESCE(
      CASE
        WHEN (progress->>'totalPages')::integer = 0
          THEN COALESCE(progress->'completedPages', '[]'::jsonb) @> '[1]'::jsonb
        ELSE (
          SELECT COUNT(DISTINCT page.value::integer) = (progress->>'totalPages')::integer
          FROM jsonb_array_elements_text(
            COALESCE(progress->'completedPages', '[]'::jsonb)
          ) AS page(value)
          WHERE page.value::integer BETWEEN 1 AND (progress->>'totalPages')::integer
        )
      END,
      false
    )
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM locked_import)
    AND NOT EXISTS (SELECT 1 FROM incomplete_pages)
    THEN 1 ELSE (
      'STARTGG_IMPORT_PAGES_INCOMPLETE' ||
      COALESCE((SELECT id::text FROM locked_import LIMIT 1), '')
    )::integer END`;
}

function isIncompletePageGuardFailure(error: unknown): boolean {
  let current: unknown = error;
  const seen = new Set<object>();
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    if (
      "code" in current &&
      current.code === "22P02" &&
      "message" in current &&
      typeof current.message === "string" &&
      current.message.includes("STARTGG_IMPORT_PAGES_INCOMPLETE")
    ) {
      return true;
    }
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

async function supersedeImport(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  previousImportId: string | null,
  currentImportId: string,
): Promise<void> {
  if (!previousImportId || previousImportId === currentImportId) return;
  await executeImportStatements(database, [
    sql`UPDATE import_log SET status = 'superseded'
      WHERE id = ${previousImportId} AND status IN ('initializing', 'in_progress')`,
    sql`DELETE FROM tournament_import_standings WHERE import_id = ${previousImportId}`,
    sql`DELETE FROM tournament_import_sets WHERE import_id = ${previousImportId}`,
    sql`DELETE FROM tournament_import_events WHERE import_id = ${previousImportId}`,
  ]);
}

function hasPostgresCode(error: unknown, code: string): boolean {
  let current: unknown = error;
  const seen = new Set<object>();
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && current.code === code) return true;
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

function hasPostgresMessage(error: unknown, code: string, marker: string): boolean {
  let current: unknown = error;
  const seen = new Set<object>();
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    if (
      "code" in current &&
      current.code === code &&
      "message" in current &&
      typeof current.message === "string" &&
      current.message.includes(marker)
    ) {
      return true;
    }
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

function pageRequestKey(step: "standings" | "sets", eventId: string): string {
  return JSON.stringify([step, eventId]);
}

function pageRequestTokenGuard(input: {
  readonly importId: string;
  readonly step: "standings" | "sets";
  readonly eventId: string;
  readonly requestToken: string;
}): SQL {
  const key = pageRequestKey(input.step, input.eventId);
  return sql`WITH current_page_request AS (
    SELECT id FROM import_log
    WHERE id = ${input.importId}
      AND details #>> ARRAY['pageRequestTokens', ${key}]::text[] = ${input.requestToken}
    FOR UPDATE
  )
  SELECT (CASE WHEN EXISTS (SELECT 1 FROM current_page_request)
    THEN '1' ELSE 'STARTGG_STALE_PAGE_RESPONSE' END)::integer`;
}

async function reservePageRequest(input: {
  readonly database: Awaited<ReturnType<typeof createTournamentDatabase>>;
  readonly importId: string;
  readonly tournamentId: string;
  readonly step: "standings" | "sets";
  readonly eventId: string;
}): Promise<string> {
  const requestToken = randomUUID();
  const key = pageRequestKey(input.step, input.eventId);
  try {
    await executeImportStatements(input.database, [
      currentImportGuard(input.importId, input.tournamentId),
      sql`UPDATE import_log SET details = jsonb_set(
        details || jsonb_build_object(
          'pageRequestTokens', COALESCE(details->'pageRequestTokens', '{}'::jsonb)
        ),
        ARRAY['pageRequestTokens', ${key}]::text[],
        to_jsonb(${requestToken}::text),
        true
      ) WHERE id = ${input.importId} AND status = 'in_progress'`,
    ]);
  } catch (error: unknown) {
    if (hasPostgresCode(error, "22012")) {
      throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
    }
    throw error;
  }
  return requestToken;
}

async function executePageStatements(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  statements: readonly SQL[],
): Promise<void> {
  try {
    await executeImportStatements(database, statements);
  } catch (error: unknown) {
    if (hasPostgresCode(error, "22012")) {
      throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
    }
    if (hasPostgresMessage(error, "22P02", "STARTGG_STALE_PAGE_RESPONSE")) {
      throw new Error("La respuesta de esta página quedó obsoleta; vuelve a intentarlo.");
    }
    throw error;
  }
}

async function getStoredTournamentEvents(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  importId: string,
  access: ImportAccess,
): Promise<
  readonly { readonly id: string; readonly name: string; readonly numEntrants: number | null }[]
> {
  const { log, details } = await getImportContext(database, importId, access, true);
  if (details.eventsImported === undefined) {
    throw new Error("No se guardó el resultado de la importación de eventos.");
  }
  if (details.importedEvents !== undefined) return details.importedEvents;
  if (log.status === "completed") return [];
  if (details.eventIds.length === 0) return [];
  return database
    .select({
      id: tournamentImportEvents.startggId,
      name: tournamentImportEvents.name,
      numEntrants: tournamentImportEvents.numEntrants,
    })
    .from(tournamentImportEvents)
    .where(
      and(
        eq(tournamentImportEvents.importId, importId),
        inArray(tournamentImportEvents.startggId, details.eventIds),
      ),
    );
}

export function buildTournamentEventStagingStatements(input: {
  readonly importId: string;
  readonly tournamentId: string;
  readonly events: readonly {
    readonly id: string;
    readonly name: string;
    readonly numEntrants: number | null;
  }[];
}): readonly SQL[] {
  const stagedEvents = JSON.stringify(
    input.events.map((event) => ({
      import_id: input.importId,
      startgg_id: event.id,
      name: event.name,
      videogame_id: "1386",
      num_entrants: event.numEntrants,
    })),
  );
  const eventIds = JSON.stringify(input.events.map((event) => event.id));
  const writeOnlyIfUninitialized = sql`NOT EXISTS (
    SELECT 1 FROM import_log
    WHERE id = ${input.importId} AND details ? 'eventsImported'
  )`;
  return [
    currentImportGuard(input.importId, input.tournamentId),
    sql`INSERT INTO tournament_import_events (import_id, startgg_id, name, videogame_id, num_entrants)
      SELECT import_id, startgg_id, name, videogame_id, num_entrants
      FROM jsonb_to_recordset(${stagedEvents}::jsonb) AS incoming(
        import_id uuid, startgg_id text, name text, videogame_id text, num_entrants integer
      )
      WHERE ${writeOnlyIfUninitialized}
      ON CONFLICT (import_id, startgg_id) DO UPDATE SET
        name = EXCLUDED.name,
        videogame_id = EXCLUDED.videogame_id,
        num_entrants = EXCLUDED.num_entrants`,
    sql`DELETE FROM tournament_import_events AS staged
      WHERE staged.import_id = ${input.importId}
        AND ${writeOnlyIfUninitialized}
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(${eventIds}::jsonb) AS current_ids(id)
          WHERE current_ids.id = staged.startgg_id
        )`,
    sql`DELETE FROM tournament_import_standings AS staged
      WHERE staged.import_id = ${input.importId}
        AND ${writeOnlyIfUninitialized}
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(${eventIds}::jsonb) AS current_ids(id)
          WHERE current_ids.id = staged.event_startgg_id
        )`,
    sql`DELETE FROM tournament_import_sets AS staged
      WHERE staged.import_id = ${input.importId}
        AND ${writeOnlyIfUninitialized}
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(${eventIds}::jsonb) AS current_ids(id)
          WHERE current_ids.id = staged.event_startgg_id
        )`,
    sql`UPDATE import_log SET details = details || ${JSON.stringify({
      eventsImported: input.events.length,
      eventIds: input.events.map((event) => event.id),
      importedEvents: input.events.map((event) => ({
        id: event.id,
        name: event.name,
        numEntrants: event.numEntrants,
      })),
    })}::jsonb
      WHERE id = ${input.importId}
        AND status = 'in_progress'
        AND NOT (details ? 'eventsImported')`,
  ];
}

async function stageTournamentEvents(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  input: {
    readonly importId: string;
    readonly tournamentId: string;
    readonly events: readonly {
      readonly id: string;
      readonly name: string;
      readonly numEntrants: number | null;
    }[];
    readonly access: ImportAccess;
  },
): Promise<
  readonly { readonly id: string; readonly name: string; readonly numEntrants: number | null }[]
> {
  try {
    await executeImportStatements(database, buildTournamentEventStagingStatements(input));
  } catch (error: unknown) {
    if (!hasPostgresCode(error, "22012")) throw error;
    try {
      return await getStoredTournamentEvents(database, input.importId, input.access);
    } catch {
      throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
    }
  }
  return getStoredTournamentEvents(database, input.importId, input.access);
}

async function executeImportStatements(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  statements: readonly SQL[],
): Promise<void> {
  if ("batch" in database) {
    const queries = statements.map((statement) => database.execute(statement));
    const [first, ...rest] = queries;
    if (first) await database.batch([first, ...rest]);
    return;
  }
  await database.transaction(async (transaction) => {
    for (const statement of statements) await transaction.execute(statement);
  });
}

export async function recordTournamentImportPageProgress(input: {
  readonly database: Awaited<ReturnType<typeof createTournamentDatabase>>;
  readonly importId: string;
  readonly tournamentId: string;
  readonly step: "standings" | "sets";
  readonly eventId: string;
  readonly page: number;
  readonly totalPages: number;
}): Promise<void> {
  const { path, hasChangedTotal, nextProgress } = buildPageProgressMutation({
    importId: input.importId,
    step: input.step,
    eventId: input.eventId,
    completedPage: input.page,
    totalPages: input.totalPages,
  });
  const invalidateStagedRows =
    input.step === "sets"
      ? sql`DELETE FROM tournament_import_sets
          WHERE import_id = ${input.importId}
            AND event_startgg_id = ${input.eventId}
            AND ${hasChangedTotal}`
      : sql`DELETE FROM tournament_import_standings
          WHERE import_id = ${input.importId}
            AND event_startgg_id = ${input.eventId}
            AND ${hasChangedTotal}`;
  try {
    await executeImportStatements(input.database, [
      currentImportGuard(input.importId, input.tournamentId),
      invalidateStagedRows,
      sql`UPDATE import_log SET details = jsonb_set(details, ${path}, ${nextProgress}, true)
        WHERE id = ${input.importId} AND status = 'in_progress'`,
    ]);
  } catch (error: unknown) {
    if (hasPostgresCode(error, "22012")) {
      throw new Error("Esta importación fue sustituida por otra ejecución más reciente.");
    }
    throw error;
  }
}

function buildPageProgressMutation(input: {
  readonly importId: string;
  readonly step: "standings" | "sets";
  readonly eventId: string;
  readonly completedPage: number | null;
  readonly totalPages: number;
}): { readonly path: SQL; readonly hasChangedTotal: SQL; readonly nextProgress: SQL } {
  const path = sql`ARRAY['pages', ${input.step}, ${input.eventId}]::text[]`;
  const totalPagesPath = sql`ARRAY['pages', ${input.step}, ${input.eventId}, 'totalPages']::text[]`;
  const hasChangedTotal = sql`COALESCE((
    SELECT (details #>> ${totalPagesPath})::integer IS DISTINCT FROM ${input.totalPages}::integer
    FROM import_log WHERE id = ${input.importId}
  ), true)`;
  const nextProgress = sql`CASE
    WHEN ${hasChangedTotal} THEN jsonb_build_object(
      'totalPages', ${input.totalPages}::integer,
      'completedPages', CASE
        WHEN ${input.completedPage === null} THEN '[]'::jsonb
        ELSE jsonb_build_array(${input.completedPage ?? 0}::integer)
      END
    )
    ELSE COALESCE(details #> ${path}, '{}'::jsonb) || jsonb_build_object(
      'totalPages', ${input.totalPages}::integer,
      'completedPages', (
        SELECT COALESCE(jsonb_agg(page_number ORDER BY page_number), '[]'::jsonb)
        FROM (
          SELECT DISTINCT page_number
          FROM (
            SELECT value::integer AS page_number
            FROM jsonb_array_elements_text(
              COALESCE(details #> ARRAY['pages', ${input.step}, ${input.eventId}, 'completedPages'], '[]'::jsonb)
            ) AS old_pages(value)
            UNION SELECT ${input.completedPage ?? 0}::integer
              WHERE ${input.completedPage !== null}
          ) AS all_pages
        ) AS unique_pages
      )
    )
  END`;
  return { path, hasChangedTotal, nextProgress };
}

export function buildStandingsPageStatements(input: {
  readonly importId: string;
  readonly tournamentId: string;
  readonly eventId: string;
  readonly requestToken: string;
  readonly page: number;
  readonly completedPage: number | null;
  readonly totalPages: number;
  readonly placements: readonly { readonly playerId: string; readonly placement: number }[];
}): readonly SQL[] {
  const { path, hasChangedTotal, nextProgress } = buildPageProgressMutation({
    importId: input.importId,
    step: "standings",
    eventId: input.eventId,
    completedPage: input.completedPage,
    totalPages: input.totalPages,
  });
  const stagedPlacements = JSON.stringify(
    input.placements.map((placement) => ({
      import_id: input.importId,
      event_startgg_id: input.eventId,
      player_id: placement.playerId,
      placement: placement.placement,
      page_number: input.page,
    })),
  );
  return [
    currentImportGuard(input.importId, input.tournamentId),
    pageRequestTokenGuard({
      importId: input.importId,
      step: "standings",
      eventId: input.eventId,
      requestToken: input.requestToken,
    }),
    sql`DELETE FROM tournament_import_standings
      WHERE import_id = ${input.importId}
        AND event_startgg_id = ${input.eventId}
        AND ${hasChangedTotal}`,
    sql`DELETE FROM tournament_import_standings
      WHERE import_id = ${input.importId}
        AND event_startgg_id = ${input.eventId}
        AND page_number = ${input.page}
        AND ${input.completedPage !== null}`,
    sql`INSERT INTO tournament_import_standings
      (import_id, event_startgg_id, player_id, placement, page_number)
      SELECT import_id, event_startgg_id, player_id, placement, page_number
      FROM jsonb_to_recordset(${stagedPlacements}::jsonb) AS incoming(
        import_id uuid, event_startgg_id text, player_id uuid, placement integer, page_number integer
      )
      ON CONFLICT (import_id, event_startgg_id, player_id) DO UPDATE SET
        placement = EXCLUDED.placement,
        page_number = EXCLUDED.page_number`,
    sql`UPDATE import_log SET details = jsonb_set(details, ${path}, ${nextProgress}, true)
      WHERE id = ${input.importId} AND status = 'in_progress'`,
  ];
}

export async function completeTournamentImport(
  importId: string,
  access: ImportAccess,
): Promise<boolean> {
  const database = await createTournamentDatabase();
  const { log, details } = await getImportContext(database, importId, access, true);
  if (log.status === "completed") return true;
  if (details.eventsImported === undefined || !details.pendingTournament) return false;
  if (details.eventsImported !== details.eventIds.length) return false;

  const stagedEvents = await database
    .select({ startggId: tournamentImportEvents.startggId })
    .from(tournamentImportEvents)
    .where(eq(tournamentImportEvents.importId, importId));
  if (
    stagedEvents.length !== details.eventIds.length ||
    stagedEvents.some((event) => !details.eventIds.includes(event.startggId))
  ) {
    return false;
  }
  if (
    !details.eventIds.every(
      (eventId) =>
        hasCompletedEveryPage(details.pages.standings[eventId]) &&
        hasCompletedEveryPage(details.pages.sets[eventId]),
    )
  ) {
    return false;
  }

  await commitStagedTournamentData(database, {
    importId,
    tournamentId: details.tournamentId,
    pendingTournament: details.pendingTournament,
  });
  return true;
}

export async function commitStagedTournamentData(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  input: {
    readonly importId: string;
    readonly tournamentId: string;
    readonly pendingTournament: NonNullable<
      z.infer<typeof importDetailsSchema>["pendingTournament"]
    >;
  },
): Promise<void> {
  const statements: SQL[] = [
    currentImportGuard(input.importId, input.tournamentId),
    stagedPageCompletionGuard(input.importId),
    sql`INSERT INTO events (startgg_id, tournament_id, name, videogame_id, num_entrants)
      SELECT startgg_id, ${input.tournamentId}, name, videogame_id, num_entrants
      FROM tournament_import_events
      WHERE import_id = ${input.importId}
      ON CONFLICT (startgg_id) DO UPDATE SET
        tournament_id = EXCLUDED.tournament_id,
        name = EXCLUDED.name,
        videogame_id = EXCLUDED.videogame_id,
        num_entrants = EXCLUDED.num_entrants`,
    sql`INSERT INTO standings (event_id, player_id, placement)
      SELECT event.id, staged.player_id, staged.placement
      FROM tournament_import_standings AS staged
      INNER JOIN events AS event
        ON event.startgg_id = staged.event_startgg_id
        AND event.tournament_id = ${input.tournamentId}
      WHERE staged.import_id = ${input.importId}
      ON CONFLICT (event_id, player_id) DO UPDATE SET placement = EXCLUDED.placement`,
    sql`INSERT INTO sets
      (startgg_id, event_id, round_text, player1_id, player2_id, winner_id, score1, score2, is_dq, completed_at)
      SELECT staged.startgg_id, event.id, staged.round_text, staged.player1_id, staged.player2_id,
        staged.winner_id, staged.score1, staged.score2, staged.is_dq, staged.completed_at
      FROM (
        SELECT DISTINCT ON (startgg_id)
          startgg_id, event_startgg_id, round_text, player1_id, player2_id, winner_id,
          score1, score2, is_dq, completed_at
        FROM tournament_import_sets
        WHERE import_id = ${input.importId}
        ORDER BY startgg_id, event_startgg_id, page_number
      ) AS staged
      INNER JOIN events AS event
        ON event.startgg_id = staged.event_startgg_id
        AND event.tournament_id = ${input.tournamentId}
      ON CONFLICT (startgg_id) DO UPDATE SET
        event_id = EXCLUDED.event_id,
        round_text = EXCLUDED.round_text,
        player1_id = EXCLUDED.player1_id,
        player2_id = EXCLUDED.player2_id,
        winner_id = EXCLUDED.winner_id,
        score1 = EXCLUDED.score1,
        score2 = EXCLUDED.score2,
        is_dq = EXCLUDED.is_dq,
        completed_at = EXCLUDED.completed_at`,
    sql`DELETE FROM standings AS current
      USING events AS event
      WHERE current.event_id = event.id
        AND event.tournament_id = ${input.tournamentId}
        AND NOT EXISTS (
          SELECT 1 FROM tournament_import_standings AS staged
          WHERE staged.import_id = ${input.importId}
            AND staged.event_startgg_id = event.startgg_id
            AND staged.player_id = current.player_id
        )`,
    sql`DELETE FROM sets AS current
      USING events AS event
      WHERE current.event_id = event.id
        AND event.tournament_id = ${input.tournamentId}
        AND NOT EXISTS (
          SELECT 1 FROM tournament_import_sets AS staged
          WHERE staged.import_id = ${input.importId}
            AND staged.event_startgg_id = event.startgg_id
            AND staged.startgg_id = current.startgg_id
        )`,
    sql`DELETE FROM events AS current
      WHERE current.tournament_id = ${input.tournamentId}
        AND NOT EXISTS (
          SELECT 1 FROM tournament_import_events AS staged
          WHERE staged.import_id = ${input.importId}
            AND staged.startgg_id = current.startgg_id
        )`,
    sql`DELETE FROM tournament_import_standings WHERE import_id = ${input.importId}`,
    sql`DELETE FROM tournament_import_sets WHERE import_id = ${input.importId}`,
    sql`DELETE FROM tournament_import_events WHERE import_id = ${input.importId}`,
  ];
  statements.push(
    sql`UPDATE tournaments SET
      startgg_id = ${input.pendingTournament.startggId},
      name = ${input.pendingTournament.name},
      slug = ${input.pendingTournament.slug},
      start_at = ${toDate(input.pendingTournament.startAt)},
      city = ${input.pendingTournament.city},
      is_online = ${input.pendingTournament.isOnline},
      state = ${tournamentState(input.pendingTournament.state, input.pendingTournament.startAt)},
      num_attendees = ${input.pendingTournament.numAttendees},
      url = ${input.pendingTournament.url},
      imported_at = now(),
      active_import_id = NULL
      WHERE id = ${input.tournamentId} AND active_import_id = ${input.importId}`,
    sql`UPDATE import_log SET status = 'completed'
      WHERE id = ${input.importId} AND status = 'in_progress'`,
  );

  try {
    await executeImportStatements(database, statements);
  } catch (error: unknown) {
    if (isIncompletePageGuardFailure(error)) {
      throw new Error("Aún quedan páginas sin importar.");
    }
    throw error;
  }
}

export async function importTournamentEvents(
  importId: string,
  access: ImportAccess,
): Promise<ImportPageResult> {
  const database = await createTournamentDatabase();
  const { details } = await getImportContext(database, importId, access, true);
  if (details.eventsImported !== undefined) {
    const stagedEvents = await getStoredTournamentEvents(database, importId, access);
    return {
      importId,
      step: "events",
      rowsImported: stagedEvents.length,
      events: stagedEvents.map((event) => ({
        eventId: event.id,
        name: event.name,
        numEntrants: event.numEntrants,
      })),
      warnings: [],
    };
  }
  const result = await fetchTournamentData(createClient(), details.slug);
  if (!result.tournament) throw new Error("No se encontró el torneo en start.gg.");

  const events = result.tournament.events.filter(
    (event) => event.videogame?.id === "1386" && event.entrantSizeMin === 1,
  );
  const ignoredEvents = result.tournament.events.length - events.length;
  const storedEvents = await stageTournamentEvents(database, {
    importId,
    tournamentId: details.tournamentId,
    events,
    access,
  });
  const importCompleted =
    storedEvents.length === 0 ? await completeTournamentImport(importId, access) : false;
  return {
    importId,
    step: "events",
    rowsImported: storedEvents.length,
    importCompleted,
    events: storedEvents.map((event) => ({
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
  importId: string,
  externalEventId: string,
) {
  const [event] = await database
    .select({ startggId: tournamentImportEvents.startggId })
    .from(tournamentImportEvents)
    .where(
      and(
        eq(tournamentImportEvents.importId, importId),
        eq(tournamentImportEvents.startggId, externalEventId),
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
  readonly access: ImportAccess;
}): Promise<ImportPageResult> {
  const database = await createTournamentDatabase();
  const { details } = await getImportContext(database, input.importId, input.access);
  const event = await getLocalEvent(database, input.importId, input.eventId);
  const requestToken = await reservePageRequest({
    database,
    importId: input.importId,
    tournamentId: details.tournamentId,
    step: "standings",
    eventId: event.startggId,
  });
  const response = await fetchStandingsPage(createClient(), input.eventId, input.page);
  const connection = response.event?.standings;
  if (!connection) throw new Error("No se encontró el evento en start.gg.");
  const totalPages = resolveTotalPages(connection.pageInfo);
  if ((totalPages === 0 && input.page !== 1) || (totalPages > 0 && input.page > totalPages)) {
    await executePageStatements(
      database,
      buildStandingsPageStatements({
        importId: input.importId,
        tournamentId: details.tournamentId,
        eventId: event.startggId,
        requestToken,
        page: input.page,
        completedPage: null,
        totalPages,
        placements: [],
      }),
    );
    throw new Error("El número de página excede las páginas disponibles.");
  }
  const candidates = candidatesFromStandings(response);
  await assertCurrentImport(database, input.importId, details.tournamentId);
  const playerIds = await ensureStartggPlayers(candidates);
  const placementsWithExternalIds = connection.nodes.flatMap((row) => {
    if (!row.entrant || row.placement === null) return [];
    const player = getSinglePlayer(row.entrant.id, row.entrant.participants);
    const playerId = playerIds.get(player.id);
    return playerId
      ? [
          {
            externalPlayerId: player.id,
            eventStartggId: event.startggId,
            playerId,
            placement: row.placement,
          },
        ]
      : [];
  });
  const placements = placementsWithExternalIds.map(({ playerId, placement }) => ({
    playerId,
    placement,
  }));
  await executePageStatements(
    database,
    buildStandingsPageStatements({
      importId: input.importId,
      tournamentId: details.tournamentId,
      eventId: event.startggId,
      requestToken,
      page: input.page,
      completedPage: input.page,
      totalPages,
      placements: placements.map(({ playerId, placement }) => ({ playerId, placement })),
    }),
  );
  const importCompleted = await completeTournamentImport(input.importId, input.access);
  return {
    importId: input.importId,
    step: "standings",
    eventId: input.eventId,
    page: input.page,
    rowsImported: placements.length,
    totalPages,
    hasMore: input.page < totalPages,
    importCompleted,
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

export function buildSetsPageStatements(input: {
  readonly importId: string;
  readonly tournamentId: string;
  readonly eventId: string;
  readonly requestToken: string;
  readonly page: number;
  readonly completedPage: number | null;
  readonly totalPages: number;
  readonly sets: readonly {
    readonly startggId: string;
    readonly eventStartggId: string;
    readonly roundText: string | null;
    readonly player1Id: string | null;
    readonly player2Id: string | null;
    readonly winnerId: string | null;
    readonly score1: number | null;
    readonly score2: number | null;
    readonly isDq: boolean;
    readonly completedAt: Date | null;
  }[];
}): readonly SQL[] {
  const { path, hasChangedTotal, nextProgress } = buildPageProgressMutation({
    importId: input.importId,
    step: "sets",
    eventId: input.eventId,
    completedPage: input.completedPage,
    totalPages: input.totalPages,
  });
  const stagedSets = JSON.stringify(
    input.sets.map((set) => ({
      import_id: input.importId,
      startgg_id: set.startggId,
      event_startgg_id: set.eventStartggId,
      page_number: input.page,
      round_text: set.roundText,
      player1_id: set.player1Id,
      player2_id: set.player2Id,
      winner_id: set.winnerId,
      score1: set.score1,
      score2: set.score2,
      is_dq: set.isDq,
      completed_at: set.completedAt?.toISOString() ?? null,
    })),
  );
  return [
    currentImportGuard(input.importId, input.tournamentId),
    pageRequestTokenGuard({
      importId: input.importId,
      step: "sets",
      eventId: input.eventId,
      requestToken: input.requestToken,
    }),
    sql`DELETE FROM tournament_import_sets
      WHERE import_id = ${input.importId}
        AND event_startgg_id = ${input.eventId}
        AND ${hasChangedTotal}`,
    sql`DELETE FROM tournament_import_sets
      WHERE import_id = ${input.importId}
        AND event_startgg_id = ${input.eventId}
        AND page_number = ${input.page}
        AND ${input.completedPage !== null}`,
    sql`INSERT INTO tournament_import_sets
      (import_id, startgg_id, event_startgg_id, page_number, round_text, player1_id, player2_id, winner_id, score1, score2, is_dq, completed_at)
      SELECT import_id, startgg_id, event_startgg_id, page_number, round_text, player1_id, player2_id, winner_id, score1, score2, is_dq, completed_at
      FROM jsonb_to_recordset(${stagedSets}::jsonb) AS incoming(
        import_id uuid, startgg_id text, event_startgg_id text, page_number integer, round_text text, player1_id uuid, player2_id uuid,
        winner_id uuid, score1 integer, score2 integer, is_dq boolean, completed_at timestamptz
      )
      ON CONFLICT (import_id, event_startgg_id, page_number, startgg_id) DO UPDATE SET
        event_startgg_id = EXCLUDED.event_startgg_id,
        page_number = EXCLUDED.page_number,
        round_text = EXCLUDED.round_text,
        player1_id = EXCLUDED.player1_id,
        player2_id = EXCLUDED.player2_id,
        winner_id = EXCLUDED.winner_id,
        score1 = EXCLUDED.score1,
        score2 = EXCLUDED.score2,
        is_dq = EXCLUDED.is_dq,
        completed_at = EXCLUDED.completed_at`,
    sql`UPDATE import_log SET details = jsonb_set(details, ${path}, ${nextProgress}, true)
      WHERE id = ${input.importId} AND status = 'in_progress'`,
  ];
}

export async function importSetsPage(input: {
  readonly importId: string;
  readonly eventId: string;
  readonly page: number;
  readonly access: ImportAccess;
}): Promise<ImportPageResult> {
  const database = await createTournamentDatabase();
  const { details } = await getImportContext(database, input.importId, input.access);
  const event = await getLocalEvent(database, input.importId, input.eventId);
  const requestToken = await reservePageRequest({
    database,
    importId: input.importId,
    tournamentId: details.tournamentId,
    step: "sets",
    eventId: event.startggId,
  });
  const response = await fetchSetsPage(createClient(), input.eventId, input.page);
  const connection = response.event?.sets;
  if (!connection) throw new Error("No se encontró el evento en start.gg.");
  const totalPages = resolveTotalPages(connection.pageInfo);
  if ((totalPages === 0 && input.page !== 1) || (totalPages > 0 && input.page > totalPages)) {
    await executePageStatements(
      database,
      buildSetsPageStatements({
        importId: input.importId,
        tournamentId: details.tournamentId,
        eventId: event.startggId,
        requestToken,
        page: input.page,
        completedPage: null,
        totalPages,
        sets: [],
      }),
    );
    throw new Error("El número de página excede las páginas disponibles.");
  }

  const candidates = candidatesFromSets(response);
  await assertCurrentImport(database, input.importId, details.tournamentId);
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
      importId: input.importId,
      startggId: set.id,
      eventStartggId: event.startggId,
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
  await executePageStatements(
    database,
    buildSetsPageStatements({
      importId: input.importId,
      tournamentId: details.tournamentId,
      eventId: event.startggId,
      requestToken,
      page: input.page,
      completedPage: input.page,
      totalPages,
      sets: setRows,
    }),
  );
  const importCompleted = await completeTournamentImport(input.importId, input.access);
  return {
    importId: input.importId,
    step: "sets",
    eventId: input.eventId,
    page: input.page,
    rowsImported: setRows.length,
    totalPages,
    hasMore: input.page < totalPages,
    importCompleted,
    warnings: [],
  };
}
