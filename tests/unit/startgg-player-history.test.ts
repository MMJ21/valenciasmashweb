import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import { resolveStartggPlayers } from "@/modules/players/application/startgg-players";
import * as playerSchema from "@/modules/players/infra/schema";
import * as tournamentSchema from "@/modules/tournaments/infra/schema";

const schema = { ...authSchema, ...playerSchema, ...tournamentSchema };

describe("resolveStartggPlayers", () => {
  it("keeps a persisted player association after the linked account is deleted", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [previousOwner] = await database
        .insert(authSchema.user)
        .values({ name: "Previous", email: "previous@example.test", username: "previous" })
        .returning();
      const [currentOwner] = await database
        .insert(authSchema.user)
        .values({ name: "Current", email: "current@example.test", username: "current" })
        .returning();
      if (!previousOwner || !currentOwner) throw new Error("No se crearon las cuentas de prueba.");

      const [previousPlayer] = await database
        .insert(playerSchema.players)
        .values({ userId: previousOwner.id, gamertag: "Previous player" })
        .returning();
      const [currentPlayer] = await database
        .insert(playerSchema.players)
        .values({
          userId: currentOwner.id,
          startggPlayerId: "relinked-player-id",
          gamertag: "Current player",
        })
        .returning();
      if (!previousPlayer || !currentPlayer)
        throw new Error("No se crearon los jugadores de prueba.");

      await database.insert(playerSchema.startggLinks).values([
        {
          userId: previousOwner.id,
          startggUserId: previousOwner.id,
          startggSlug: "user/previous",
          status: "unlinked",
        },
        {
          userId: currentOwner.id,
          startggUserId: currentOwner.id,
          startggSlug: "user/current",
          status: "verified",
        },
      ]);
      await database.insert(playerSchema.startggPlayerHistory).values({
        startggPlayerId: "relinked-player-id",
        playerId: previousPlayer.id,
      });
      await database.delete(authSchema.user).where(eq(authSchema.user.id, previousOwner.id));

      const resolved = await resolveStartggPlayers(database, [
        { startggId: "relinked-player-id", gamertag: "External player" },
      ]);
      const previousHistoryPlayer = await database
        .select({ id: playerSchema.players.id, userId: playerSchema.players.userId })
        .from(playerSchema.players)
        .where(eq(playerSchema.players.id, previousPlayer.id));

      expect(resolved.get("relinked-player-id")).toBe(previousPlayer.id);
      expect(resolved.get("relinked-player-id")).not.toBe(currentPlayer.id);
      expect(previousHistoryPlayer).toEqual([{ id: previousPlayer.id, userId: null }]);
    } finally {
      await client.close();
    }
  });
});
