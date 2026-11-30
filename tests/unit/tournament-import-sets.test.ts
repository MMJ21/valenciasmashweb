import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import * as playerSchema from "@/modules/players/infra/schema";
import { buildSetsPageStatements } from "@/modules/tournaments/application/import-tournament";
import * as tournamentSchema from "@/modules/tournaments/infra/schema";

const schema = { ...authSchema, ...playerSchema, ...tournamentSchema };

async function executeStatements(
  database: ReturnType<typeof drizzle<typeof schema>>,
  statements: ReturnType<typeof buildSetsPageStatements>,
): Promise<void> {
  await database.transaction(async (transaction) => {
    for (const statement of statements) await transaction.execute(statement);
  });
}

describe("buildSetsPageStatements", () => {
  it("invalidates an event snapshot when total pages changes and preserves progress otherwise", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [owner] = await database
        .insert(authSchema.user)
        .values({ name: "Importer", email: "sets@example.test", username: "sets" })
        .returning();
      const [tournament] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "sets-tournament",
          name: "Tournament",
          slug: "tournament/sets",
          isOnline: false,
          state: "importing",
          url: "https://www.start.gg/tournament/sets",
        })
        .returning();
      if (!owner || !tournament) throw new Error("No se pudieron crear las filas base.");
      const [log] = await database
        .insert(tournamentSchema.startggImportLog)
        .values({
          userId: owner.id,
          tournamentId: tournament.id,
          action: "import",
          status: "in_progress",
          details: {
            pages: {
              sets: { "sets-event": { totalPages: 2, completedPages: [1, 2] } },
            },
            pageRequestTokens: { '["sets","sets-event"]': "request-1" },
          },
        })
        .returning();
      if (!log) throw new Error("No se creó el registro de importación.");
      await database
        .update(tournamentSchema.startggTournaments)
        .set({ activeImportId: log.id })
        .where(eq(tournamentSchema.startggTournaments.id, tournament.id));
      await database.insert(tournamentSchema.tournamentImportSets).values([
        {
          importId: log.id,
          startggId: "old-set-1",
          eventStartggId: "sets-event",
          pageNumber: 1,
        },
        {
          importId: log.id,
          startggId: "old-set-2",
          eventStartggId: "sets-event",
          pageNumber: 2,
        },
      ]);

      await executeStatements(
        database,
        buildSetsPageStatements({
          importId: log.id,
          tournamentId: tournament.id,
          eventId: "sets-event",
          requestToken: "request-1",
          page: 1,
          completedPage: 1,
          totalPages: 3,
          sets: [
            {
              startggId: "new-set-1",
              eventStartggId: "sets-event",
              roundText: "Round 1",
              player1Id: null,
              player2Id: null,
              winnerId: null,
              score1: null,
              score2: null,
              isDq: false,
              completedAt: null,
            },
          ],
        }),
      );

      const afterReset = await database
        .select({ startggId: tournamentSchema.tournamentImportSets.startggId })
        .from(tournamentSchema.tournamentImportSets)
        .where(eq(tournamentSchema.tournamentImportSets.importId, log.id));
      const [progressAfterReset] = await database
        .select({ details: tournamentSchema.startggImportLog.details })
        .from(tournamentSchema.startggImportLog)
        .where(eq(tournamentSchema.startggImportLog.id, log.id));
      expect(afterReset.map(({ startggId }) => startggId)).toEqual(["new-set-1"]);
      expect(progressAfterReset?.details).toMatchObject({
        pages: { sets: { "sets-event": { totalPages: 3, completedPages: [1] } } },
      });

      await database
        .update(tournamentSchema.startggImportLog)
        .set({
          details: {
            pages: {
              sets: { "sets-event": { totalPages: 3, completedPages: [1] } },
            },
            pageRequestTokens: { '["sets","sets-event"]': "request-2" },
          },
        })
        .where(eq(tournamentSchema.startggImportLog.id, log.id));
      await executeStatements(
        database,
        buildSetsPageStatements({
          importId: log.id,
          tournamentId: tournament.id,
          eventId: "sets-event",
          requestToken: "request-2",
          page: 2,
          completedPage: 2,
          totalPages: 3,
          sets: [
            {
              startggId: "new-set-1",
              eventStartggId: "sets-event",
              roundText: "Round 1 duplicate",
              player1Id: null,
              player2Id: null,
              winnerId: null,
              score1: null,
              score2: null,
              isDq: false,
              completedAt: null,
            },
            {
              startggId: "new-set-2",
              eventStartggId: "sets-event",
              roundText: "Round 2",
              player1Id: null,
              player2Id: null,
              winnerId: null,
              score1: null,
              score2: null,
              isDq: false,
              completedAt: null,
            },
          ],
        }),
      );

      const duplicatedPageRows = await database
        .select({
          startggId: tournamentSchema.tournamentImportSets.startggId,
          pageNumber: tournamentSchema.tournamentImportSets.pageNumber,
        })
        .from(tournamentSchema.tournamentImportSets)
        .where(eq(tournamentSchema.tournamentImportSets.importId, log.id));
      expect(
        duplicatedPageRows
          .filter(({ startggId }) => startggId === "new-set-1")
          .map(({ pageNumber }) => pageNumber)
          .sort(),
      ).toEqual([1, 2]);

      await database
        .update(tournamentSchema.startggImportLog)
        .set({
          details: {
            pages: {
              sets: { "sets-event": { totalPages: 3, completedPages: [1, 2] } },
            },
            pageRequestTokens: { '["sets","sets-event"]': "request-3" },
          },
        })
        .where(eq(tournamentSchema.startggImportLog.id, log.id));
      await executeStatements(
        database,
        buildSetsPageStatements({
          importId: log.id,
          tournamentId: tournament.id,
          eventId: "sets-event",
          requestToken: "request-3",
          page: 2,
          completedPage: 2,
          totalPages: 3,
          sets: [
            {
              startggId: "new-set-2-retried",
              eventStartggId: "sets-event",
              roundText: "Round 2 updated",
              player1Id: null,
              player2Id: null,
              winnerId: null,
              score1: null,
              score2: null,
              isDq: false,
              completedAt: null,
            },
          ],
        }),
      );

      const afterUnchangedTotal = await database
        .select({ startggId: tournamentSchema.tournamentImportSets.startggId })
        .from(tournamentSchema.tournamentImportSets)
        .where(eq(tournamentSchema.tournamentImportSets.importId, log.id));
      const [progressAfterUnchangedTotal] = await database
        .select({ details: tournamentSchema.startggImportLog.details })
        .from(tournamentSchema.startggImportLog)
        .where(eq(tournamentSchema.startggImportLog.id, log.id));
      expect(afterUnchangedTotal.map(({ startggId }) => startggId).sort()).toEqual([
        "new-set-1",
        "new-set-2-retried",
      ]);
      expect(progressAfterUnchangedTotal?.details).toMatchObject({
        pages: { sets: { "sets-event": { totalPages: 3, completedPages: [1, 2] } } },
      });

      await expect(
        executeStatements(
          database,
          buildSetsPageStatements({
            importId: log.id,
            tournamentId: tournament.id,
            eventId: "sets-event",
            requestToken: "request-2",
            page: 2,
            completedPage: 2,
            totalPages: 3,
            sets: [],
          }),
        ),
      ).rejects.toMatchObject({ cause: { code: "22P02" } });
    } finally {
      await client.close();
    }
  });
});
