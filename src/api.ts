import { DEFAULT_MODEL, makeAi } from "./ai/models";
import { classify } from "./classify";
import type { Deps, Env } from "./env";
import { safeEqual } from "./lib/crypto";
import { createCard, digest, getCard, listBoards, recentCorrections, recordCorrection, updateCard } from "./store";
import type { Board, Card } from "./store";

export interface ApiCard { id: string; board_id: string; board: string; column: string; title: string; body: string; tags: string[]; url: string }

const MAX_BODY_BYTES = 16 * 1024;
const MAX_TEXT = 4000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fail = (status: number, error: string) => json({ error }, status);

class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function authorized(req: Request, env: Env): boolean {
  const token = env.BOARD_API_TOKEN;
  if (!token) return false;
  const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "");
  return !!m && safeEqual(m[1], token);
}

async function readJson(req: Request): Promise<unknown> {
  const len = Number(req.headers.get("content-length"));
  if (Number.isFinite(len) && len > MAX_BODY_BYTES) throw new ApiError(413, "body too large");
  const buf = await req.arrayBuffer();
  if (buf.byteLength > MAX_BODY_BYTES) throw new ApiError(413, "body too large");
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    throw new ApiError(400, "body must be JSON");
  }
}

async function readObject(req: Request): Promise<Record<string, unknown>> {
  const v = await readJson(req);
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ApiError(400, "body must be a JSON object");
  return v as Record<string, unknown>;
}

async function toApiCard(db: D1Database, c: Card, origin: string, boards?: Board[]): Promise<ApiCard> {
  const list = boards ?? (await listBoards(db));
  let name = list.find((b) => b.id === c.boardId)?.name;
  if (name === undefined) {
    const r = await db.prepare("SELECT name FROM boards WHERE id = ?").bind(c.boardId).first<{ name: string }>();
    name = r?.name ?? c.boardId;
  }
  return { id: c.id, board_id: c.boardId, board: name, column: c.column, title: c.title, body: c.body, tags: c.tags, url: `${origin}/c/${c.id}` };
}

async function postCard(req: Request, env: Env, deps: Deps, origin: string): Promise<Response> {
  const b = await readObject(req);
  if (typeof b.text !== "string") throw new ApiError(400, "text is required");
  const text = b.text.trim();
  if (!text) throw new ApiError(400, "text must not be blank");
  if (text.length > MAX_TEXT) throw new ApiError(400, `text must be at most ${MAX_TEXT} characters`);
  const source = b.source === undefined ? "api" : b.source;
  if (typeof source !== "string" || !/^[a-z]{1,16}$/.test(source)) throw new ApiError(400, "source must match [a-z]{1,16}");
  let externalId: string | undefined;
  if (b.external_id !== undefined) {
    if (typeof b.external_id !== "string" || b.external_id.length < 1 || b.external_id.length > 100) throw new ApiError(400, "external_id must be 1-100 characters");
    externalId = b.external_id;
  }

  const db = env.DB;
  if (externalId) {
    const row = await db.prepare("SELECT id FROM cards WHERE external_id = ?").bind(externalId).first<{ id: string }>();
    const existing = row ? await getCard(db, row.id) : null;
    if (existing) return json({ card: await toApiCard(db, existing, origin), sorted: true }, 200);
  }

  const boards = await listBoards(db);
  const examples = await recentCorrections(db);
  const ai = makeAi(deps.ai, DEFAULT_MODEL, (m) => console.log(m));
  const c = await classify(ai, boards, examples, text);
  const { card, created } = await createCard(db, { boardId: c.boardId, title: c.title, body: c.body, tags: c.tags, source, externalId, now: deps.now() });
  return json({ card: await toApiCard(db, card, origin), sorted: created ? c.sorted : true }, created ? 201 : 200);
}

async function patchCard(req: Request, env: Env, deps: Deps, origin: string, id: string): Promise<Response> {
  const b = await readObject(req);
  const patch: { boardId?: string; column?: string; archived?: boolean } = {};
  if (b.board_id !== undefined) { if (typeof b.board_id !== "string") throw new ApiError(400, "board_id must be a string"); patch.boardId = b.board_id; }
  if (b.column !== undefined) { if (typeof b.column !== "string") throw new ApiError(400, "column must be a string"); patch.column = b.column; }
  if (b.archived !== undefined) { if (typeof b.archived !== "boolean") throw new ApiError(400, "archived must be a boolean"); patch.archived = b.archived; }
  if (!Object.keys(patch).length) throw new ApiError(400, "provide at least one of board_id, column, archived");

  const db = env.DB;
  const before = await getCard(db, id);
  if (!before) throw new ApiError(404, "card not found");
  let card: Card | null;
  try {
    card = await updateCard(db, id, patch, deps.now());
  } catch (e) {
    if (e instanceof RangeError) throw new ApiError(400, e.message);
    throw e;
  }
  if (!card) throw new ApiError(404, "card not found");
  if (patch.boardId !== undefined && patch.boardId !== before.boardId) {
    await recordCorrection(db, `${before.title}\n${before.body}`.trim(), before.boardId, patch.boardId, deps.now());
  }
  return json({ card: await toApiCard(db, card, origin) });
}

export async function handleApi(req: Request, env: Env, deps: Deps): Promise<Response> {
  if (!authorized(req, env)) return fail(401, "unauthorized");
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  try {
    if (path === "/api/cards") return m === "POST" ? await postCard(req, env, deps, url.origin) : fail(405, "method not allowed");
    const one = /^\/api\/cards\/([^/]+)$/.exec(path);
    if (one) return m === "PATCH" ? await patchCard(req, env, deps, url.origin, decodeURIComponent(one[1])) : fail(405, "method not allowed");
    if (path === "/api/boards") {
      if (m !== "GET") return fail(405, "method not allowed");
      return json({ boards: (await listBoards(env.DB)).map((b) => ({ id: b.id, name: b.name })) });
    }
    if (path === "/api/digest") {
      if (m !== "GET") return fail(405, "method not allowed");
      const d = await digest(env.DB);
      const boards = await listBoards(env.DB);
      return json({ doing: await Promise.all(d.doing.map((c) => toApiCard(env.DB, c, url.origin, boards))), todo: d.todo });
    }
    return fail(404, "not found");
  } catch (e) {
    if (e instanceof ApiError) return fail(e.status, e.message);
    console.log(`api: ${e instanceof Error ? e.message : String(e)}`);
    return fail(500, "internal error");
  }
}
