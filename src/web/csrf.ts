/** CSRF tokens bound to the session cookie (same scheme as daybot). Forms send `csrf`; fetch calls send `x-csrf`. */
import type { Env } from "../env";
import { cookieValue, SESSION_COOKIE } from "../auth/session";
import { hmac, safeEqual } from "../lib/crypto";

export const csrfToken = (env: Env, req: Request): Promise<string> => hmac(env.SESSION_SECRET, `csrf:${cookieValue(req, SESSION_COOKIE) ?? ""}`);

export async function csrfOk(env: Env, req: Request, token: string | null | undefined): Promise<boolean> {
  return !!token && safeEqual(token, await csrfToken(env, req));
}
