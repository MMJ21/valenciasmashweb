import { z } from "zod";
import { getAuth } from "@/modules/auth";
import { env } from "@/lib/config/env";
import { previewTournamentForUser, tournamentInputSchema } from "@/modules/tournaments";

const requestSchema = z.object({ tournament: z.string() });

export async function POST(request: Request): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { message: "Inicia sesión para previsualizar un torneo." },
      { status: 401 },
    );
  }
  if (session.user.role !== "importer" && session.user.role !== "admin") {
    return Response.json({ message: "No tienes permiso para importar torneos." }, { status: 403 });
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

  const bodyResult = requestSchema.safeParse(body);
  if (!bodyResult.success) {
    return Response.json({ message: "Indica la URL o el slug del torneo." }, { status: 400 });
  }
  const inputResult = tournamentInputSchema.safeParse(bodyResult.data);
  if (!inputResult.success) {
    return Response.json(
      { message: inputResult.error.issues[0]?.message ?? "Revisa la URL del torneo." },
      { status: 400 },
    );
  }
  if (!env.STARTGG_API_TOKEN) {
    return Response.json(
      { message: "La integración con start.gg no está configurada." },
      { status: 503 },
    );
  }

  const result = await previewTournamentForUser({
    userId: session.user.id,
    slug: inputResult.data.tournament,
  });
  if (result.status === "not_found") {
    return Response.json({ message: "No se encontró el torneo en start.gg." }, { status: 404 });
  }
  if (result.status === "failed") {
    return Response.json(
      {
        message:
          "No se pudo consultar el torneo en start.gg. Comprueba el slug y vuelve a intentarlo.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
  return Response.json({ preview: result.preview }, { headers: { "Cache-Control": "no-store" } });
}
