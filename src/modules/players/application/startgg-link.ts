import { and, desc, eq, inArray, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import { AppError } from "@/lib/errors";
import * as authSchema from "@/lib/db/auth-schema";
import { createPlayersDatabase } from "../infra/database";
import * as schema from "../infra/schema";
import type { StartggIdentity, StartggUserSlug } from "../domain/startgg-link";
import { ensurePlayerForUser } from "./profile";

export interface StartggConnection {
  readonly status: "none" | "pending" | "verified";
  readonly slug: string | null;
  readonly gamertag: string | null;
  readonly verifiedVia: string | null;
}

export interface PendingStartggLink {
  readonly id: string;
  readonly userId: string;
  readonly username: string;
  readonly slug: string;
  readonly createdAt: string;
}

export function buildStartggLinkRequestStatements(
  userId: string,
  slug: StartggUserSlug,
): readonly SQL[] {
  return [
    sql`SELECT 1 / COUNT(*) FROM (
      SELECT id FROM "user"
      WHERE id = ${userId} AND deleted_at IS NULL
      FOR UPDATE
    ) AS active_user`,
    sql`SELECT 1 / CASE WHEN NOT EXISTS (
      SELECT 1 FROM startgg_links
      WHERE user_id = ${userId} AND status = 'verified'
    ) THEN 1 ELSE 0 END`,
    sql`UPDATE startgg_links
      SET startgg_slug = ${slug}, reviewed_by = NULL, reviewed_at = NULL
      WHERE user_id = ${userId} AND status = 'pending'`,
    sql`INSERT INTO startgg_links (user_id, startgg_user_id, startgg_slug, status)
      SELECT ${userId}, NULL, ${slug}, 'pending'
      WHERE NOT EXISTS (
        SELECT 1 FROM startgg_links
        WHERE user_id = ${userId} AND status = 'pending'
      )`,
  ];
}

async function executeStatements(
  database: Awaited<ReturnType<typeof createPlayersDatabase>>,
  statements: readonly SQL[],
): Promise<void> {
  if ("batch" in database) {
    const queries = statements.map((statement) => database.execute(statement));
    const [first, ...rest] = queries;
    if (first) await database.batch([first, ...rest]);
    return;
  }
  await database.transaction(async (transaction) => {
    for (const statement of statements) await transaction.execute(statement);
  });
}

export async function getStartggConnection(userId: string): Promise<StartggConnection> {
  const database = await createPlayersDatabase();
  const [link] = await database
    .select({
      status: schema.startggLinks.status,
      startggSlug: schema.startggLinks.startggSlug,
      startggGamertag: schema.startggLinks.startggGamertag,
      verifiedVia: schema.startggLinks.verifiedVia,
    })
    .from(schema.startggLinks)
    .where(
      and(
        eq(schema.startggLinks.userId, userId),
        inArray(schema.startggLinks.status, ["pending", "verified"]),
      ),
    )
    .orderBy(desc(schema.startggLinks.createdAt))
    .limit(1);
  if (!link) return { status: "none", slug: null, gamertag: null, verifiedVia: null };
  return {
    status: link.status === "verified" ? "verified" : "pending",
    slug: link.startggSlug,
    gamertag: link.startggGamertag,
    verifiedVia: link.verifiedVia,
  };
}

export async function storeStartggGamertag(input: {
  readonly userId: string;
  readonly slug: string;
  readonly gamertag: string;
}): Promise<void> {
  const database = await createPlayersDatabase();
  await database
    .update(schema.startggLinks)
    .set({ startggGamertag: input.gamertag })
    .where(
      and(
        eq(schema.startggLinks.userId, input.userId),
        eq(schema.startggLinks.startggSlug, input.slug),
        eq(schema.startggLinks.status, "verified"),
      ),
    );
}

export async function requestStartggLink(userId: string, slug: StartggUserSlug): Promise<void> {
  const database = await createPlayersDatabase();
  await ensurePlayerForUser(userId);
  try {
    await executeStatements(database, buildStartggLinkRequestStatements(userId, slug));
  } catch (error: unknown) {
    if (hasPostgresCode(error, "22012")) {
      throw new AppError("Ya tienes una cuenta vinculada o la cuenta no está activa.", "CONFLICT");
    }
    if (isUniqueViolation(error)) {
      throw new AppError("Ese perfil ya tiene una solicitud pendiente de revisión.", "CONFLICT");
    }
    throw error;
  }
}

function hasPostgresCode(error: unknown, code: string): boolean {
  let current: unknown = error;
  const seen = new Set<object>();
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && current.code === code) return true;
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

function isUniqueViolation(error: unknown): boolean {
  return hasPostgresCode(error, "23505");
}

const IDENTITY_GUARD_FAILURE = "STARTGG_IDENTITY_GUARD_CONFLICT";

function isIdentityGuardFailure(error: unknown): boolean {
  let current: unknown = error;
  const seen = new Set<object>();
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    if (
      "code" in current &&
      current.code === "22P02" &&
      "message" in current &&
      typeof current.message === "string" &&
      current.message.includes(IDENTITY_GUARD_FAILURE)
    ) {
      return true;
    }
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

export function buildGhostPlayerMergeStatements(input: {
  readonly ghostPlayerId: string;
  readonly accountPlayerId: string;
}): readonly SQL[] {
  return [
    sql`UPDATE standings AS owned
      SET placement = LEAST(owned.placement, ghost.placement)
      FROM standings AS ghost
      WHERE ghost.player_id = ${input.ghostPlayerId}
        AND owned.event_id = ghost.event_id
        AND owned.player_id = ${input.accountPlayerId}`,
    sql`UPDATE tournament_import_standings AS owned
      SET placement = LEAST(owned.placement, ghost.placement)
      FROM tournament_import_standings AS ghost
      WHERE ghost.player_id = ${input.ghostPlayerId}
        AND owned.import_id = ghost.import_id
        AND owned.event_startgg_id = ghost.event_startgg_id
        AND owned.player_id = ${input.accountPlayerId}`,
    sql`DELETE FROM tournament_import_standings AS ghost
      WHERE ghost.player_id = ${input.ghostPlayerId}
        AND EXISTS (
          SELECT 1 FROM tournament_import_standings AS owned
          WHERE owned.import_id = ghost.import_id
            AND owned.event_startgg_id = ghost.event_startgg_id
            AND owned.player_id = ${input.accountPlayerId}
        )`,
    sql`UPDATE tournament_import_standings SET player_id = ${input.accountPlayerId}
      WHERE player_id = ${input.ghostPlayerId}`,
    sql`UPDATE tournament_import_sets SET player1_id = ${input.accountPlayerId}
      WHERE player1_id = ${input.ghostPlayerId}`,
    sql`UPDATE tournament_import_sets SET player2_id = ${input.accountPlayerId}
      WHERE player2_id = ${input.ghostPlayerId}`,
    sql`UPDATE tournament_import_sets SET winner_id = ${input.accountPlayerId}
      WHERE winner_id = ${input.ghostPlayerId}`,
    sql`DELETE FROM standings AS ghost
      WHERE ghost.player_id = ${input.ghostPlayerId}
        AND EXISTS (
          SELECT 1 FROM standings AS owned
          WHERE owned.event_id = ghost.event_id AND owned.player_id = ${input.accountPlayerId}
        )`,
    sql`UPDATE standings SET player_id = ${input.accountPlayerId}
      WHERE player_id = ${input.ghostPlayerId}`,
    sql`UPDATE sets SET player1_id = ${input.accountPlayerId}
      WHERE player1_id = ${input.ghostPlayerId}`,
    sql`UPDATE sets SET player2_id = ${input.accountPlayerId}
      WHERE player2_id = ${input.ghostPlayerId}`,
    sql`UPDATE sets SET winner_id = ${input.accountPlayerId}
      WHERE winner_id = ${input.ghostPlayerId}`,
    sql`UPDATE startgg_player_history SET player_id = ${input.accountPlayerId}
      WHERE player_id = ${input.ghostPlayerId}`,
    sql`INSERT INTO player_characters (player_id, character_id, is_main)
      SELECT ${input.accountPlayerId}, character_id, is_main
      FROM player_characters WHERE player_id = ${input.ghostPlayerId}
      ON CONFLICT (player_id, character_id) DO NOTHING`,
    sql`DELETE FROM player_characters WHERE player_id = ${input.ghostPlayerId}`,
    sql`DELETE FROM players WHERE id = ${input.ghostPlayerId} AND user_id IS NULL`,
  ];
}

async function getAccountPlayer(userId: string) {
  const database = await createPlayersDatabase();
  const [player] = await database
    .select({
      id: schema.players.id,
      userId: schema.players.userId,
      startggPlayerId: schema.players.startggPlayerId,
    })
    .from(schema.players)
    .where(eq(schema.players.userId, userId))
    .limit(1);
  if (!player) throw new AppError("No se encontró la ficha asociada a esta cuenta.", "NOT_FOUND");
  return player;
}

async function applyIdentity(input: {
  readonly userId: string;
  readonly identity: StartggIdentity;
  readonly verifiedVia: "oauth" | "admin";
  readonly reviewerId: string | null;
  readonly pendingLinkId: string | null;
}): Promise<void> {
  const database = await createPlayersDatabase();
  const accountPlayer = await getAccountPlayer(input.userId);
  const externalPlayerId = input.identity.player?.id ?? null;
  if (accountPlayer.startggPlayerId && accountPlayer.startggPlayerId !== externalPlayerId) {
    throw new AppError("Tu ficha ya está vinculada a otro jugador de start.gg.", "CONFLICT");
  }
  const [otherAccountLink] = await database
    .select({ id: schema.startggLinks.id })
    .from(schema.startggLinks)
    .where(
      and(
        eq(schema.startggLinks.userId, input.userId),
        eq(schema.startggLinks.status, "verified"),
        ne(schema.startggLinks.startggUserId, input.identity.id),
      ),
    )
    .limit(1);
  if (otherAccountLink)
    throw new AppError("Ya tienes otra cuenta de start.gg vinculada.", "CONFLICT");
  const [externalOwner] = await database
    .select({
      id: schema.startggLinks.id,
      userId: schema.startggLinks.userId,
      status: schema.startggLinks.status,
    })
    .from(schema.startggLinks)
    .where(
      and(
        eq(schema.startggLinks.startggUserId, input.identity.id),
        eq(schema.startggLinks.status, "verified"),
      ),
    )
    .limit(1);
  if (externalOwner && externalOwner.userId !== input.userId) {
    throw new AppError("Esta cuenta de start.gg ya está vinculada a otro usuario.", "CONFLICT");
  }
  const [ownUnlinkedLink] = await database
    .select({ id: schema.startggLinks.id, status: schema.startggLinks.status })
    .from(schema.startggLinks)
    .where(
      and(
        eq(schema.startggLinks.userId, input.userId),
        eq(schema.startggLinks.startggUserId, input.identity.id),
        eq(schema.startggLinks.status, "unlinked"),
      ),
    )
    .limit(1);
  const reusableLink = externalOwner ?? ownUnlinkedLink;

  let linkTarget:
    | { readonly kind: "pending"; readonly id: string; readonly slug: string }
    | { readonly kind: "historical"; readonly id: string; readonly status: "verified" | "unlinked" }
    | null = null;
  let supersededPendingId: string | null = null;
  let supersededPendingSlug: string | null = null;
  if (input.pendingLinkId) {
    const [pendingLink] = await database
      .select({
        id: schema.startggLinks.id,
        userId: schema.startggLinks.userId,
        startggSlug: schema.startggLinks.startggSlug,
      })
      .from(schema.startggLinks)
      .where(
        and(
          eq(schema.startggLinks.id, input.pendingLinkId),
          eq(schema.startggLinks.status, "pending"),
        ),
      )
      .limit(1);
    if (
      !pendingLink ||
      pendingLink.userId !== input.userId ||
      pendingLink.startggSlug !== input.identity.slug
    ) {
      throw new AppError(
        "La solicitud de vinculación ya no está pendiente o no coincide.",
        "CONFLICT",
      );
    }
    if (reusableLink) {
      linkTarget = {
        kind: "historical",
        id: reusableLink.id,
        status:
          "status" in reusableLink && reusableLink.status === "verified" ? "verified" : "unlinked",
      };
      supersededPendingId = pendingLink.id;
      supersededPendingSlug = pendingLink.startggSlug;
    } else {
      linkTarget = { kind: "pending", id: pendingLink.id, slug: pendingLink.startggSlug };
    }
  } else {
    if (reusableLink) {
      linkTarget = {
        kind: "historical",
        id: reusableLink.id,
        status:
          "status" in reusableLink && reusableLink.status === "verified" ? "verified" : "unlinked",
      };
      const [existingPending] = await database
        .select({ id: schema.startggLinks.id, startggSlug: schema.startggLinks.startggSlug })
        .from(schema.startggLinks)
        .where(
          and(
            eq(schema.startggLinks.userId, input.userId),
            eq(schema.startggLinks.status, "pending"),
            isNotNull(schema.startggLinks.startggSlug),
          ),
        )
        .limit(1);
      if (existingPending?.startggSlug) {
        supersededPendingId = existingPending.id;
        supersededPendingSlug = existingPending.startggSlug;
      }
    } else {
      const [existingPending] = await database
        .select({ id: schema.startggLinks.id, startggSlug: schema.startggLinks.startggSlug })
        .from(schema.startggLinks)
        .where(
          and(
            eq(schema.startggLinks.userId, input.userId),
            eq(schema.startggLinks.status, "pending"),
            isNotNull(schema.startggLinks.startggSlug),
          ),
        )
        .limit(1);
      if (existingPending?.startggSlug) {
        linkTarget = {
          kind: "pending",
          id: existingPending.id,
          slug: existingPending.startggSlug,
        };
      }
    }
  }

  let ghostPlayerId: string | null = null;
  let detachedHistoricalPlayerId: string | null = null;
  let ghostMergeTargetId = accountPlayer.id;
  if (externalPlayerId) {
    const [historicalPlayer] = await database
      .select({ playerId: schema.startggPlayerHistory.playerId })
      .from(schema.startggPlayerHistory)
      .where(eq(schema.startggPlayerHistory.startggPlayerId, externalPlayerId))
      .limit(1);
    const [externalPlayer] = await database
      .select({ id: schema.players.id, userId: schema.players.userId })
      .from(schema.players)
      .where(eq(schema.players.startggPlayerId, externalPlayerId))
      .limit(1);
    if (externalPlayer?.userId && externalPlayer.userId !== input.userId) {
      throw new AppError("Ese jugador de start.gg ya pertenece a otra cuenta.", "CONFLICT");
    }
    if (historicalPlayer) ghostMergeTargetId = historicalPlayer.playerId;
    if (externalPlayer && externalPlayer.id !== accountPlayer.id) {
      if (externalPlayer.id === historicalPlayer?.playerId) {
        detachedHistoricalPlayerId = externalPlayer.id;
      } else {
        ghostPlayerId = externalPlayer.id;
      }
    }
  }

  const statements: SQL[] = [
    sql`WITH locked_user AS (
      SELECT id FROM "user"
      WHERE id = ${input.userId} AND deleted_at IS NULL
      FOR UPDATE
    )
    SELECT (CASE WHEN EXISTS (SELECT 1 FROM locked_user)
      THEN '1' ELSE 'STARTGG_IDENTITY_GUARD_CONFLICT' END)::integer`,
    sql`SELECT (CASE WHEN NOT EXISTS (
      SELECT 1 FROM startgg_links
      WHERE user_id = ${input.userId}
        AND status = 'verified'
        AND id IS DISTINCT FROM ${linkTarget?.id ?? null}
    ) THEN '1' ELSE 'STARTGG_IDENTITY_GUARD_CONFLICT' END)::integer`,
  ];
  if (linkTarget?.kind === "pending") {
    statements.push(
      sql`WITH locked_pending_link AS (
        SELECT id FROM startgg_links
        WHERE id = ${linkTarget.id}
          AND user_id = ${input.userId}
          AND status = 'pending'
          AND startgg_slug = ${linkTarget.slug}
        FOR UPDATE
      )
      SELECT (CASE WHEN EXISTS (SELECT 1 FROM locked_pending_link)
        THEN '1' ELSE 'STARTGG_IDENTITY_GUARD_CONFLICT' END)::integer`,
    );
  }
  if (linkTarget?.kind === "historical") {
    statements.push(
      sql`WITH locked_link AS (
        SELECT id FROM startgg_links
        WHERE id = ${linkTarget.id}
          AND user_id = ${input.userId}
          AND startgg_user_id = ${input.identity.id}
          AND status = ${linkTarget.status}
        FOR UPDATE
      )
      SELECT (CASE WHEN EXISTS (SELECT 1 FROM locked_link)
        THEN '1' ELSE 'STARTGG_IDENTITY_GUARD_CONFLICT' END)::integer`,
    );
  }
  if (supersededPendingId) {
    statements.push(
      sql`WITH locked_pending_link AS (
        SELECT id FROM startgg_links
        WHERE id = ${supersededPendingId}
          AND user_id = ${input.userId}
          AND status = 'pending'
          AND startgg_slug = ${supersededPendingSlug}
        FOR UPDATE
      )
      SELECT (CASE WHEN EXISTS (SELECT 1 FROM locked_pending_link)
        THEN '1' ELSE 'STARTGG_IDENTITY_GUARD_CONFLICT' END)::integer`,
      sql`UPDATE startgg_links SET
        status = 'superseded', reviewed_by = ${input.reviewerId}, reviewed_at = now()
        WHERE id = ${supersededPendingId}
          AND user_id = ${input.userId}
          AND status = 'pending'
          AND startgg_slug = ${supersededPendingSlug}`,
    );
  }
  if (detachedHistoricalPlayerId) {
    statements.push(
      sql`UPDATE players SET startgg_player_id = NULL
        WHERE id = ${detachedHistoricalPlayerId} AND user_id IS NULL`,
    );
  }
  if (ghostPlayerId) {
    statements.push(
      ...buildGhostPlayerMergeStatements({
        ghostPlayerId,
        accountPlayerId: ghostMergeTargetId,
      }),
    );
  }
  statements.push(
    sql`UPDATE players SET
      startgg_player_id = ${externalPlayerId},
      startgg_slug = ${input.identity.slug},
      gamertag = COALESCE(gamertag, ${input.identity.player?.gamerTag ?? null})
      WHERE id = ${accountPlayer.id} AND user_id = ${input.userId}`,
  );
  if (externalPlayerId) {
    statements.push(
      sql`INSERT INTO startgg_player_history (startgg_player_id, player_id)
        VALUES (${externalPlayerId}, ${accountPlayer.id})
        ON CONFLICT (startgg_player_id) DO NOTHING`,
    );
  }
  if (linkTarget?.kind === "pending") {
    statements.push(
      sql`UPDATE startgg_links SET
        startgg_user_id = ${input.identity.id},
        startgg_slug = ${input.identity.slug},
        startgg_gamertag = ${input.identity.player?.gamerTag ?? null},
        status = 'verified',
        verified_via = ${input.verifiedVia},
        reviewed_by = ${input.reviewerId},
        reviewed_at = ${input.reviewerId ? new Date() : null}
        WHERE id = ${linkTarget.id}
          AND user_id = ${input.userId}
          AND status = 'pending'
          AND startgg_slug = ${linkTarget.slug}`,
    );
  } else if (linkTarget?.kind === "historical") {
    statements.push(
      sql`UPDATE startgg_links SET
        startgg_slug = ${input.identity.slug},
        startgg_gamertag = ${input.identity.player?.gamerTag ?? null},
        status = 'verified',
        verified_via = ${input.verifiedVia},
        reviewed_by = ${input.reviewerId},
        reviewed_at = ${input.reviewerId ? new Date() : null}
        WHERE id = ${linkTarget.id}
          AND user_id = ${input.userId}
          AND startgg_user_id = ${input.identity.id}
          AND status = ${linkTarget.status}`,
    );
  } else {
    statements.push(
      sql`INSERT INTO startgg_links
        (user_id, startgg_user_id, startgg_slug, startgg_gamertag, status, verified_via, reviewed_by, reviewed_at)
        VALUES (${input.userId}, ${input.identity.id}, ${input.identity.slug}, ${input.identity.player?.gamerTag ?? null}, 'verified', ${input.verifiedVia}, ${input.reviewerId}, ${input.reviewerId ? new Date() : null})
        ON CONFLICT (user_id, startgg_user_id) DO UPDATE SET
          startgg_slug = EXCLUDED.startgg_slug,
          startgg_gamertag = ${input.identity.player?.gamerTag ?? null},
          status = 'verified',
          verified_via = EXCLUDED.verified_via,
          reviewed_by = EXCLUDED.reviewed_by,
          reviewed_at = EXCLUDED.reviewed_at`,
    );
  }

  try {
    await executeStatements(database, statements);
  } catch (error: unknown) {
    if (isIdentityGuardFailure(error)) {
      throw new AppError(
        "La solicitud cambió o dejó de estar pendiente durante la confirmación.",
        "CONFLICT",
      );
    }
    if (isUniqueViolation(error)) {
      throw new AppError("La cuenta o el jugador de start.gg ya está vinculado.", "CONFLICT");
    }
    throw error;
  }
}

export async function linkStartggAccount(userId: string, identity: StartggIdentity): Promise<void> {
  await applyIdentity({
    userId,
    identity,
    verifiedVia: "oauth",
    reviewerId: null,
    pendingLinkId: null,
  });
}

export async function getPendingStartggLinks(): Promise<readonly PendingStartggLink[]> {
  const database = await createPlayersDatabase();
  const requests = await database
    .select({
      id: schema.startggLinks.id,
      userId: schema.startggLinks.userId,
      username: authSchema.user.username,
      slug: schema.startggLinks.startggSlug,
      createdAt: schema.startggLinks.createdAt,
    })
    .from(schema.startggLinks)
    .innerJoin(authSchema.user, eq(schema.startggLinks.userId, authSchema.user.id))
    .where(eq(schema.startggLinks.status, "pending"))
    .orderBy(schema.startggLinks.createdAt)
    .limit(100);
  return requests.flatMap((request) =>
    request.slug === null
      ? []
      : [
          {
            id: request.id,
            userId: request.userId,
            username: request.username,
            slug: request.slug,
            createdAt: request.createdAt.toISOString(),
          },
        ],
  );
}

export async function getPendingStartggLink(linkId: string): Promise<PendingStartggLink | null> {
  const database = await createPlayersDatabase();
  const [request] = await database
    .select({
      id: schema.startggLinks.id,
      userId: schema.startggLinks.userId,
      username: authSchema.user.username,
      slug: schema.startggLinks.startggSlug,
      createdAt: schema.startggLinks.createdAt,
    })
    .from(schema.startggLinks)
    .innerJoin(authSchema.user, eq(schema.startggLinks.userId, authSchema.user.id))
    .where(and(eq(schema.startggLinks.id, linkId), eq(schema.startggLinks.status, "pending")))
    .limit(1);
  if (!request || !request.slug) return null;
  return {
    id: request.id,
    userId: request.userId,
    username: request.username,
    slug: request.slug,
    createdAt: request.createdAt.toISOString(),
  };
}

export async function rejectPendingStartggLink(input: {
  readonly linkId: string;
  readonly reviewerId: string;
}): Promise<void> {
  const database = await createPlayersDatabase();
  const updated = await database
    .update(schema.startggLinks)
    .set({ status: "rejected", reviewedBy: input.reviewerId, reviewedAt: new Date() })
    .where(and(eq(schema.startggLinks.id, input.linkId), eq(schema.startggLinks.status, "pending")))
    .returning();
  if (updated.length === 0) throw new AppError("La solicitud ya no está pendiente.", "CONFLICT");
}

export async function approvePendingStartggLink(input: {
  readonly linkId: string;
  readonly reviewerId: string;
  readonly identity: StartggIdentity;
}): Promise<void> {
  const request = await getPendingStartggLink(input.linkId);
  if (!request) throw new AppError("La solicitud ya no está pendiente.", "CONFLICT");
  await applyIdentity({
    userId: request.userId,
    identity: input.identity,
    verifiedVia: "admin",
    reviewerId: input.reviewerId,
    pendingLinkId: input.linkId,
  });
}

export async function unlinkStartggAccount(userId: string): Promise<void> {
  const database = await createPlayersDatabase();
  const statements = [
    sql`UPDATE players SET startgg_player_id = NULL, startgg_slug = NULL WHERE user_id = ${userId}`,
    sql`UPDATE startgg_links SET status = 'unlinked', reviewed_by = NULL, reviewed_at = now()
      WHERE user_id = ${userId} AND status IN ('pending', 'verified')`,
  ];
  await executeStatements(database, statements);
}
