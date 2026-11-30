import { and, asc, eq, inArray } from "drizzle-orm";
import { createPlayersDatabase } from "../infra/database";
import { players, startggLinks } from "../infra/schema";

export interface StartggPlayerCandidate {
  readonly startggId: string;
  readonly gamertag: string | null;
}

export async function ensureStartggPlayers(
  candidates: readonly StartggPlayerCandidate[],
): Promise<ReadonlyMap<string, string>> {
  const database = await createPlayersDatabase();
  return resolveStartggPlayers(database, candidates);
}

export async function resolveStartggPlayers(
  database: Awaited<ReturnType<typeof createPlayersDatabase>>,
  candidates: readonly StartggPlayerCandidate[],
): Promise<ReadonlyMap<string, string>> {
  const uniqueCandidates = new Map(candidates.map((candidate) => [candidate.startggId, candidate]));
  const externalIds = [...uniqueCandidates.keys()];
  if (externalIds.length === 0) return new Map();

  const unlinkedOwners = await database
    .select({ startggPlayerId: startggLinks.startggUserId, playerId: players.id })
    .from(startggLinks)
    .innerJoin(players, eq(players.userId, startggLinks.userId))
    .where(
      and(inArray(startggLinks.startggUserId, externalIds), eq(startggLinks.status, "unlinked")),
    )
    .orderBy(asc(startggLinks.createdAt), asc(startggLinks.id));
  const historicalPlayers = new Map<string, string>();
  for (const owner of unlinkedOwners) {
    if (owner.startggPlayerId && !historicalPlayers.has(owner.startggPlayerId)) {
      // Keep reimports tied to the earliest local player that owned this identity.
      historicalPlayers.set(owner.startggPlayerId, owner.playerId);
    }
  }
  const currentExternalIds = externalIds.filter((externalId) => !historicalPlayers.has(externalId));
  if (currentExternalIds.length === 0) return historicalPlayers;

  const existing = await database
    .select({ startggPlayerId: players.startggPlayerId })
    .from(players)
    .where(inArray(players.startggPlayerId, currentExternalIds));
  const foundIds = new Set(existing.map((player) => player.startggPlayerId));
  const missing = [...uniqueCandidates.values()].filter(
    (candidate) =>
      currentExternalIds.includes(candidate.startggId) && !foundIds.has(candidate.startggId),
  );

  if (missing.length > 0) {
    await database
      .insert(players)
      .values(
        missing.map((candidate) => ({
          startggPlayerId: candidate.startggId,
          gamertag: candidate.gamertag,
        })),
      )
      .onConflictDoNothing({ target: players.startggPlayerId });
  }

  const resolved = await database
    .select({ id: players.id, startggPlayerId: players.startggPlayerId })
    .from(players)
    .where(inArray(players.startggPlayerId, currentExternalIds));
  return new Map([
    ...historicalPlayers,
    ...resolved.flatMap((player) =>
      player.startggPlayerId === null ? [] : [[player.startggPlayerId, player.id] as const],
    ),
  ]);
}
