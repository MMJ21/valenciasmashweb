import { z } from "zod";
import { getAuth } from "@/modules/auth";
import { getTournamentImportProgress } from "@/modules/tournaments";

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
  const progress = await getTournamentImportProgress(parsedId.data);
  if (!progress) {
    return Response.json({ message: "No se encontró la importación." }, { status: 404 });
  }
  return Response.json({ progress }, { headers: { "Cache-Control": "no-store" } });
}
