import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import * as playerSchema from "@/modules/players/infra/schema";
import { buildTournamentEventStagingStatements } from "@/modules/tournaments/application/import-tournament";
import * as tournamentSchema from "@/modules/tournaments/infra/schema";

const schema = { ...authSchema, ...playerSchema, ...tournamentSchema };

async function executeStatements(
  database: ReturnType<typeof drizzle<typeof schema>>,
  statements: ReturnType<typeof buildTournamentEventStagingStatements>,
): Promise<void> {
  await database.transaction(async (transaction) => {
    for (const statement of statements) await transaction.execute(statement);
  });
}

describe("buildTournamentEventStagingStatements", () => {
  it("keeps the first result and its staging rows when a later request has no events", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [owner] = await database
        .insert(authSchema.user)
        .values({ name: "Importer", email: "events@example.test", username: "events" })
        .returning();
      const [tournament] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "events-tournament",
          name: "Tournament",
          slug: "tournament/events",
          isOnline: false,
          state: "importing",
          url: "https://www.start.gg/tournament/events",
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
          details: {},
        })
        .returning();
      if (!log) throw new Error("No se creó el registro de importación.");
      await database
        .update(tournamentSchema.startggTournaments)
        .set({ activeImportId: log.id })
        .where(eq(tournamentSchema.startggTournaments.id, tournament.id));

      await executeStatements(
        database,
        buildTournamentEventStagingStatements({
          importId: log.id,
          tournamentId: tournament.id,
          events: [{ id: "first-event", name: "Singles", numEntrants: 8 }],
        }),
      );
      await executeStatements(
        database,
        buildTournamentEventStagingStatements({
          importId: log.id,
          tournamentId: tournament.id,
          events: [],
        }),
      );

      const stagedEvents = await database
        .select({ startggId: tournamentSchema.tournamentImportEvents.startggId })
        .from(tournamentSchema.tournamentImportEvents)
        .where(eq(tournamentSchema.tournamentImportEvents.importId, log.id));
      const [storedLog] = await database
        .select({ details: tournamentSchema.startggImportLog.details })
        .from(tournamentSchema.startggImportLog)
        .where(eq(tournamentSchema.startggImportLog.id, log.id));

      expect(stagedEvents.map(({ startggId }) => startggId)).toEqual(["first-event"]);
      expect(storedLog?.details).toMatchObject({
        eventsImported: 1,
        eventIds: ["first-event"],
      });
    } finally {
      await client.close();
    }
  });
});
