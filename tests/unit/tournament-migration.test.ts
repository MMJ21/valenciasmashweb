import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";

describe("tournament migration", () => {
  it("applies the migration chain and creates the start.gg import tables", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const result = await client.query<{ readonly table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name IN
         ('tournaments', 'events', 'standings', 'sets', 'import_log',
          'tournament_import_events', 'tournament_import_standings', 'tournament_import_sets')
         ORDER BY table_name`,
      );

      expect(result.rows.map(({ table_name }) => table_name)).toEqual([
        "events",
        "import_log",
        "sets",
        "standings",
        "tournament_import_events",
        "tournament_import_sets",
        "tournament_import_standings",
        "tournaments",
      ]);

      const linkColumns = await client.query<{
        readonly column_name: string;
        readonly is_nullable: string;
      }>(
        `SELECT column_name, is_nullable FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'startgg_links'
           AND column_name IN ('startgg_user_id', 'startgg_slug', 'startgg_gamertag', 'reviewed_by', 'reviewed_at')
         ORDER BY column_name`,
      );
      expect(linkColumns.rows).toEqual([
        { column_name: "reviewed_at", is_nullable: "YES" },
        { column_name: "reviewed_by", is_nullable: "YES" },
        { column_name: "startgg_gamertag", is_nullable: "YES" },
        { column_name: "startgg_slug", is_nullable: "YES" },
        { column_name: "startgg_user_id", is_nullable: "YES" },
      ]);

      const linkIndexes = await client.query<{ readonly indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
         AND indexname = 'startgg_links_owner_external_unique'`,
      );
      expect(linkIndexes.rows).toHaveLength(1);

      const tournamentColumns = await client.query<{
        readonly column_name: string;
        readonly is_nullable: string;
      }>(
        `SELECT column_name, is_nullable FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'tournaments'
           AND column_name = 'active_import_id'`,
      );
      expect(tournamentColumns.rows).toEqual([
        { column_name: "active_import_id", is_nullable: "YES" },
      ]);
    } finally {
      await client.close();
    }
  });
});
