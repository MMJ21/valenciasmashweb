import { z } from "zod";
import { env } from "@/lib/config/env";

const STARTGG_AUTHORIZE_URL = "https://start.gg/oauth/authorize";
const STARTGG_TOKEN_URL = "https://api.start.gg/oauth/access_token";
export const STARTGG_IDENTITY_SCOPE = "user.identity";

const tokenSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().positive(),
  refresh_token: z.string().optional(),
});

const tokenResponseSchema = z.union([tokenSchema, z.object({ data: tokenSchema })]);

export function createStartggAuthorizationUrl(state: string): string {
  if (!env.STARTGG_CLIENT_ID || !env.STARTGG_CLIENT_SECRET || !env.STARTGG_REDIRECT_URI) {
    throw new Error("OAuth de start.gg no está configurado en este entorno.");
  }

  const url = new URL(STARTGG_AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", env.STARTGG_CLIENT_ID);
  url.searchParams.set("scope", STARTGG_IDENTITY_SCOPE);
  url.searchParams.set("redirect_uri", env.STARTGG_REDIRECT_URI);
  url.searchParams.set("state", state);
  return url.toString();
}

export async function exchangeStartggAuthorizationCode(
  code: string,
  fetchImplementation: typeof fetch = fetch,
): Promise<string> {
  if (!env.STARTGG_CLIENT_ID || !env.STARTGG_CLIENT_SECRET || !env.STARTGG_REDIRECT_URI) {
    throw new Error("OAuth de start.gg no está configurado en este entorno.");
  }

  const response = await fetchImplementation(STARTGG_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: env.STARTGG_CLIENT_ID,
      client_secret: env.STARTGG_CLIENT_SECRET,
      code,
      redirect_uri: env.STARTGG_REDIRECT_URI,
      scope: STARTGG_IDENTITY_SCOPE,
    }),
  });
  if (!response.ok)
    throw new Error(`start.gg rechazó el intercambio OAuth (HTTP ${response.status}).`);

  const parsed = tokenResponseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("start.gg devolvió una respuesta OAuth no válida.");
  const tokenData = "data" in parsed.data ? parsed.data.data : parsed.data;
  if (tokenData.token_type && tokenData.token_type.toLowerCase() !== "bearer") {
    throw new Error("start.gg devolvió un tipo de token no compatible.");
  }
  return tokenData.access_token;
}
