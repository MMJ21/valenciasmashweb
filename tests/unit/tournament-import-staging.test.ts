import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import * as playerSchema from "@/modules/players/infra/schema";
import { commitStagedTournamentData } from "@/modules/tournaments/application/import-tournament";
import * as tournamentSchema from "@/modules/tournaments/infra/schema";

const schema = { ...authSchema, ...playerSchema, ...tournamentSchema };

describe("commitStagedTournamentData", () => {
  it("publishes a complete snapshot and removes stale event results atomically", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [owner] = await database
        .insert(authSchema.user)
        .values({ name: "Importer", email: "importer@example.test", username: "importer" })
        .returning();
      if (!owner) throw new Error("No se creó el usuario de prueba.");

      const [tournament] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "old-tournament-id",
          name: "Nombre anterior",
          slug: "tournament/old",
          startAt: new Date("2026-01-01T10:00:00Z"),
          isOnline: false,
          state: "completed",
          url: "https://www.start.gg/tournament/old",
          activeImportId: null,
        })
        .returning();
      if (!tournament) throw new Error("No se creó el torneo de prueba.");

      const [importLog] = await database
        .insert(tournamentSchema.startggImportLog)
        .values({
          userId: owner.id,
          tournamentId: tournament.id,
          action: "reimport",
          status: "in_progress",
          details: {
            eventIds: ["new-event-id"],
            pages: {
              standings: { "new-event-id": { totalPages: 1, completedPages: [] } },
              sets: { "new-event-id": { totalPages: 2, completedPages: [1, 2] } },
            },
          },
        })
        .returning();
      if (!importLog) throw new Error("No se creó el registro de importación.");
      await database
        .update(tournamentSchema.startggTournaments)
        .set({ activeImportId: importLog.id })
        .where(eq(tournamentSchema.startggTournaments.id, tournament.id));

      const [oldEvent] = await database
        .insert(tournamentSchema.startggEvents)
        .values({
          startggId: "old-event-id",
          tournamentId: tournament.id,
          name: "Evento antiguo",
          videogameId: "1386",
          numEntrants: 1,
        })
        .returning();
      const [player] = await database
        .insert(playerSchema.players)
        .values({ startggPlayerId: "startgg-player-1", gamertag: "Jugador" })
        .returning();
      if (!oldEvent || !player) throw new Error("No se crearon los datos anteriores.");
      await database.insert(tournamentSchema.startggStandings).values({
        eventId: oldEvent.id,
        playerId: player.id,
        placement: 1,
      });
      await database.insert(tournamentSchema.startggSets).values({
        startggId: "old-set-id",
        eventId: oldEvent.id,
        player1Id: player.id,
        winnerId: player.id,
      });

      await database.insert(tournamentSchema.tournamentImportEvents).values({
        importId: importLog.id,
        startggId: "new-event-id",
        name: "Singles",
        videogameId: "1386",
        numEntrants: 1,
      });
      await database.insert(tournamentSchema.tournamentImportStandings).values({
        importId: importLog.id,
        eventStartggId: "new-event-id",
        playerId: player.id,
        placement: 2,
        pageNumber: 1,
      });
      await database.insert(tournamentSchema.tournamentImportSets).values([
        {
          importId: importLog.id,
          startggId: "new-set-id",
          eventStartggId: "new-event-id",
          pageNumber: 1,
          player1Id: player.id,
          winnerId: player.id,
          score1: 2,
          score2: 1,
          isDq: false,
          completedAt: new Date("2026-01-03T10:00:00Z"),
        },
        {
          importId: importLog.id,
          startggId: "new-set-id",
          eventStartggId: "new-event-id",
          pageNumber: 2,
          player1Id: player.id,
          winnerId: player.id,
          score1: 3,
          score2: 0,
          isDq: false,
          completedAt: new Date("2026-01-03T10:00:00Z"),
        },
      ]);

      const commitInput = {
        importId: importLog.id,
        tournamentId: tournament.id,
        pendingTournament: {
          startggId: "new-tournament-id",
          name: "Torneo actualizado",
          slug: "tournament/updated",
          startAt: 1_767_446_400,
          city: "Valencia",
          isOnline: false,
          state: 3,
          numAttendees: 1,
          url: "https://www.start.gg/tournament/updated",
        },
      } as const;

      await expect(commitStagedTournamentData(database, commitInput)).rejects.toThrow(
        "Aún quedan páginas sin importar.",
      );
      const unpublishedEvents = await database
        .select()
        .from(tournamentSchema.startggEvents)
        .where(eq(tournamentSchema.startggEvents.tournamentId, tournament.id));
      expect(unpublishedEvents.map(({ startggId }) => startggId)).toEqual(["old-event-id"]);

      await database
        .update(tournamentSchema.startggImportLog)
        .set({
          details: {
            eventIds: ["new-event-id"],
            pages: {
              standings: { "new-event-id": { totalPages: 1, completedPages: [1] } },
              sets: { "new-event-id": { totalPages: 2, completedPages: [1, 2] } },
            },
          },
        })
        .where(eq(tournamentSchema.startggImportLog.id, importLog.id));
      await commitStagedTournamentData(database, commitInput);

      const [publishedTournament] = await database
        .select()
        .from(tournamentSchema.startggTournaments)
        .where(eq(tournamentSchema.startggTournaments.id, tournament.id));
      const publishedEvents = await database
        .select()
        .from(tournamentSchema.startggEvents)
        .where(eq(tournamentSchema.startggEvents.tournamentId, tournament.id));
      const publishedStandings = await database.select().from(tournamentSchema.startggStandings);
      const publishedSets = await database.select().from(tournamentSchema.startggSets);
      const [publishedLog] = await database
        .select({ status: tournamentSchema.startggImportLog.status })
        .from(tournamentSchema.startggImportLog)
        .where(eq(tournamentSchema.startggImportLog.id, importLog.id));
      const stagedSets = await database.select().from(tournamentSchema.tournamentImportSets);

      expect(publishedTournament).toMatchObject({
        startggId: "new-tournament-id",
        name: "Torneo actualizado",
        state: "completed",
        activeImportId: null,
      });
      expect(publishedEvents.map(({ startggId }) => startggId)).toEqual(["new-event-id"]);
      expect(publishedStandings.map(({ placement }) => placement)).toEqual([2]);
      expect(publishedSets.map(({ startggId }) => startggId)).toEqual(["new-set-id"]);
      expect(publishedSets[0]?.score1).toBe(2);
      expect(publishedLog?.status).toBe("completed");
      expect(stagedSets).toHaveLength(0);
    } finally {
      await client.close();
    }
  });
});
