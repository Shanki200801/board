/**
 * POST /ui/move: the drag-and-drop endpoint used by /app.js. Owner session + `x-csrf` header, JSON in and out.
 * Body: `{ card, column, before?, after? }` (drop in a column) or `{ card, board }` (drop on a board tab:
 * the target board's column with the same name as the card's current one, else its first column, at the top),
 * or `{ card, columnName }` (All view: the same-named column of the card's own board, at the top).
 */
import { requireOwner } from "../auth/google";
import type { Deps, Env } from "../env";
import { getCard, moveCard, recordCorrection } from "../store";
import { csrfOk } from "./csrf";

const MAX_BODY = 4096;
const MAX_ID = 64;

const reply = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const fail = (status: number, error: string, headers?: Record<string, string>) => reply(status, { ok: false, error }, headers);

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_ID;
const optId = (v: unknown): v is string | null | undefined => v === undefined || v === null || isId(v);

type Target = { card: string; column: string; before: string | null; after: string | null } | { card: string; board: string } | { card: string; columnName: string };

function parse(raw: unknown): Target | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!isId(o.card) || !optId(o.before) || !optId(o.after)) return null;
  if ([o.column, o.board, o.columnName].filter((v) => v !== undefined).length > 1) return null;
  if (isId(o.columnName)) return { card: o.card, columnName: o.columnName };
  if (isId(o.column)) return { card: o.card, column: o.column, before: o.before ?? null, after: o.after ?? null };
  if (isId(o.board)) return { card: o.card, board: o.board };
  return null;
}

export async function handleMove(req: Request, env: Env, deps: Deps): Promise<Response> {
  const who = await requireOwner(req, env, deps);
  if (who instanceof Response) return fail(401, "unauthorized");
  if (req.method !== "POST") return fail(405, "method not allowed", { allow: "POST" });
  if (!(await csrfOk(env, req, req.headers.get("x-csrf")))) return fail(403, "csrf");

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return fail(413, "too large");
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY) return fail(413, "too large");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return fail(400, "bad json"); }
  const t = parse(raw);
  if (!t) return fail(400, "bad request");

  const db = env.DB;
  const now = deps.now();
  const card = await getCard(db, t.card);
  if (!card || card.archivedAt !== null) return fail(404, "not found");

  let columnId: string;
  let beforeId: string | null = null;
  let afterId: string | null = null;
  if ("column" in t) {
    const col = await db
      .prepare("SELECT col.id FROM columns col JOIN boards b ON b.id = col.board_id WHERE col.id = ? AND b.archived_at IS NULL")
      .bind(t.column).first<{ id: string }>();
    if (!col) return fail(404, "not found");
    ({ column: columnId, before: beforeId, after: afterId } = t);
  } else {
    const byName = "columnName" in t;
    if (!byName && t.board === card.boardId) return reply(200, { ok: true });
    const cols = await db
      .prepare("SELECT col.id, col.name FROM columns col JOIN boards b ON b.id = col.board_id WHERE col.board_id = ? AND b.archived_at IS NULL ORDER BY col.position")
      .bind(byName ? card.boardId : t.board).all<{ id: string; name: string }>();
    const wanted = (byName ? t.columnName : card.column).toLowerCase();
    const target = cols.results.find((c) => c.name.toLowerCase() === wanted) ?? (byName ? undefined : cols.results[0]);
    if (!target) return fail(404, "not found");
    if (byName && target.id === card.columnId) return reply(200, { ok: true });
    columnId = target.id;
    const top = await db
      .prepare("SELECT id FROM cards WHERE column_id = ? AND archived_at IS NULL AND id != ? ORDER BY position ASC LIMIT 1")
      .bind(columnId, card.id).first<{ id: string }>();
    beforeId = top?.id ?? null;
  }

  const moved = await moveCard(db, card.id, { columnId, beforeId, afterId }, now);
  if (!moved) return fail(404, "not found");
  if (moved.boardId !== card.boardId) await recordCorrection(db, `${card.title}\n${card.body}`.trim(), card.boardId, moved.boardId, now);
  return reply(200, { ok: true });
}
