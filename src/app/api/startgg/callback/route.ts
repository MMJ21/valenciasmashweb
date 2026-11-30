import { z } from "zod";
import { NextResponse } from "next/server";
import { env } from "@/lib/config/env";
import { getAuth } from "@/modules/auth";
import { exchangeStartggAuthorizationCode, linkStartggAccount } from "@/modules/players";
import { getCurrentStartggUser } from "@/modules/tournaments";

const OAUTH_STATE_COOKIE = "valenciasmash_startgg_oauth";
const stateCookieSchema = z.object({ userId: z.string().uuid(), nonce: z.string().uuid() });

function readStateCookie(request: Request): z.infer<typeof stateCookieSchema> | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;
  const cookie = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${OAUTH_STATE_COOKIE}=`));
  if (!cookie) return null;

  try {
    const decoded = decodeURIComponent(cookie.slice(OAUTH_STATE_COOKIE.length + 1));
    const parsedJson: unknown = JSON.parse(decoded);
    const parsed = stateCookieSchema.safeParse(parsedJson);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function redirectToAccount(result: "linked" | "cancelled" | "error"): NextResponse {
  const response = NextResponse.redirect(
    new URL(`/account?startgg=${result}`, env.BETTER_AUTH_URL ?? "http://localhost:3000"),
    303,
  );
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  const secure = process.env.NODE_ENV === "production";
  response.cookies.set(OAUTH_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/api/startgg/callback",
    maxAge: 0,
  });
  return response;
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.searchParams.has("error")) return redirectToAccount("cancelled");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const stateCookie = readStateCookie(request);
  if (!code || !state || !stateCookie || stateCookie.nonce !== state) {
    return redirectToAccount("error");
  }

  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session || session.user.id !== stateCookie.userId) {
    return redirectToAccount("error");
  }

  try {
    const accessToken = await exchangeStartggAuthorizationCode(code);
    const identity = await getCurrentStartggUser(accessToken);
    if (!identity) return redirectToAccount("error");
    await linkStartggAccount(session.user.id, identity);
    return redirectToAccount("linked");
  } catch {
    return redirectToAccount("error");
  }
}
