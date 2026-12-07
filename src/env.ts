import type { AiBinding } from "./ai/models";

/** Bindings and deploy-time secrets (never in the repo). */
export interface Env {
  DB: D1Database;
  /** Workers AI binding. */
  AI?: AiBinding;
  OWNER_EMAIL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** ≥ 32 chars: signs session cookies. */
  SESSION_SECRET: string;
  /** Bearer token for the machine API. */
  BOARD_API_TOKEN: string;
  /** Bearer token for the /mcp endpoint (agents). Unset → /mcp refuses everyone. */
  MCP_TOKEN?: string;
}

/** Everything that touches the outside world, injectable for tests. */
export interface Deps {
  fetch: typeof fetch;
  now: () => Date;
  ai?: AiBinding;
}

export const defaultDeps = (env?: Env): Deps => ({
  fetch: globalThis.fetch.bind(globalThis),
  now: () => new Date(),
  ai: env?.AI,
});
