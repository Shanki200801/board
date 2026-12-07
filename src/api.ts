import type { Deps, Env } from "./env";
import { safeEqual } from "./lib/crypto";
import {
  cardView, createBoardOp, createCardOp, MAX_TEXT, OpError, optBool, optString, optTags, updateBoardOp, updateCardOp,
  validBoardDescription, validBoardName, validColor,
} from "./ops";
import { digest, getCard, listBoards, listCards, listColumns } from "./store";

export type { ApiCard } from "./ops";

const MAX_BODY_BYTES = 16 * 1024;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fail = (status: number, error: string) => json({ error }, status);

function authorized(req: Request, env: Env): boolean {
  const token = env.BOARD_API_TOKEN;
  if (!token) return false;
  const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "");
  return !!m && safeEqual(m[1], token);
}

export async function readJson(req: Request): Promise<unknown> {
  const len = Number(req.headers.get("content-length"));
  if (Number.isFinite(len) && len > MAX_BODY_BYTES) throw new OpError(413, "body too large");
  const buf = await req.arrayBuffer();
  if (buf.byteLength > MAX_BODY_BYTES) throw new OpError(413, "body too large");
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    throw new OpError(400, "body must be JSON");
  }
}

async function readObject(req: Request): Promise<Record<string, unknown>> {
  const v = await readJson(req);
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new OpError(400, "body must be a JSON object");
  return v as Record<string, unknown>;
}

async function postCard(req: Request, env: Env, deps: Deps, origin: string): Promise<Response> {
  const b = await readObject(req);
  const text = optString(b.text, "text", MAX_TEXT);
  const title = optString(b.title, "title", 200);
  if (text === undefined && title === undefined) throw new OpError(400, "text is required");
  const source = b.source === undefined ? "api" : b.source;
  if (typeof source !== "string" || !/^[a-z]{1,16}$/.test(source)) throw new OpError(400, "source must match [a-z]{1,16}");
  let externalId: string | undefined;
  if (b.external_id !== undefined) {
    if (typeof b.external_id !== "string" || b.external_id.length < 1 || b.external_id.length > 100) throw new OpError(400, "external_id must be 1-100 characters");
    externalId = b.external_id;
  }
  const r = await createCardOp(env, deps, {
    text, title, source, externalId,
    body: optString(b.body, "body", MAX_TEXT, { blank: true }),
    boardId: optString(b.board_id, "board_id", 8),
    column: optString(b.column, "column", 40),
    tags: optTags(b.tags),
  });
  const view = await cardView(env.DB, origin);
  return json({ card: view(r.card), sorted: r.sorted }, r.created ? 201 : 200);
}

async function patchCard(req: Request, env: Env, deps: Deps, origin: string, id: string): Promise<Response> {
  const b = await readObject(req);
  const patch = {
    boardId: optString(b.board_id, "board_id", 8),
    column: optString(b.column, "column", 40),
    archived: optBool(b.archived, "archived"),
    title: optString(b.title, "title", 200),
    body: optString(b.body, "body", MAX_TEXT, { blank: true }),
    tags: optTags(b.tags),
  };
  if (!Object.values(patch).some((v) => v !== undefined)) throw new OpError(400, "provide at least one of board_id, column, archived, title, body, tags");
  const card = await updateCardOp(env, deps, id, patch);
  return json({ card: (await cardView(env.DB, origin))(card) });
}

async function getCards(env: Env, url: URL): Promise<Response> {
  const q = url.searchParams;
  const limit = Math.min(Math.max(Number(q.get("limit") ?? 50) || 50, 1), 200);
  const cards = await listCards(env.DB, {
    boardId: q.get("board_id") ?? undefined, column: q.get("column") ?? undefined, query: q.get("q") ?? undefined,
    includeArchived: q.get("include_archived") === "true", limit,
  });
  const view = await cardView(env.DB, url.origin);
  return json({ cards: cards.map(view) });
}

async function boardsList(env: Env): Promise<Response> {
  const boards = await listBoards(env.DB);
  return json({ boards: await Promise.all(boards.map(async (b) => ({
    id: b.id, name: b.name, description: b.description, color: b.color,
    columns: (await listColumns(env.DB, b.id)).map((c) => c.name),
  }))) });
}

async function postBoard(req: Request, env: Env): Promise<Response> {
  const b = await readObject(req);
  const name = validBoardName(b.name);
  if (!name) throw new OpError(400, "name is required");
  const board = await createBoardOp(env, { name, description: validBoardDescription(b.description), color: validColor(b.color) });
  return json({ board: { id: board.id, name: board.name, description: board.description, color: board.color } }, 201);
}

async function patchBoard(req: Request, env: Env, id: string): Promise<Response> {
  const b = await readObject(req);
  const board = await updateBoardOp(env, id, {
    name: validBoardName(b.name), description: validBoardDescription(b.description), color: validColor(b.color), archived: optBool(b.archived, "archived"),
  });
  return json({ board: { id: board.id, name: board.name, description: board.description, color: board.color, archived: board.archived } });
}

export async function handleApi(req: Request, env: Env, deps: Deps): Promise<Response> {
  if (!authorized(req, env)) return fail(401, "unauthorized");
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  const methods = (allowed: Record<string, () => Promise<Response>>) => (allowed[m] ? allowed[m]() : Promise.resolve(fail(405, "method not allowed")));
  try {
    if (path === "/api/cards") return await methods({ POST: () => postCard(req, env, deps, url.origin), GET: () => getCards(env, url) });
    const one = /^\/api\/cards\/([^/]+)$/.exec(path);
    if (one) {
      const id = decodeURIComponent(one[1]);
      return await methods({
        PATCH: () => patchCard(req, env, deps, url.origin, id),
        GET: async () => {
          const c = await getCard(env.DB, id);
          if (!c) throw new OpError(404, "card not found");
          return json({ card: (await cardView(env.DB, url.origin))(c) });
        },
      });
    }
    if (path === "/api/boards") return await methods({ GET: () => boardsList(env), POST: () => postBoard(req, env) });
    const board = /^\/api\/boards\/([^/]+)$/.exec(path);
    if (board) return await methods({ PATCH: () => patchBoard(req, env, decodeURIComponent(board[1])) });
    if (path === "/api/digest") {
      return await methods({
        GET: async () => {
          const d = await digest(env.DB);
          const view = await cardView(env.DB, url.origin);
          return json({ doing: d.doing.map(view), todo: d.todo });
        },
      });
    }
    return fail(404, "not found");
  } catch (e) {
    if (e instanceof OpError) return fail(e.status, e.message);
    console.log(`api: ${e instanceof Error ? e.message : String(e)}`);
    return fail(500, "internal error");
  }
}
