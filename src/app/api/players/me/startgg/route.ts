import { z } from "zod";
import { getAuth } from "@/modules/auth";
import { env } from "@/lib/config/env";
import {
  getStartggConnection,
  requestStartggLink,
  storeStartggGamertag,
  startggUserSlugSchema,
  unlinkStartggAccount,
} from "@/modules/players";
import { getStartggUserBySlug } from "@/modules/tournaments";

const requestSchema = z.object({ slug: z.string() });

export async function GET(request: Request): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { message: "Inicia sesión para consultar la vinculación." },
      { status: 401 },
    );
  }
  let connection = await getStartggConnection(session.user.id);
  if (
    connection.status === "verified" &&
    connection.gamertag === null &&
    connection.slug !== null &&
    env.STARTGG_API_TOKEN
  ) {
    try {
      const identity = await getStartggUserBySlug(env.STARTGG_API_TOKEN, connection.slug);
      if (identity?.player?.gamerTag) {
        await storeStartggGamertag({
          userId: session.user.id,
          slug: connection.slug,
          gamertag: identity.player.gamerTag,
        });
        connection = { ...connection, gamertag: identity.player.gamerTag };
      }
    } catch {
      // The persisted verified connection remains usable if profile refresh is temporarily unavailable.
    }
  }
  return Response.json({ connection }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { message: "Inicia sesión para solicitar la vinculación." },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { message: "El cuerpo de la petición no es JSON válido." },
      { status: 400 },
    );
  }
  const parsedBody = requestSchema.safeParse(body);
  if (!parsedBody.success) {
    return Response.json(
      { message: "Introduce el slug de tu perfil de start.gg." },
      { status: 400 },
    );
  }
  const parsedSlug = startggUserSlugSchema.safeParse(parsedBody.data.slug);
  if (!parsedSlug.success) {
    return Response.json(
      { message: parsedSlug.error.issues[0]?.message ?? "Revisa el slug del perfil." },
      { status: 400 },
    );
  }

  try {
    await requestStartggLink(session.user.id, parsedSlug.data);
    return Response.json(
      { status: "pending" },
      { status: 202, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "CONFLICT") {
      return Response.json({ message: error.message }, { status: 409 });
    }
    throw error;
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json({ message: "Inicia sesión para desvincular start.gg." }, { status: 401 });
  }
  await unlinkStartggAccount(session.user.id);
  return Response.json({ status: "unlinked" }, { headers: { "Cache-Control": "no-store" } });
}
