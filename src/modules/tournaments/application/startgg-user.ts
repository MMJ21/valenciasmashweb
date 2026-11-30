import { z } from "zod";
import { StartggClient } from "../infra/startgg-client";

const externalId = z.union([z.string(), z.number()]).transform(String);
const startggUserSchema = z.object({
  id: externalId,
  slug: z.string(),
  player: z.object({ id: externalId.nullable(), gamerTag: z.string().nullable() }).nullable(),
});

const currentUserResponseSchema = z.object({ currentUser: startggUserSchema.nullable() });
const userBySlugResponseSchema = z.object({ user: startggUserSchema.nullable() });

export interface StartggAccountProfile {
  readonly id: string;
  readonly slug: string;
  readonly player: { readonly id: string; readonly gamerTag: string | null } | null;
}

export async function getCurrentStartggUser(token: string): Promise<StartggAccountProfile | null> {
  const result = await new StartggClient({ token }).query(
    `query StartggCurrentUserIdentity {
      currentUser { id slug player { id gamerTag } }
    }`,
    currentUserResponseSchema,
  );
  const user = result.currentUser;
  if (!user) return null;
  return {
    id: user.id,
    slug: user.slug,
    player: user.player?.id ? { id: user.player.id, gamerTag: user.player.gamerTag } : null,
  };
}

export async function getStartggUserBySlug(
  token: string,
  slug: string,
): Promise<StartggAccountProfile | null> {
  const result = await new StartggClient({ token }).query(
    `query StartggUserBySlug($slug: String!) {
      user(slug: $slug) { id slug player { id gamerTag } }
    }`,
    userBySlugResponseSchema,
    { slug },
  );
  const user = result.user;
  if (!user) return null;
  return {
    id: user.id,
    slug: user.slug,
    player: user.player?.id ? { id: user.player.id, gamerTag: user.player.gamerTag } : null,
  };
}
