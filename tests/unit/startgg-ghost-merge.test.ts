import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import * as playerSchema from "@/modules/players/infra/schema";
import { buildGhostPlayerMergeStatements } from "@/modules/players/application/startgg-link";
import * as tournamentSchema from "@/modules/tournaments/infra/schema";

const schema = { ...authSchema, ...playerSchema, ...tournamentSchema };

describe("buildGhostPlayerMergeStatements", () => {
  it("moves published and staged results without dropping non-conflicting staged rows", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [owner] = await database
        .insert(authSchema.user)
        .values({ name: "Player", email: "merge@example.test", username: "merge" })
        .returning();
      const [tournament] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "merge-tournament",
          name: "Tournament",
          slug: "tournament/merge",
          isOnline: false,
          state: "completed",
          url: "https://www.start.gg/tournament/merge",
        })
        .returning();
      if (!owner || !tournament) throw new Error("No se pudieron crear las filas base.");
      const [log] = await database
        .insert(tournamentSchema.startggImportLog)
        .values({ userId: owner.id, action: "import", status: "in_progress", details: {} })
        .returning();
      if (!log) throw new Error("No se creó el registro de importación.");

      const [accountPlayer] = await database
        .insert(playerSchema.players)
        .values({ userId: owner.id, gamertag: "Account" })
        .returning();
      const [ghostPlayer] = await database
        .insert(playerSchema.players)
        .values({ startggPlayerId: "startgg-ghost", gamertag: "Ghost" })
        .returning();
      const [event] = await database
        .insert(tournamentSchema.startggEvents)
        .values({
          startggId: "merge-event",
          tournamentId: tournament.id,
          name: "Singles",
          videogameId: "1386",
          numEntrants: 2,
        })
        .returning();
      if (!accountPlayer || !ghostPlayer || !event) {
        throw new Error("No se pudieron crear las filas de jugadores y evento.");
      }

      await database.insert(tournamentSchema.startggStandings).values([
        { eventId: event.id, playerId: accountPlayer.id, placement: 4 },
        { eventId: event.id, playerId: ghostPlayer.id, placement: 2 },
      ]);
      await database.insert(tournamentSchema.startggSets).values({
        startggId: "merge-set",
        eventId: event.id,
        player1Id: ghostPlayer.id,
        winnerId: ghostPlayer.id,
      });
      await database.insert(tournamentSchema.tournamentImportStandings).values([
        {
          importId: log.id,
          eventStartggId: event.startggId,
          playerId: accountPlayer.id,
          placement: 4,
          pageNumber: 1,
        },
        {
          importId: log.id,
          eventStartggId: event.startggId,
          playerId: ghostPlayer.id,
          placement: 2,
          pageNumber: 1,
        },
        {
          importId: log.id,
          eventStartggId: "another-event",
          playerId: ghostPlayer.id,
          placement: 1,
          pageNumber: 1,
        },
      ]);
      await database.insert(tournamentSchema.tournamentImportSets).values({
        importId: log.id,
        startggId: "staged-merge-set",
        eventStartggId: event.startggId,
        pageNumber: 1,
        player1Id: ghostPlayer.id,
        winnerId: ghostPlayer.id,
      });

      const statements = buildGhostPlayerMergeStatements({
        ghostPlayerId: ghostPlayer.id,
        accountPlayerId: accountPlayer.id,
      });
      await database.transaction(async (transaction) => {
        for (const statement of statements) await transaction.execute(statement);
      });

      const remainingGhost = await database
        .select()
        .from(playerSchema.players)
        .where(eq(playerSchema.players.startggPlayerId, "startgg-ghost"));
      const publishedStandings = await database.select().from(tournamentSchema.startggStandings);
      const publishedSets = await database.select().from(tournamentSchema.startggSets);
      const stagedStandings = await database
        .select()
        .from(tournamentSchema.tournamentImportStandings);
      const stagedSets = await database.select().from(tournamentSchema.tournamentImportSets);

      expect(remainingGhost).toHaveLength(0);
      expect(publishedStandings).toEqual([
        { eventId: event.id, playerId: accountPlayer.id, placement: 2 },
      ]);
      expect(publishedSets[0]?.player1Id).toBe(accountPlayer.id);
      expect(publishedSets[0]?.winnerId).toBe(accountPlayer.id);
      expect(stagedStandings).toHaveLength(2);
      expect(
        stagedStandings
          .map(({ playerId, placement }) => ({ playerId, placement }))
          .sort((left, right) => left.placement - right.placement),
      ).toEqual([
        { playerId: accountPlayer.id, placement: 1 },
        { playerId: accountPlayer.id, placement: 2 },
      ]);
      expect(stagedSets[0]?.player1Id).toBe(accountPlayer.id);
      expect(stagedSets[0]?.winnerId).toBe(accountPlayer.id);
    } finally {
      await client.close();
    }
  });
});
