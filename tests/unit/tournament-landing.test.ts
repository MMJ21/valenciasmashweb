import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import * as playerSchema from "@/modules/players/infra/schema";
import { loadLandingTournamentData } from "@/modules/tournaments";
import * as tournamentSchema from "@/modules/tournaments/infra/schema";

const schema = { ...authSchema, ...playerSchema, ...tournamentSchema };

describe("landing tournament data", () => {
  it("filters Valencia-area/online upcoming tournaments and returns top 8 from the latest completed one", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const now = new Date("2026-01-10T12:00:00Z");

      const [localUpcoming] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "upcoming-local",
          name: "Torneo local",
          slug: "tournament/local",
          startAt: new Date("2026-01-12T10:00:00Z"),
          city: "Xirivella",
          isOnline: false,
          state: "upcoming",
          url: "https://www.start.gg/tournament/local",
        })
        .returning();
      const [onlineUpcoming] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "upcoming-online",
          name: "Torneo online",
          slug: "tournament/online",
          startAt: new Date("2026-01-13T10:00:00Z"),
          city: null,
          isOnline: true,
          state: "upcoming",
          url: "https://www.start.gg/tournament/online",
        })
        .returning();
      await database.insert(tournamentSchema.startggTournaments).values({
        startggId: "upcoming-outside",
        name: "Torneo fuera del área",
        slug: "tournament/outside",
        startAt: new Date("2026-01-11T10:00:00Z"),
        city: "Madrid",
        isOnline: false,
        state: "upcoming",
        url: "https://www.start.gg/tournament/outside",
      });
      const [completed] = await database
        .insert(tournamentSchema.startggTournaments)
        .values({
          startggId: "completed-latest",
          name: "Último torneo",
          slug: "tournament/completed",
          startAt: new Date("2026-01-08T10:00:00Z"),
          city: "Valencia",
          isOnline: false,
          state: "completed",
          url: "https://www.start.gg/tournament/completed",
        })
        .returning();
      if (!localUpcoming || !onlineUpcoming || !completed)
        throw new Error("No se guardaron fixtures.");

      const [event] = await database
        .insert(tournamentSchema.startggEvents)
        .values({
          startggId: "completed-event",
          tournamentId: completed.id,
          name: "Singles",
          videogameId: "1386",
          numEntrants: 2,
        })
        .returning();
      const players = await database
        .insert(playerSchema.players)
        .values([
          { startggPlayerId: "player-first", gamertag: "Finalista" },
          { startggPlayerId: "player-ninth", gamertag: "Noveno" },
        ])
        .returning();
      const firstPlayer = players[0];
      const secondPlayer = players[1];
      if (!event || !firstPlayer || !secondPlayer) {
        throw new Error("No se guardaron fixtures de evento.");
      }
      await database.insert(tournamentSchema.startggStandings).values([
        { eventId: event.id, playerId: firstPlayer.id, placement: 1 },
        { eventId: event.id, playerId: secondPlayer.id, placement: 9 },
      ]);

      const result = await loadLandingTournamentData(database, now);

      expect(result.upcomingTournaments.map(({ id }) => id)).toEqual([
        localUpcoming.id,
        onlineUpcoming.id,
      ]);
      expect(result.latestTournament?.name).toBe("Último torneo");
      expect(result.latestTournament?.events[0]?.topEight).toEqual([
        { placement: 1, playerName: "Finalista", username: null },
      ]);
    } finally {
      await client.close();
    }
  });
});
