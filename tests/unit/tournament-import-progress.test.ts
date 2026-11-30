import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import * as playerSchema from "@/modules/players/infra/schema";
import * as tournamentSchema from "@/modules/tournaments/infra/schema";
import { recordTournamentImportPageProgress } from "@/modules/tournaments/application/import-tournament";

const schema = { ...authSchema, ...playerSchema, ...tournamentSchema };

describe("recordTournamentImportPageProgress", () => {
  it("atomically merges pages recorded by separate batches", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [owner] = await database
        .insert(authSchema.user)
        .values({ name: "Importer", email: "progress@example.test", username: "progress" })
        .returning();
      const [tournament] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "progress-tournament",
          name: "Tournament",
          slug: "tournament/progress",
          startAt: new Date("2026-01-01T10:00:00Z"),
          isOnline: false,
          state: "importing",
          url: "https://www.start.gg/tournament/progress",
        })
        .returning();
      if (!owner || !tournament) throw new Error("No se pudieron crear las filas de prueba.");

      const [log] = await database
        .insert(tournamentSchema.startggImportLog)
        .values({
          userId: owner.id,
          tournamentId: tournament.id,
          action: "import",
          status: "in_progress",
          details: {
            slug: "tournament/progress",
            tournamentId: tournament.id,
            startggTournamentId: "progress-tournament",
            eventIds: ["progress-event"],
            eventsImported: 1,
            pendingTournament: {
              startggId: "progress-tournament",
              name: "Tournament",
              slug: "tournament/progress",
              startAt: 1_767_254_400,
              city: null,
              isOnline: false,
              state: 3,
              numAttendees: 2,
              url: "https://www.start.gg/tournament/progress",
            },
            pages: { standings: {}, sets: {} },
          },
        })
        .returning();
      if (!log) throw new Error("No se creó el registro de importación.");
      await database
        .update(tournamentSchema.startggTournaments)
        .set({ activeImportId: log.id })
        .where(eq(tournamentSchema.startggTournaments.id, tournament.id));
      await database.insert(tournamentSchema.tournamentImportEvents).values({
        importId: log.id,
        startggId: "progress-event",
        name: "Singles",
        videogameId: "1386",
        numEntrants: 2,
      });

      await recordTournamentImportPageProgress({
        database,
        importId: log.id,
        tournamentId: tournament.id,
        step: "standings",
        eventId: "progress-event",
        page: 1,
        totalPages: 2,
      });
      await recordTournamentImportPageProgress({
        database,
        importId: log.id,
        tournamentId: tournament.id,
        step: "standings",
        eventId: "progress-event",
        page: 2,
        totalPages: 2,
      });

      const [updatedLog] = await database
        .select({ details: tournamentSchema.startggImportLog.details })
        .from(tournamentSchema.startggImportLog)
        .where(eq(tournamentSchema.startggImportLog.id, log.id));
      expect(updatedLog?.details).toMatchObject({
        pages: {
          standings: {
            "progress-event": {
              totalPages: 2,
              completedPages: [1, 2],
            },
          },
        },
      });
    } finally {
      await client.close();
    }
  });
});
