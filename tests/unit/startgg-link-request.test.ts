import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/lib/db/auth-schema";
import { buildStartggLinkRequestStatements } from "@/modules/players/application/startgg-link";
import * as playerSchema from "@/modules/players/infra/schema";
import { startggUserSlugSchema } from "@/modules/players/domain/startgg-link";

const schema = { ...authSchema, ...playerSchema };

async function executeStatements(
  database: ReturnType<typeof drizzle<typeof schema>>,
  statements: readonly import("drizzle-orm").SQL[],
): Promise<void> {
  await database.transaction(async (transaction) => {
    for (const statement of statements) await transaction.execute(statement);
  });
}

describe("buildStartggLinkRequestStatements", () => {
  it("serializes a pending slug update under the user lock", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [account] = await database
        .insert(authSchema.user)
        .values({ name: "Player", email: "pending@example.test", username: "pending" })
        .returning();
      if (!account) throw new Error("No se creó la cuenta de prueba.");

      const firstSlug = startggUserSlugSchema.parse("user/first");
      const nextSlug = startggUserSlugSchema.parse("user/second");
      await executeStatements(database, buildStartggLinkRequestStatements(account.id, firstSlug));
      await executeStatements(database, buildStartggLinkRequestStatements(account.id, nextSlug));

      const requests = await database
        .select({
          slug: playerSchema.startggLinks.startggSlug,
          status: playerSchema.startggLinks.status,
        })
        .from(playerSchema.startggLinks)
        .where(eq(playerSchema.startggLinks.userId, account.id));
      expect(requests).toEqual([{ slug: nextSlug, status: "pending" }]);
    } finally {
      await client.close();
    }
  });

  it("rejects a pending request when a verified link already exists", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), "drizzle") });
      const database = drizzle(client, { schema });
      const [account] = await database
        .insert(authSchema.user)
        .values({ name: "Player", email: "verified@example.test", username: "verified" })
        .returning();
      if (!account) throw new Error("No se creó la cuenta de prueba.");
      await database.insert(playerSchema.startggLinks).values({
        userId: account.id,
        startggUserId: "external-user-id",
        startggSlug: "user/verified",
        status: "verified",
        verifiedVia: "oauth",
      });

      await expect(
        executeStatements(
          database,
          buildStartggLinkRequestStatements(account.id, startggUserSlugSchema.parse("user/new")),
        ),
      ).rejects.toMatchObject({ cause: { code: "22012" } });
      const pendingLinks = await database
        .select({ id: playerSchema.startggLinks.id })
        .from(playerSchema.startggLinks)
        .where(eq(playerSchema.startggLinks.status, "pending"));
      expect(pendingLinks).toHaveLength(0);
    } finally {
      await client.close();
    }
  });
});
