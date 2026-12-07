export interface Board { id: string; name: string; description: string; position: number; color: string }
export interface Column { id: string; boardId: string; name: string; position: number }
export interface Card {
  id: string; boardId: string; columnId: string; column: string; position: number;
  title: string; body: string; tags: string[]; source: string; externalId: string | null;
  createdAt: number; updatedAt: number; archivedAt: number | null;
}

interface CardRow {
  id: string; board_id: string; column_id: string; column_name: string; position: number;
  title: string; body: string; tags: string; source: string; external_id: string | null;
  created_at: number; updated_at: number; archived_at: number | null;
}
interface BoardRow { id: string; name: string; description: string; position: number; color: string }
interface ColumnRow { id: string; board_id: string; name: string; position: number }

const CARD_SELECT =
  "SELECT c.id, c.board_id, c.column_id, col.name AS column_name, c.position, c.title, c.body, c.tags, c.source, c.external_id, c.created_at, c.updated_at, c.archived_at FROM cards c JOIN columns col ON col.id = c.column_id";

const toBoard = (r: BoardRow): Board => ({ id: r.id, name: r.name, description: r.description, position: r.position, color: r.color });
const toColumn = (r: ColumnRow): Column => ({ id: r.id, boardId: r.board_id, name: r.name, position: r.position });
const toCard = (r: CardRow): Card => {
  let tags: string[] = [];
  try { const t = JSON.parse(r.tags); if (Array.isArray(t)) tags = t.map(String); } catch { /* keep [] */ }
  return {
    id: r.id, boardId: r.board_id, columnId: r.column_id, column: r.column_name, position: r.position,
    title: r.title, body: r.body, tags, source: r.source, externalId: r.external_id,
    createdAt: r.created_at, updatedAt: r.updated_at, archivedAt: r.archived_at,
  };
};

export function newId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s;
}

export async function listBoards(db: D1Database): Promise<Board[]> {
  const r = await db.prepare("SELECT id, name, description, position, color FROM boards WHERE archived_at IS NULL ORDER BY position").all<BoardRow>();
  return r.results.map(toBoard);
}

export async function listColumns(db: D1Database, boardId: string): Promise<Column[]> {
  const r = await db.prepare("SELECT id, board_id, name, position FROM columns WHERE board_id = ? ORDER BY position").bind(boardId).all<ColumnRow>();
  return r.results.map(toColumn);
}

export async function getBoard(db: D1Database, id: string): Promise<{ board: Board; columns: (Column & { cards: Card[] })[] } | null> {
  const b = await db.prepare("SELECT id, name, description, position, color FROM boards WHERE id = ? AND archived_at IS NULL").bind(id).first<BoardRow>();
  if (!b) return null;
  const cols = await db.prepare("SELECT id, board_id, name, position FROM columns WHERE board_id = ? ORDER BY position").bind(id).all<ColumnRow>();
  const cards = await db.prepare(`${CARD_SELECT} WHERE c.board_id = ? AND c.archived_at IS NULL ORDER BY c.position ASC`).bind(id).all<CardRow>();
  const byCol = new Map<string, Card[]>();
  for (const r of cards.results) {
    const list = byCol.get(r.column_id) ?? [];
    list.push(toCard(r));
    byCol.set(r.column_id, list);
  }
  return { board: toBoard(b), columns: cols.results.map((c) => ({ ...toColumn(c), cards: byCol.get(c.id) ?? [] })) };
}

/** Everything the All view needs in three queries: active boards, their columns, and every unarchived card (board, then position order). */
export async function listAll(db: D1Database): Promise<{ boards: Board[]; columns: Column[]; cards: Card[] }> {
  const [boards, cols, cards] = await Promise.all([
    listBoards(db),
    db.prepare("SELECT col.id, col.board_id, col.name, col.position FROM columns col JOIN boards b ON b.id = col.board_id WHERE b.archived_at IS NULL ORDER BY b.position, col.position").all<ColumnRow>(),
    db.prepare(`${CARD_SELECT} JOIN boards b ON b.id = c.board_id WHERE c.archived_at IS NULL AND b.archived_at IS NULL ORDER BY b.position, c.position ASC`).all<CardRow>(),
  ]);
  return { boards, columns: cols.results.map(toColumn), cards: cards.results.map(toCard) };
}

export async function getCard(db: D1Database, id: string): Promise<Card | null> {
  const r = await db.prepare(`${CARD_SELECT} WHERE c.id = ?`).bind(id).first<CardRow>();
  return r ? toCard(r) : null;
}

async function topPosition(db: D1Database, columnId: string): Promise<number> {
  const r = await db.prepare("SELECT MIN(position) AS m FROM cards WHERE column_id = ? AND archived_at IS NULL").bind(columnId).first<{ m: number | null }>();
  return r?.m == null ? 1 : r.m - 1;
}

export async function createCard(
  db: D1Database,
  input: { boardId: string; title: string; body?: string; tags?: string[]; source: string; externalId?: string | null; now: Date; column?: string },
): Promise<{ card: Card; created: boolean }> {
  if (input.externalId) {
    const existing = await db.prepare(`${CARD_SELECT} WHERE c.external_id = ?`).bind(input.externalId).first<CardRow>();
    if (existing) return { card: toCard(existing), created: false };
  }
  let col: { id: string } | null;
  if (input.column !== undefined) {
    col = await db.prepare("SELECT id FROM columns WHERE board_id = ? AND lower(name) = lower(?)").bind(input.boardId, input.column).first<{ id: string }>();
    if (!col) throw new RangeError(`unknown column: ${input.column}`);
  } else {
    col = await db.prepare("SELECT id FROM columns WHERE board_id = ? ORDER BY position LIMIT 1").bind(input.boardId).first<{ id: string }>();
  }
  if (!col) throw new Error(`board has no columns: ${input.boardId}`);
  const id = newId();
  const t = input.now.getTime();
  const position = await topPosition(db, col.id);
  try {
    await db
      .prepare("INSERT INTO cards (id, board_id, column_id, position, title, body, tags, source, external_id, created_at, updated_at, archived_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)")
      .bind(id, input.boardId, col.id, position, input.title, input.body ?? "", JSON.stringify(input.tags ?? []), input.source, input.externalId ?? null, t, t)
      .run();
  } catch (e) {
    if (input.externalId) {
      const raced = await db.prepare(`${CARD_SELECT} WHERE c.external_id = ?`).bind(input.externalId).first<CardRow>();
      if (raced) return { card: toCard(raced), created: false };
    }
    throw e;
  }
  return { card: (await getCard(db, id))!, created: true };
}

export async function updateCard(
  db: D1Database,
  id: string,
  patch: { title?: string; body?: string; tags?: string[]; boardId?: string; column?: string; archived?: boolean },
  now: Date,
): Promise<Card | null> {
  const cur = await getCard(db, id);
  if (!cur) return null;
  const t = now.getTime();
  const sets: string[] = ["updated_at = ?"];
  const binds: (string | number | null)[] = [t];
  if (patch.title !== undefined) { sets.push("title = ?"); binds.push(patch.title); }
  if (patch.body !== undefined) { sets.push("body = ?"); binds.push(patch.body); }
  if (patch.tags !== undefined) { sets.push("tags = ?"); binds.push(JSON.stringify(patch.tags)); }
  if (patch.archived !== undefined) { sets.push("archived_at = ?"); binds.push(patch.archived ? t : null); }

  const targetBoard = patch.boardId ?? cur.boardId;
  const boardChanged = targetBoard !== cur.boardId;
  if (patch.boardId !== undefined) {
    const ok = await db.prepare("SELECT 1 AS x FROM boards WHERE id = ? AND archived_at IS NULL").bind(patch.boardId).first();
    if (!ok) throw new RangeError(`unknown board: ${patch.boardId}`);
  }
  if (boardChanged || patch.column !== undefined) {
    const wanted = (patch.column ?? cur.column).toLowerCase();
    const cols = await db.prepare("SELECT id, board_id, name, position FROM columns WHERE board_id = ? ORDER BY position").bind(targetBoard).all<ColumnRow>();
    const match = cols.results.find((c) => c.name.toLowerCase() === wanted);
    if (patch.column !== undefined && !match) throw new RangeError(`unknown column: ${patch.column}`);
    const target = match ?? cols.results[0];
    if (target && (boardChanged || target.id !== cur.columnId)) {
      sets.push("board_id = ?", "column_id = ?", "position = ?");
      binds.push(targetBoard, target.id, await topPosition(db, target.id));
    }
  }
  await db.prepare(`UPDATE cards SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, id).run();
  return getCard(db, id);
}

export async function moveCard(
  db: D1Database,
  id: string,
  to: { columnId: string; beforeId?: string | null; afterId?: string | null },
  now: Date,
): Promise<Card | null> {
  const cur = await getCard(db, id);
  if (!cur) return null;
  const col = await db.prepare("SELECT id, board_id, name, position FROM columns WHERE id = ?").bind(to.columnId).first<ColumnRow>();
  if (!col) return null;

  const load = async () => {
    const r = await db.prepare("SELECT id, position FROM cards WHERE column_id = ? AND archived_at IS NULL AND id != ? ORDER BY position ASC").bind(to.columnId, id).all<{ id: string; position: number }>();
    return r.results;
  };
  // Insertion index in the list of other cards: before `beforeId`, else after `afterId`, else bottom.
  const indexOf = (list: { id: string }[]): number => {
    if (to.beforeId) { const i = list.findIndex((c) => c.id === to.beforeId); if (i >= 0) return i; }
    if (to.afterId) { const i = list.findIndex((c) => c.id === to.afterId); if (i >= 0) return i + 1; }
    return list.length;
  };
  const midpoint = (list: { position: number }[], idx: number): { pos: number; gap: number } => {
    const lo = idx > 0 ? list[idx - 1].position : null;
    const hi = idx < list.length ? list[idx].position : null;
    if (lo === null && hi === null) return { pos: 1, gap: Infinity };
    if (lo === null) return { pos: hi! - 1, gap: Infinity };
    if (hi === null) return { pos: lo + 1, gap: Infinity };
    return { pos: (lo + hi) / 2, gap: hi - lo };
  };

  let list = await load();
  let idx = indexOf(list);
  let m = midpoint(list, idx);
  if (m.gap < 1e-9) {
    const ids = list.map((c) => c.id);
    ids.splice(idx, 0, id);
    await db.batch(ids.map((cid, i) =>
      cid === id
        ? db.prepare("UPDATE cards SET board_id = ?, column_id = ?, position = ?, updated_at = ? WHERE id = ?").bind(col.board_id, col.id, i + 1, now.getTime(), id)
        : db.prepare("UPDATE cards SET position = ? WHERE id = ?").bind(i + 1, cid)));
    return getCard(db, id);
  }
  await db
    .prepare("UPDATE cards SET board_id = ?, column_id = ?, position = ?, updated_at = ? WHERE id = ?")
    .bind(col.board_id, col.id, m.pos, now.getTime(), id)
    .run();
  return getCard(db, id);
}

/** Cards filtered by board, column name (case-insensitive) and text; newest-updated first. Archived cards only when asked. */
export async function listCards(
  db: D1Database,
  f: { boardId?: string; column?: string; query?: string; includeArchived?: boolean; limit?: number },
): Promise<Card[]> {
  const where: string[] = ["b.archived_at IS NULL"];
  const binds: (string | number)[] = [];
  if (!f.includeArchived) where.push("c.archived_at IS NULL");
  if (f.boardId) { where.push("c.board_id = ?"); binds.push(f.boardId); }
  if (f.column) { where.push("lower(col.name) = lower(?)"); binds.push(f.column); }
  if (f.query) {
    const pattern = `%${f.query.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    where.push("(c.title LIKE ? ESCAPE '\\' OR c.body LIKE ? ESCAPE '\\')");
    binds.push(pattern, pattern);
  }
  binds.push(f.limit ?? 50);
  const r = await db
    .prepare(`${CARD_SELECT} JOIN boards b ON b.id = c.board_id WHERE ${where.join(" AND ")} ORDER BY c.updated_at DESC LIMIT ?`)
    .bind(...binds)
    .all<CardRow>();
  return r.results.map(toCard);
}

export async function getBoardMeta(db: D1Database, id: string): Promise<(Board & { archived: boolean }) | null> {
  const r = await db.prepare("SELECT id, name, description, position, color, archived_at FROM boards WHERE id = ?").bind(id).first<BoardRow & { archived_at: number | null }>();
  return r ? { ...toBoard(r), archived: r.archived_at !== null } : null;
}

export async function unarchiveBoard(db: D1Database, id: string): Promise<void> {
  await db.prepare("UPDATE boards SET archived_at = NULL WHERE id = ?").bind(id).run();
}

export async function searchCards(db: D1Database, q: string, limit = 50): Promise<Card[]> {
  const pattern = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const r = await db
    .prepare(`${CARD_SELECT} WHERE c.archived_at IS NULL AND (c.title LIKE ? ESCAPE '\\' OR c.body LIKE ? ESCAPE '\\') ORDER BY c.updated_at DESC LIMIT ?`)
    .bind(pattern, pattern, limit)
    .all<CardRow>();
  return r.results.map(toCard);
}

export async function digest(db: D1Database): Promise<{ doing: Card[]; todo: { board: string; count: number }[] }> {
  const doing = await db
    .prepare(`${CARD_SELECT} JOIN boards b ON b.id = c.board_id WHERE col.name = 'Doing' AND c.archived_at IS NULL AND b.archived_at IS NULL ORDER BY c.updated_at DESC LIMIT 10`)
    .all<CardRow>();
  const todo = await db
    .prepare("SELECT b.name AS board, COUNT(*) AS count FROM cards c JOIN columns col ON col.id = c.column_id JOIN boards b ON b.id = c.board_id WHERE col.name = 'Todo' AND c.archived_at IS NULL AND b.archived_at IS NULL GROUP BY b.id ORDER BY b.position")
    .all<{ board: string; count: number }>();
  return { doing: doing.results.map(toCard), todo: todo.results.filter((t) => t.count > 0) };
}

export async function recordCorrection(db: D1Database, text: string, from: string, to: string, now: Date): Promise<void> {
  await db.prepare("INSERT INTO corrections (text, from_board, to_board, at) VALUES (?, ?, ?, ?)").bind(text, from, to, now.getTime()).run();
}

export async function recentCorrections(db: D1Database, n = 8): Promise<{ text: string; to: string }[]> {
  // Only corrections onto boards that still exist unarchived: examples pointing at a gone board would mislead the model.
  const r = await db
    .prepare("SELECT c.text, c.to_board FROM corrections c JOIN boards b ON b.id = c.to_board WHERE b.archived_at IS NULL ORDER BY c.at DESC, c.id DESC LIMIT ?")
    .bind(n)
    .all<{ text: string; to_board: string }>();
  return r.results.map((x) => ({ text: x.text, to: x.to_board }));
}

/**
 * Board ids are ≤ 8 chars of [a-z0-9] (daybot's Telegram callback data `board:mv:<card>:<board>` must fit 64 bytes).
 * The name lowercased, stripped to [a-z0-9], first 8; if empty or taken (archived boards count), "b" + 7 random chars.
 */
async function uniqueBoardId(db: D1Database, name: string): Promise<string> {
  const taken = async (id: string) => !!(await db.prepare("SELECT 1 AS x FROM boards WHERE id = ?").bind(id).first());
  const base = name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  if (base && !(await taken(base))) return base;
  for (;;) {
    const cand = `b${newId().slice(0, 7)}`;
    if (!(await taken(cand))) return cand;
  }
}

export async function upsertBoard(db: D1Database, b: { id?: string; name: string; description: string; color?: string }): Promise<Board> {
  if (b.id) {
    const existing = await db.prepare("SELECT id FROM boards WHERE id = ?").bind(b.id).first();
    if (existing) {
      if (b.color !== undefined) await db.prepare("UPDATE boards SET name = ?, description = ?, color = ? WHERE id = ?").bind(b.name, b.description, b.color, b.id).run();
      else await db.prepare("UPDATE boards SET name = ?, description = ? WHERE id = ?").bind(b.name, b.description, b.id).run();
      const r = await db.prepare("SELECT id, name, description, position, color FROM boards WHERE id = ?").bind(b.id).first<BoardRow>();
      return toBoard(r!);
    }
  }
  const id = b.id ?? (await uniqueBoardId(db, b.name));
  const m = await db.prepare("SELECT MAX(position) AS m FROM boards").first<{ m: number | null }>();
  const position = (m?.m ?? 0) + 1;
  await db.batch([
    db.prepare("INSERT INTO boards (id, name, description, position, color) VALUES (?, ?, ?, ?, ?)").bind(id, b.name, b.description, position, b.color ?? ""),
    db.prepare("INSERT INTO columns (id, board_id, name, position) VALUES (?, ?, 'Todo', 1), (?, ?, 'Doing', 2), (?, ?, 'Done', 3)").bind(`${id}-todo`, id, `${id}-doing`, id, `${id}-done`, id),
  ]);
  return { id, name: b.name, description: b.description, position, color: b.color ?? "" };
}

export async function archiveBoard(db: D1Database, id: string): Promise<void> {
  if (id === "ideas") throw new Error("the ideas board cannot be archived");
  await db.prepare("UPDATE boards SET archived_at = ? WHERE id = ? AND archived_at IS NULL").bind(Date.now(), id).run();
}

export async function reorderBoards(db: D1Database, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db.batch(ids.map((id, i) => db.prepare("UPDATE boards SET position = ? WHERE id = ?").bind(i + 1, id)));
}
