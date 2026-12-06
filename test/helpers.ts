import { env } from "cloudflare:test";
import { makeSessionCookie } from "../src/auth/session";
import type { Deps, Env } from "../src/env";

type Route = (req: Request) => Response | Promise<Response>;

/** fetch double keyed by "METHOD https://host/path" (query ignored). Unmatched requests throw. */
export function fakeFetch(routes: Record<string, Route>): typeof fetch & { calls: Request[] } {
  const calls: Request[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as any, init);
    calls.push(req.clone());
    const u = new URL(req.url);
    const key = `${req.method} ${u.origin}${u.pathname}`;
    const h = routes[key];
    if (!h) throw new Error(`fakeFetch: no route for ${key}`);
    return h(req);
  }) as typeof fetch & { calls: Request[] };
  f.calls = calls;
  return f;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function fixedClock(iso: string): () => Date {
  const t = new Date(iso).getTime();
  return () => new Date(t);
}

export function testEnv(): Env {
  return env as unknown as Env;
}

export function testDeps(over: Partial<Deps> = {}): Deps {
  return {
    fetch: (async () => { throw new Error("network disabled in tests"); }) as unknown as typeof fetch,
    now: () => new Date("2026-12-06T00:15:00Z"),
    ...over,
  };
}

/** Cookie header value for a signed-in session (defaults to the owner). */
export async function signedInCookie(email = "owner@example.com"): Promise<string> {
  const cookie = await makeSessionCookie(testEnv().SESSION_SECRET, email, testDeps().now());
  return cookie.split(";")[0];
}
