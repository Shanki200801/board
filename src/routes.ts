import { pwaAsset } from "./web/pwa";
import { authUrl, exchangeCode, isOwner, userEmail } from "./auth/google";
import { clearSessionCookie, cookieValue, makeSessionCookie } from "./auth/session";
import { randomId, safeEqual } from "./lib/crypto";
import type { Deps, Env } from "./env";
import { MARK, page, redirect } from "./web/html";
import { handleApi } from "./api";
import { handleMcp } from "./mcp";
import { appJs } from "./web/client";
import { handleMove } from "./web/move";
import { handlePages } from "./web/pages";

const STATE_COOKIE = "oauth_state";

// Static sign-in screen. The "G" is Google's standard sign-in mark, drawn inline (no third-party request).
const GOOGLE_G = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
const LOGIN = `<main class="sign">${MARK}<h1>board</h1><p>Your notes, sorted onto boards.</p><a class="btn" href="/auth/google/start">${GOOGLE_G}Sign in with Google</a><small>Only the owner of this board can sign in.</small></main>`;
const stateCookie = (v: string, maxAge: number) => `${STATE_COOKIE}=${v}; HttpOnly; Secure; SameSite=Lax; Path=/auth; Max-Age=${maxAge}`;

export async function handleFetch(req: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (path === "/health") return new Response("ok");

  if (path === "/api" || path.startsWith("/api/")) return handleApi(req, env, deps);

  if (path === "/mcp" || path === "/mcp/") return handleMcp(req, env, deps);

  if (path === "/login") {
    return page("board: sign in", LOGIN, 200, {}, "login");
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

  const asset = pwaAsset(path, req.method);
  if (asset) return asset;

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
    return redirect("/all", [await makeSessionCookie(env.SESSION_SECRET, who.email, deps.now()), stateCookie("", 0)]);
  } catch (err) {
    console.log(`google callback: ${err instanceof Error ? err.message : String(err)}`);
    return page("board", `<p>Google sign-in didn't complete. Try again in a moment. <a href="/login">Try again</a></p>`, 502, { "set-cookie": stateCookie("", 0) });
  }
}
