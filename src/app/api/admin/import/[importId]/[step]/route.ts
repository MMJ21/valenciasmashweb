import { z } from "zod";
import { revalidateTag } from "next/cache";
import { getAuth } from "@/modules/auth";
import { env } from "@/lib/config/env";
import { importSetsPage, importStandingsPage, importTournamentEvents } from "@/modules/tournaments";

const paramsSchema = z.object({
  importId: z.string().uuid(),
  step: z.enum(["events", "standings", "sets"]),
});

const pageRequestSchema = z.object({
  eventId: z.string().trim().min(1).max(64),
  page: z.number().int().min(1).max(100_000),
});

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ readonly importId: string; readonly step: string }> },
): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { message: "Inicia sesión para continuar la importación." },
      { status: 401 },
    );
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

  const parsedParams = paramsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return Response.json(
      { message: "El paso o el identificador de importación no son válidos." },
      { status: 400 },
    );
  }

  const { importId, step } = parsedParams.data;
  const access = { userId: session.user.id, isAdmin: session.user.role === "admin" };
  try {
    if (step === "events") {
      const result = await importTournamentEvents(importId, access);
      if (result.importCompleted) revalidateTag("landing-tournaments");
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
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
    const parsedBody = pageRequestSchema.safeParse(body);
    if (!parsedBody.success) {
      return Response.json(
        { message: "Indica un evento y un número de página válidos." },
        { status: 400 },
      );
    }
    const pageInput = { importId, ...parsedBody.data, access };
    const result =
      step === "standings" ? await importStandingsPage(pageInput) : await importSetsPage(pageInput);
    if (result.importCompleted) revalidateTag("landing-tournaments");
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "No se pudo completar este lote.";
    const status =
      message.includes("No se encontró") || message.includes("no pertenece")
        ? 404
        : message.includes("ya no está en curso") ||
            message.includes("sustituida") ||
            message.includes("obsoleta") ||
            message.includes("páginas sin importar")
          ? 409
          : message.includes("número de página")
            ? 400
            : message.includes("player.id")
              ? 422
              : 502;
    return Response.json({ message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
