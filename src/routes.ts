import { authUrl, exchangeCode, isOwner, userEmail } from "./auth/google";
import { clearSessionCookie, cookieValue, makeSessionCookie } from "./auth/session";
import { randomId, safeEqual } from "./lib/crypto";
import type { Deps, Env } from "./env";
import { page, redirect } from "./web/html";
import { handleApi } from "./api";
import { appJs } from "./web/client";
import { handleMove } from "./web/move";
import { handlePages } from "./web/pages";

const STATE_COOKIE = "oauth_state";
const stateCookie = (v: string, maxAge: number) => `${STATE_COOKIE}=${v}; HttpOnly; Secure; SameSite=Lax; Path=/auth; Max-Age=${maxAge}`;

export async function handleFetch(req: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (path === "/health") return new Response("ok");

  if (path === "/api" || path.startsWith("/api/")) return handleApi(req, env, deps);

  if (path === "/login") {
    return page("board: sign in", `<h1>board</h1><p><a class="btn" href="/auth/google/start">Sign in with Google</a></p>`);
  }

  if (path === "/auth/google/start") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return page("board", `<h1>Google sign-in isn't set up yet</h1><p>Set the <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> secrets, then try again.</p>`, 503);
    }
    const state = randomId();
    return redirect(authUrl(env, `${url.origin}/auth/google/callback`, state), [stateCookie(state, 600)]);
  }

  if (path === "/auth/google/callback") return callback(req, url, env, deps);

  if (path === "/logout") return redirect("/login", [clearSessionCookie()]);

  if (path === "/app.js" && (req.method === "GET" || req.method === "HEAD")) return appJs();

  if (path === "/ui/move") return handleMove(req, env, deps);

  const pageRes = await handlePages(req, env, deps);
  if (pageRes) return pageRes;

  return new Response("Not found", { status: 404 });
}

async function callback(req: Request, url: URL, env: Env, deps: Deps): Promise<Response> {
  const state = url.searchParams.get("state") ?? "";
  const expected = cookieValue(req, STATE_COOKIE) ?? "";
  if (!state || !expected || !safeEqual(state, expected)) return page("board", "<p>Sign-in expired or was tampered with. <a href=\"/login\">Try again</a>.</p>", 400);
  const code = url.searchParams.get("code");
  if (!code) return page("board", "<p>Sign-in was cancelled. <a href=\"/login\">Try again</a>.</p>", 400);

  try {
    const tok = await exchangeCode(env, deps, code, `${url.origin}/auth/google/callback`);
    const who = await userEmail(deps, tok.access_token);
    if (!who.verified || !isOwner(env, who.email)) {
      return page("board", "<h1>Not yours</h1><p>This board belongs to someone else.</p>", 403, { "set-cookie": stateCookie("", 0) });
    }
    return redirect("/b/ideas", [await makeSessionCookie(env.SESSION_SECRET, who.email, deps.now()), stateCookie("", 0)]);
  } catch (err) {
    console.log(`google callback: ${err instanceof Error ? err.message : String(err)}`);
    return page("board", `<p>Google sign-in didn't complete. Try again in a moment. <a href="/login">Try again</a></p>`, 502, { "set-cookie": stateCookie("", 0) });
  }
}
