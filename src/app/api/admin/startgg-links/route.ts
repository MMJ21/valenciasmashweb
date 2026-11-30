import { z } from "zod";
import { getAuth } from "@/modules/auth";
import { env } from "@/lib/config/env";
import {
  approvePendingStartggLink,
  getPendingStartggLink,
  getPendingStartggLinks,
  rejectPendingStartggLink,
} from "@/modules/players";
import { getStartggUserBySlug } from "@/modules/tournaments";

const reviewSchema = z.discriminatedUnion("decision", [
  z.object({ linkId: z.string().uuid(), decision: z.literal("reject") }),
  z.object({
    linkId: z.string().uuid(),
    decision: z.literal("approve"),
    reviewedSlug: z.string().min(1),
  }),
]);

type AdminAccess =
  | { readonly authorized: true; readonly userId: string }
  | { readonly authorized: false; readonly response: Response };

async function getAdminSession(request: Request): Promise<AdminAccess> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return {
      authorized: false,
      response: Response.json({ message: "Inicia sesión." }, { status: 401 }),
    };
  }
  if (session.user.role !== "admin") {
    return {
      authorized: false,
      response: Response.json(
        { message: "Solo admin puede revisar estas solicitudes." },
        { status: 403 },
      ),
    };
  }
  return { authorized: true, userId: session.user.id };
}

export async function GET(request: Request): Promise<Response> {
  const access = await getAdminSession(request);
  if (!access.authorized) return access.response;
  const requests = await getPendingStartggLinks();
  return Response.json({ requests }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const access = await getAdminSession(request);
  if (!access.authorized) return access.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { message: "El cuerpo de la petición no es JSON válido." },
      { status: 400 },
    );
  }
  const parsed = reviewSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ message: "La solicitud de revisión no es válida." }, { status: 400 });
  }

  try {
    if (parsed.data.decision === "reject") {
      await rejectPendingStartggLink({ linkId: parsed.data.linkId, reviewerId: access.userId });
      return Response.json({ status: "rejected" });
    }
    if (!env.STARTGG_API_TOKEN) {
      return Response.json(
        { message: "La consulta a start.gg no está configurada." },
        { status: 503 },
      );
    }
    const pending = await getPendingStartggLink(parsed.data.linkId);
    if (!pending)
      return Response.json({ message: "La solicitud ya no está pendiente." }, { status: 409 });
    if (pending.slug !== parsed.data.reviewedSlug) {
      return Response.json(
        { message: "El perfil cambió desde que cargaste la solicitud. Actualiza la lista." },
        { status: 409 },
      );
    }
    const identity = await getStartggUserBySlug(env.STARTGG_API_TOKEN, pending.slug);
    if (!identity)
      return Response.json(
        { message: "No se encontró el perfil indicado en start.gg." },
        { status: 404 },
      );
    if (identity.slug !== pending.slug) {
      return Response.json(
        { message: "El perfil devuelto por start.gg no coincide con el slug solicitado." },
        { status: 409 },
      );
    }
    await approvePendingStartggLink({
      linkId: pending.id,
      reviewerId: access.userId,
      identity,
    });
    return Response.json({ status: "verified" });
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "CONFLICT") {
      return Response.json({ message: error.message }, { status: 409 });
    }
    throw error;
  }
}
