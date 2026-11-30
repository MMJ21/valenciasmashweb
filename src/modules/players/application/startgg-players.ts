import { inArray } from "drizzle-orm";
import { createPlayersDatabase } from "../infra/database";
import { players } from "../infra/schema";

export interface StartggPlayerCandidate {
  readonly startggId: string;
  readonly gamertag: string | null;
}

export async function ensureStartggPlayers(
  candidates: readonly StartggPlayerCandidate[],
): Promise<ReadonlyMap<string, string>> {
  const database = await createPlayersDatabase();
  const uniqueCandidates = new Map(candidates.map((candidate) => [candidate.startggId, candidate]));
  const externalIds = [...uniqueCandidates.keys()];
  if (externalIds.length === 0) return new Map();

  const existing = await database
    .select({ startggPlayerId: players.startggPlayerId })
    .from(players)
    .where(inArray(players.startggPlayerId, externalIds));
  const foundIds = new Set(existing.map((player) => player.startggPlayerId));
  const missing = [...uniqueCandidates.values()].filter(
    (candidate) => !foundIds.has(candidate.startggId),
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
    .where(inArray(players.startggPlayerId, externalIds));
  return new Map(
    resolved.flatMap((player) =>
      player.startggPlayerId === null ? [] : [[player.startggPlayerId, player.id] as const],
    ),
  );
}
