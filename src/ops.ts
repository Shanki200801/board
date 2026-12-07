// Card and board operations shared by the REST API and the MCP endpoint, so both validate the same way
// and a board change always records a correction (the AI learns from agent moves as well as human ones).
import { DEFAULT_MODEL, makeAi } from "./ai/models";
import { classify } from "./classify";
import type { Deps, Env } from "./env";
import {
  archiveBoard, createCard, getBoardMeta, getCard, listBoards, recentCorrections, recordCorrection,
  unarchiveBoard, updateCard, upsertBoard,
} from "./store";
import type { Board, Card } from "./store";

export const MAX_TEXT = 4000;
const MAX_TITLE = 200;
const MAX_NAME = 60;
const MAX_DESCRIPTION = 500;
const MAX_TAGS = 10;
const MAX_TAG_LEN = 32;

/** A caller mistake (bad input, unknown id): REST maps it to `status`, MCP to an `isError` tool result. */
export class OpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export interface ApiCard {
  id: string; board_id: string; board: string; column: string; title: string; body: string; tags: string[];
  url: string; archived: boolean; created_at: string; updated_at: string;
}

/** Returns a Card → ApiCard mapper that knows every board's name, archived boards included. */
export async function cardView(db: D1Database, origin: string): Promise<(c: Card) => ApiCard> {
  const r = await db.prepare("SELECT id, name FROM boards").all<{ id: string; name: string }>();
  const names = new Map(r.results.map((b) => [b.id, b.name]));
  return (c) => toApiCard(c, names, origin);
}

function toApiCard(c: Card, names: Map<string, string>, origin: string): ApiCard {
  return {
    id: c.id, board_id: c.boardId, board: names.get(c.boardId) ?? c.boardId, column: c.column,
    title: c.title, body: c.body, tags: c.tags, url: `${origin}/c/${c.id}`, archived: c.archivedAt !== null,
    created_at: new Date(c.createdAt).toISOString(), updated_at: new Date(c.updatedAt).toISOString(),
  };
}

// ---- validators: `undefined` passes through as "not given" ----

export function optString(v: unknown, field: string, max: number, opts: { blank?: boolean } = {}): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new OpError(400, `${field} must be a string`);
  const s = v.trim();
  if (!s && !opts.blank) throw new OpError(400, `${field} must not be blank`);
  if (s.length > max) throw new OpError(400, `${field} must be at most ${max} characters`);
  return s;
}

export function optBool(v: unknown, field: string): boolean | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") throw new OpError(400, `${field} must be a boolean`);
  return v;
}

export function optTags(v: unknown): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.some((t) => typeof t !== "string")) throw new OpError(400, "tags must be an array of strings");
  const tags = [...new Set((v as string[]).map((t) => t.trim().toLowerCase()).filter(Boolean))];
  if (tags.length > MAX_TAGS) throw new OpError(400, `at most ${MAX_TAGS} tags`);
  if (tags.some((t) => t.length > MAX_TAG_LEN)) throw new OpError(400, `each tag must be at most ${MAX_TAG_LEN} characters`);
  return tags;
}

const asOpError = (e: unknown): never => {
  if (e instanceof RangeError) throw new OpError(400, e.message);
  throw e;
};

async function requireBoard(db: D1Database, id: string) {
  const b = await getBoardMeta(db, id);
  if (!b) throw new OpError(404, `unknown board: ${id}`);
  return b;
}

// ---- cards ----

export interface NewCard { title?: string; body?: string; text?: string; boardId?: string; column?: string; tags?: string[]; source: string; externalId?: string }

/**
 * Create a card. With a board_id the card goes exactly there; without one, Workers AI picks the board
 * (from `text`, or title + body), and an explicit title/body/tags still win over the AI's suggestions.
 */
export async function createCardOp(env: Env, deps: Deps, n: NewCard): Promise<{ card: Card; created: boolean; sorted: boolean }> {
  const db = env.DB;
  if (n.externalId) {
    const row = await db.prepare("SELECT id FROM cards WHERE external_id = ?").bind(n.externalId).first<{ id: string }>();
    const existing = row ? await getCard(db, row.id) : null;
    if (existing) return { card: existing, created: false, sorted: true };
  }
  if (n.boardId !== undefined) {
    const b = await requireBoard(db, n.boardId);
    if (b.archived) throw new OpError(400, `board is archived: ${n.boardId}`);
    const title = n.title ?? n.text;
    if (!title) throw new OpError(400, "title is required");
    const firstLine = title.split("\n")[0].slice(0, MAX_TITLE);
    const body = n.body ?? (n.title === undefined && title.length > firstLine.length ? title : "");
    const r = await createCard(db, { boardId: n.boardId, title: firstLine, body, tags: n.tags, source: n.source, externalId: n.externalId, column: n.column, now: deps.now() }).catch(asOpError);
    return { ...r, sorted: true };
  }
  const text = n.text ?? [n.title, n.body].filter(Boolean).join("\n\n");
  if (!text) throw new OpError(400, "title or text is required");
  const boards = await listBoards(db);
  const ai = makeAi(deps.ai, DEFAULT_MODEL, (m) => console.log(m));
  const c = await classify(ai, boards, await recentCorrections(db), text.slice(0, MAX_TEXT));
  const r = await createCard(db, {
    boardId: c.boardId, title: n.title ?? c.title, body: n.title !== undefined ? n.body ?? "" : c.body,
    tags: n.tags ?? c.tags, source: n.source, externalId: n.externalId, column: n.column, now: deps.now(),
  }).catch(asOpError);
  return { ...r, sorted: r.created ? c.sorted : true };
}

export interface CardPatch { title?: string; body?: string; tags?: string[]; boardId?: string; column?: string; archived?: boolean }

export async function updateCardOp(env: Env, deps: Deps, id: string, patch: CardPatch): Promise<Card> {
  if (!Object.values(patch).some((v) => v !== undefined)) throw new OpError(400, "nothing to change");
  const db = env.DB;
  const before = await getCard(db, id);
  if (!before) throw new OpError(404, `card not found: ${id}`);
  const card = await updateCard(db, id, patch, deps.now()).catch(asOpError);
  if (!card) throw new OpError(404, `card not found: ${id}`);
  if (patch.boardId !== undefined && patch.boardId !== before.boardId) {
    await recordCorrection(db, `${before.title}\n${before.body}`.trim(), before.boardId, patch.boardId, deps.now());
  }
  return card;
}

// ---- boards ----

export const validBoardName = (v: unknown, field = "name") => optString(v, field, MAX_NAME);
export const validBoardDescription = (v: unknown) => optString(v, "description", MAX_DESCRIPTION, { blank: true });
export function validColor(v: unknown): string | undefined {
  const s = optString(v, "color", 7, { blank: true });
  if (s && !/^#[0-9a-fA-F]{6}$/.test(s)) throw new OpError(400, "color must be #rrggbb or empty");
  return s;
}

export async function createBoardOp(env: Env, b: { name: string; description?: string; color?: string }): Promise<Board> {
  const existing = (await listBoards(env.DB)).find((x) => x.name.toLowerCase() === b.name.toLowerCase());
  if (existing) throw new OpError(409, `a board named "${existing.name}" already exists (id ${existing.id})`);
  return upsertBoard(env.DB, { name: b.name, description: b.description ?? "", color: b.color });
}

export async function updateBoardOp(env: Env, id: string, p: { name?: string; description?: string; color?: string; archived?: boolean }): Promise<Board & { archived: boolean }> {
  const db = env.DB;
  const cur = await requireBoard(db, id);
  if (p.name === undefined && p.description === undefined && p.color === undefined && p.archived === undefined) throw new OpError(400, "nothing to change");
  if (p.name !== undefined || p.description !== undefined || p.color !== undefined) {
    await upsertBoard(db, { id, name: p.name ?? cur.name, description: p.description ?? cur.description, color: p.color });
  }
  if (p.archived === true && !cur.archived) {
    if (id === "ideas") throw new OpError(400, "the ideas board is the default and cannot be archived");
    await archiveBoard(db, id);
  } else if (p.archived === false && cur.archived) {
    await unarchiveBoard(db, id);
  }
  return (await getBoardMeta(db, id))!;
}
