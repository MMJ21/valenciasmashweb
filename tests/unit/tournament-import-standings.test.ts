import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import * as playerSchema from "@/modules/players/infra/schema";
import { buildStandingsPageStatements } from "@/modules/tournaments/application/import-tournament";
import * as tournamentSchema from "@/modules/tournaments/infra/schema";

const schema = { ...authSchema, ...playerSchema, ...tournamentSchema };

async function executeStatements(
  database: ReturnType<typeof drizzle<typeof schema>>,
  statements: ReturnType<typeof buildStandingsPageStatements>,
): Promise<void> {
  await database.transaction(async (transaction) => {
    for (const statement of statements) await transaction.execute(statement);
  });
}

describe("buildStandingsPageStatements", () => {
  it("atomically resets changed totals and replaces a retried page, including empty pages", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [owner] = await database
        .insert(authSchema.user)
        .values({ name: "Importer", email: "standings@example.test", username: "standings" })
        .returning();
      const [tournament] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "standings-tournament",
          name: "Tournament",
          slug: "tournament/standings",
          isOnline: false,
          state: "importing",
          url: "https://www.start.gg/tournament/standings",
        })
        .returning();
      const [player] = await database
        .insert(playerSchema.players)
        .values({ startggPlayerId: "standings-player", gamertag: "Player" })
        .returning();
      const [previousPagePlayer] = await database
        .insert(playerSchema.players)
        .values({ startggPlayerId: "previous-page-player", gamertag: "Previous page player" })
        .returning();
      if (!owner || !tournament || !player || !previousPagePlayer) {
        throw new Error("No se pudieron crear las filas base.");
      }
      const [log] = await database
        .insert(tournamentSchema.startggImportLog)
        .values({
          userId: owner.id,
          tournamentId: tournament.id,
          action: "import",
          status: "in_progress",
          details: {
            pages: {
              standings: { "standings-event": { totalPages: 2, completedPages: [1, 2] } },
            },
            pageRequestTokens: { '["standings","standings-event"]': "request-1" },
          },
        })
        .returning();
      if (!log) throw new Error("No se creó el registro de importación.");
      await database
        .update(tournamentSchema.startggTournaments)
        .set({ activeImportId: log.id })
        .where(eq(tournamentSchema.startggTournaments.id, tournament.id));
      await database.insert(tournamentSchema.tournamentImportStandings).values({
        importId: log.id,
        eventStartggId: "standings-event",
        playerId: previousPagePlayer.id,
        placement: 1,
        pageNumber: 2,
      });

      await executeStatements(
        database,
        buildStandingsPageStatements({
          importId: log.id,
          tournamentId: tournament.id,
          eventId: "standings-event",
          requestToken: "request-1",
          page: 1,
          completedPage: 1,
          totalPages: 3,
          placements: [{ playerId: player.id, placement: 2 }],
        }),
      );

      let stagedRows = await database
        .select()
        .from(tournamentSchema.tournamentImportStandings)
        .where(eq(tournamentSchema.tournamentImportStandings.importId, log.id));
      let [storedLog] = await database
        .select({ details: tournamentSchema.startggImportLog.details })
        .from(tournamentSchema.startggImportLog)
        .where(eq(tournamentSchema.startggImportLog.id, log.id));
      expect(stagedRows.map(({ placement, pageNumber }) => ({ placement, pageNumber }))).toEqual([
        { placement: 2, pageNumber: 1 },
      ]);
      expect(stagedRows.map(({ playerId }) => playerId)).not.toContain(previousPagePlayer.id);
      expect(storedLog?.details).toMatchObject({
        pages: { standings: { "standings-event": { totalPages: 3, completedPages: [1] } } },
      });

      await database
        .update(tournamentSchema.startggImportLog)
        .set({
          details: {
            pages: { standings: { "standings-event": { totalPages: 3, completedPages: [1] } } },
            pageRequestTokens: { '["standings","standings-event"]': "request-2" },
          },
        })
        .where(eq(tournamentSchema.startggImportLog.id, log.id));
      await executeStatements(
        database,
        buildStandingsPageStatements({
          importId: log.id,
          tournamentId: tournament.id,
          eventId: "standings-event",
          requestToken: "request-2",
          page: 1,
          completedPage: 1,
          totalPages: 3,
          placements: [],
        }),
      );

      stagedRows = await database
        .select()
        .from(tournamentSchema.tournamentImportStandings)
        .where(eq(tournamentSchema.tournamentImportStandings.importId, log.id));
      [storedLog] = await database
        .select({ details: tournamentSchema.startggImportLog.details })
        .from(tournamentSchema.startggImportLog)
        .where(eq(tournamentSchema.startggImportLog.id, log.id));
      expect(stagedRows).toHaveLength(0);
      expect(storedLog?.details).toMatchObject({
        pages: { standings: { "standings-event": { totalPages: 3, completedPages: [1] } } },
      });
    } finally {
      await client.close();
    }
  });
});
