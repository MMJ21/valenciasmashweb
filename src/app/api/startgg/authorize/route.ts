import { z } from "zod";
import { getAuth } from "@/modules/auth";
import { createStartggAuthorizationUrl } from "@/modules/players";

const OAUTH_STATE_COOKIE = "valenciasmash_startgg_oauth";
const originSchema = z.string().url();

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  const parsedOrigin = originSchema.safeParse(origin);
  if (!parsedOrigin.success || new URL(parsedOrigin.data).origin !== new URL(request.url).origin) {
    return Response.json({ message: "Origen de petición no válido." }, { status: 403 });
  }

  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return Response.json({ message: "Inicia sesión antes de vincular start.gg." }, { status: 401 });
  }

  const nonce = crypto.randomUUID();
  const cookieValue = encodeURIComponent(JSON.stringify({ userId: session.user.id, nonce }));
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const headers = new Headers({ "Cache-Control": "no-store" });
  headers.append(
    "Set-Cookie",
    `${OAUTH_STATE_COOKIE}=${cookieValue}; Path=/api/startgg/callback; HttpOnly; SameSite=Lax; Max-Age=600${secure}`,
  );

  try {
    const authorizationUrl = createStartggAuthorizationUrl(nonce);
    return Response.json({ authorizationUrl }, { headers });
  } catch {
    return Response.json(
      { message: "La vinculación OAuth de start.gg no está configurada en este entorno." },
      { status: 503, headers },
    );
  }
}
