import { z } from "zod";
import { getAuth } from "@/modules/auth";
import { completeTournamentImport, getTournamentImportProgress } from "@/modules/tournaments";
import { revalidateTag } from "next/cache";

const importIdSchema = z.string().uuid();

export async function GET(
  request: Request,
  context: { readonly params: Promise<{ readonly importId: string }> },
): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { message: "Inicia sesión para consultar la importación." },
      { status: 401 },
    );
  }
  if (session.user.role !== "importer" && session.user.role !== "admin") {
    return Response.json(
      { message: "No tienes permiso para consultar la importación." },
      { status: 403 },
    );
  }
  const params = await context.params;
  const parsedId = importIdSchema.safeParse(params.importId);
  if (!parsedId.success) {
    return Response.json(
      { message: "El identificador de importación no es válido." },
      { status: 400 },
    );
  }
  const progress = await getTournamentImportProgress(parsedId.data, {
    userId: session.user.id,
    isAdmin: session.user.role === "admin",
  });
  if (!progress) {
    return Response.json({ message: "No se encontró la importación." }, { status: 404 });
  }
  return Response.json({ progress }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ readonly importId: string }> },
): Promise<Response> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json(
      { message: "Inicia sesión para finalizar la importación." },
      { status: 401 },
    );
  }
  if (session.user.role !== "importer" && session.user.role !== "admin") {
    return Response.json(
      { message: "No tienes permiso para finalizar la importación." },
      { status: 403 },
    );
  }
  const params = await context.params;
  const parsedId = importIdSchema.safeParse(params.importId);
  if (!parsedId.success) {
    return Response.json(
      { message: "El identificador de importación no es válido." },
      { status: 400 },
    );
  }

  try {
    const completed = await completeTournamentImport(parsedId.data, {
      userId: session.user.id,
      isAdmin: session.user.role === "admin",
    });
    if (!completed) {
      return Response.json({ message: "Aún quedan páginas sin importar." }, { status: 409 });
    }
    revalidateTag("landing-tournaments");
    return Response.json({ status: "completed" }, { headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "No se pudo finalizar la importación.";
    const status = message.includes("No se encontró")
      ? 404
      : message.includes("sustituida") || message.includes("páginas sin importar")
        ? 409
        : 502;
    return Response.json({ message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
