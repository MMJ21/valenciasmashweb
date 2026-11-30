import { z } from "zod";
import { getAuth } from "@/modules/auth";
import { env } from "@/lib/config/env";
import {
  beginTournamentImport,
  listTournamentImportHistory,
  tournamentInputSchema,
} from "@/modules/tournaments";

const requestSchema = z.object({ tournament: z.string() });

export async function GET(request: Request): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { message: "Inicia sesión para ver el historial de importaciones." },
      { status: 401 },
    );
  }
  if (session.user.role !== "importer" && session.user.role !== "admin") {
    return Response.json(
      { message: "No tienes permiso para ver el historial de importaciones." },
      { status: 403 },
    );
  }
  const history = await listTournamentImportHistory();
  return Response.json({ history }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json({ message: "Inicia sesión para importar un torneo." }, { status: 401 });
  }
  if (session.user.role !== "importer" && session.user.role !== "admin") {
    return Response.json({ message: "No tienes permiso para importar torneos." }, { status: 403 });
  }
  if (!env.STARTGG_API_TOKEN) {
    return Response.json(
      { message: "La integración con start.gg no está configurada." },
      { status: 503 },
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
    return Response.json({ message: "Indica la URL o el slug del torneo." }, { status: 400 });
  }
  const parsedInput = tournamentInputSchema.safeParse(parsedBody.data);
  if (!parsedInput.success) {
    return Response.json(
      { message: parsedInput.error.issues[0]?.message ?? "Revisa la URL del torneo." },
      { status: 400 },
    );
  }

  try {
    const result = await beginTournamentImport({
      userId: session.user.id,
      slug: parsedInput.data.tournament,
    });
    return Response.json(
      { ...result, status: "in_progress" },
      { status: 202, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "No se pudo iniciar la importación.";
    const status = message.includes("No se encontró") ? 404 : 502;
    return Response.json({ message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
