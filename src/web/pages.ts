/** Owner-only HTML pages: board, card, search, boards admin. All user text goes through `esc` (card bodies through `renderMarkdown`). */
import { requireOwner } from "../auth/google";
import type { Deps, Env } from "../env";
import {
  archiveBoard, createCard, getBoard, getCard, listAll, listBoards, listColumns, recordCorrection, reorderBoards, searchCards, updateCard, upsertBoard,
  type Board, type Card,
} from "../store";
import { csrfOk, csrfToken } from "./csrf";
import { MARK, esc, page, redirect } from "./html";
import { renderMarkdown } from "./md";
import { DEFAULT_MODEL, makeAi } from "../ai/models";
import { classify } from "../classify";
import { recentCorrections } from "../store";

const MAX_TITLE = 200;
const SPLIT_TITLE = 80;
const MAX_BODY = 20000;
const MAX_TAGS = 5;
const MAX_TAG_LEN = 24;
const MAX_BOARD_NAME = 60;
const MAX_BOARD_DESC = 1000;
const AI_HINT = "The AI reads this to decide what goes here.";

interface Ctx { req: Request; env: Env; deps: Deps; db: D1Database; url: URL; param: string; form: FormData }
type Handler = (c: Ctx) => Promise<Response>;

const ROUTES: [RegExp, Record<string, Handler>][] = [
  [/^\/$/, { GET: async () => redirect("/all") }],
  [/^\/all$/, { GET: allPage }],
  [/^\/all\/cards$/, { POST: allQuickAdd }],
  [/^\/b\/([^/]+)$/, { GET: boardPage }],
  [/^\/b\/([^/]+)\/cards$/, { POST: quickAdd }],
  [/^\/c\/([^/]+)$/, { GET: cardPage, POST: saveCard }],
  [/^\/search$/, { GET: searchPage }],
  [/^\/boards$/, { GET: boardsPage, POST: saveBoards }],
];

/** Handles the page routes; returns null for any other path. */
export async function handlePages(req: Request, env: Env, deps: Deps): Promise<Response | null> {
  const url = new URL(req.url);
  for (const [re, methods] of ROUTES) {
    const m = re.exec(url.pathname);
    if (!m) continue;
    const who = await requireOwner(req, env, deps);
    if (who instanceof Response) return who;
    const h = methods[req.method === "HEAD" ? "GET" : req.method];
    if (!h) return new Response("Method not allowed", { status: 405, headers: { allow: Object.keys(methods).join(", ") } });
    let param = "";
    try { param = m[1] ? decodeURIComponent(m[1]) : ""; } catch { return new Response("Not found", { status: 404 }); }
    let form = new FormData();
    if (req.method === "POST") {
      try { form = await req.formData(); } catch { return page("board", "<p>That form couldn't be read. Go back and try again.</p>", 400); }
      if (!(await csrfOk(env, req, field(form, "csrf")))) {
        return page("board", `<h1>Form expired</h1><p>Reload the page and try again.</p><p><a class="btn" href="/b/ideas">Back to board</a></p>`, 403);
      }
    }
    return h({ req, env, deps, db: env.DB, url, param, form });
  }
  return null;
}

// ---------- helpers ----------

const field = (f: FormData, k: string): string => { const v = f.get(k); return typeof v === "string" ? v : ""; };
const u = (s: string) => esc(encodeURIComponent(s));
const hidden = (csrf: string) => `<input type="hidden" name="csrf" value="${esc(csrf)}">`;
const see = (loc: string) => redirect(loc, [], 303);

const SEEDED: Record<string, string> = { personal: "#5e6ad2", work: "#1f9e8f", irl: "#e0883e", ideas: "#d3a521" };
const PALETTE = ["#5e6ad2", "#1f9e8f", "#e0883e", "#d3a521", "#c2569b", "#4c8ee6", "#7d9a3a", "#9b6bd6"];
/** A board's accent: its own colour if it's a valid hex, else a stable pick. Safe to put in a style attribute. */
function colorOf(b: Board): string {
  if (/^#[0-9a-fA-F]{3,8}$/.test(b.color)) return b.color;
  if (SEEDED[b.id]) return SEEDED[b.id];
  let h = 0;
  for (let i = 0; i < b.id.length; i++) h = (h * 31 + b.id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (ms: number) => { const d = new Date(ms); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

function firstLine(body: string): string {
  for (const l of body.split("\n", 50)) {
    const t = l.replace(/^\s*(?:[-*]\s+|#+\s*)/, "").trim();
    if (t) return t.slice(0, 300).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]+/g, "").slice(0, 160);
  }
  return "";
}

// Static icons (no interpolation).
const ICON_SEARCH = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.75"/><path d="m10.5 10.5 3 3"/></svg>`;
const ICON_PLUS = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>`;
const ICON_BACK = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5"/></svg>`;

const tagList = (tags: string[]) => tags.length ? `<span class="tags">${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</span>` : "";

/** `tint`: the card's own board, whose colour tints the card (All view and search). */
function cardItem(c: Card, extra = "", tint?: Board): string {
  const first = firstLine(c.body);
  const t = tint ? ` tint" style="--b:${colorOf(tint)}` : "";
  return `<li class="kc${t}" data-card="${esc(c.id)}"><a href="/c/${u(c.id)}"><span class="kt">${esc(c.title)}</span>${first ? `<span class="kb">${esc(first)}</span>` : ""}${tagList(c.tags)}${extra}</a></li>`;
}

/** App chrome: brand, search, board tabs. `main` must already be escaped HTML. */
/** `drag` (the CSRF token) turns on drag and drop: it's exposed in a meta tag for /app.js, which sends it as `x-csrf`. */
function app(o: { title: string; boards: Board[]; active?: string; here?: "all" | "search" | "boards"; narrow?: boolean; status?: number; drag?: string }, main: string): Response {
  const tabs = `<a class="tab all" href="/all"${o.here === "all" ? ' aria-current="page"' : ""}>All</a>` + o.boards
    .map((b) => `<a class="tab" data-tab="${esc(b.id)}" href="/b/${u(b.id)}" style="--b:${colorOf(b)}"${b.id === o.active ? ' aria-current="page"' : ""}>${esc(b.name)}</a>`)
    .join("");
  const cur = (k: string) => (o.here === k ? ' aria-current="page"' : "");
  // The search page has its own big field, so the header one is left out there.
  const search = o.here === "search" ? "" :
    `<form class="search" action="/search" method="get" role="search">${ICON_SEARCH}<input type="search" name="q" placeholder="Search cards" aria-label="Search cards" autocomplete="off" enterkeyhint="search"></form>`;
  const body =
    `<header class="top"><div class="bar"><a class="brand" href="/b/ideas">${MARK}board</a>${search}` +
    `<nav class="nav" aria-label="Main"><a class="link${o.here === "search" ? "" : " only-m"}" href="/search"${cur("search")}>Search</a><a class="link" href="/boards"${cur("boards")}>Boards</a><a class="link" href="/logout">Sign out</a></nav></div>` +
    `<nav class="tabs" aria-label="Boards">${tabs}</nav></header>` +
    `<main class="main${o.narrow ? " narrow" : ""}">${main}</main>`;
  const head = o.drag ? `<meta name="csrf" content="${esc(o.drag)}"><script src="/app.js" defer></script>` : "";
  return page(o.title === "board" ? "board" : `${o.title} · board`, body, o.status ?? 200, { "cache-control": "no-store" }, "app", head);
}

/** A small error page inside the app chrome. All arguments are plain text. */
function problem(boards: Board[], status: number, heading: string, message: string, back = "/b/ideas", backLabel = "Back"): Response {
  return app({ title: heading, boards, narrow: true, status },
    `<div class="empty"><span class="glyph">${MARK}</span><h1>${esc(heading)}</h1><p>${esc(message)}</p><a class="btn" href="${esc(back)}">${esc(backLabel)}</a></div>`);
}

const noBoard = (boards: Board[]) => problem(boards, 404, "No such board", "It may have been archived or renamed.", "/b/ideas", "Go to Ideas");
const noCard = (boards: Board[]) => problem(boards, 404, "No such card", "It may have been archived.", "/b/ideas", "Go to Ideas");

/** Quick-add text → title and body. Short single lines are the title; otherwise the first line (≤ 80) is, and the rest is the body. */
function splitText(text: string): { title: string; body: string } {
  if (text.length <= MAX_TITLE && !text.includes("\n")) return { title: text, body: "" };
  const nl = text.indexOf("\n");
  const first = (nl < 0 ? text : text.slice(0, nl)).trim();
  const rest = nl < 0 ? "" : text.slice(nl + 1).trim();
  if (first.length <= SPLIT_TITLE) return { title: first, body: rest };
  const cut = first.lastIndexOf(" ", SPLIT_TITLE - 1);
  return { title: `${first.slice(0, cut > 40 ? cut : SPLIT_TITLE - 1).trimEnd()}…`, body: text };
}

function parseTags(raw: string): string[] {
  const out: string[] = [];
  for (const t of raw.split(",")) {
    const v = t.trim().toLowerCase().slice(0, MAX_TAG_LEN);
    if (v && !out.includes(v)) out.push(v);
    if (out.length === MAX_TAGS) break;
  }
  return out;
}

// ---------- board ----------

async function boardPage(c: Ctx): Promise<Response> {
  const [boards, data] = await Promise.all([listBoards(c.db), getBoard(c.db, c.param)]);
  if (!data) return noBoard(boards);
  const { board, columns } = data;
  const csrf = await csrfToken(c.env, c.req);
  const radios = columns.map((_, i) => `<input type="radio" name="seg" id="seg${i}" class="segr"${i === 0 ? " checked" : ""}>`).join("");
  const seg = `<div class="seg">${columns.map((col, i) => `<label for="seg${i}">${esc(col.name)} <span class="n">${col.cards.length}</span></label>`).join("")}</div>`;
  const cols = columns
    .map((col, i) =>
      `<section class="col c${i}${col.name.toLowerCase() === "done" ? " done" : ""}"><h2>${esc(col.name)} <span class="n">${col.cards.length}</span></h2>` +
      `<ol class="cards" data-column="${esc(col.id)}">${col.cards.map((k) => cardItem(k)).join("")}</ol></section>`)
    .join("");
  const main =
    `<h1>${esc(board.name)}</h1>${board.description ? `<p class="desc">${esc(board.description)}</p>` : ""}` +
    `<form class="quick" method="post" action="/b/${u(board.id)}/cards">${hidden(csrf)}${ICON_PLUS}` +
    `<input type="text" name="title" placeholder="Add a card to ${esc(columns[0]?.name ?? "Todo")}…" aria-label="New card" required autocomplete="off" enterkeyhint="send">` +
    `<button class="primary" type="submit">Add</button></form>` +
    `<div class="board">${radios}${seg}<div class="cols">${cols}</div></div>`;
  return app({ title: board.name, boards, active: board.id, drag: csrf }, main);
}

// ---------- all ----------

async function allPage(c: Ctx): Promise<Response> {
  const [{ boards, columns, cards }, csrf] = await Promise.all([listAll(c.db), csrfToken(c.env, c.req)]);
  const byId = new Map(boards.map((b) => [b.id, b]));
  // Columns merge by lowercased name, in the order first seen (board order, then column order); board-only columns trail.
  const merged = new Map<string, { name: string; cards: Card[] }>();
  for (const col of columns) if (!merged.has(col.name.toLowerCase())) merged.set(col.name.toLowerCase(), { name: col.name, cards: [] });
  for (const k of cards) merged.get(k.column.toLowerCase())?.cards.push(k);
  const cols = [...merged.values()];
  const radios = cols.map((_, i) => `<input type="radio" name="seg" id="seg${i}" class="segr"${i === 0 ? " checked" : ""}>`).join("");
  const seg = `<div class="seg">${cols.map((col, i) => `<label for="seg${i}">${esc(col.name)} <span class="n">${col.cards.length}</span></label>`).join("")}</div>`;
  const html = cols
    .map((col, i) =>
      `<section class="col c${i}${col.name.toLowerCase() === "done" ? " done" : ""}"><h2>${esc(col.name)} <span class="n">${col.cards.length}</span></h2>` +
      `<ol class="cards" data-colname="${esc(col.name)}">${col.cards.map((k) => {
        const b = byId.get(k.boardId)!;
        return cardItem(k, `<span class="where"><span class="pip"></span>${esc(b.name)}</span>`, b);
      }).join("")}</ol></section>`)
    .join("");
  const main =
    `<h1>All</h1><p class="desc">Every board's cards together, tinted by board.</p>` +
    `<form class="quick" method="post" action="/all/cards">${hidden(csrf)}${ICON_PLUS}` +
    `<input type="text" name="title" placeholder="Add a card and the AI will sort it…" aria-label="New card" required autocomplete="off" enterkeyhint="send">` +
    `<button class="primary" type="submit">Add</button></form>` +
    `<div class="board">${radios}${seg}<div class="cols">${html}</div></div>`;
  return app({ title: "All", boards, here: "all", drag: csrf }, main);
}

async function allQuickAdd(c: Ctx): Promise<Response> {
  const boards = await listBoards(c.db);
  const text = field(c.form, "title").replace(/\r\n?/g, "\n").trim();
  if (!text) return problem(boards, 400, "Nothing to add", "Type a title for the card first.", "/all");
  if (text.length > MAX_BODY) return problem(boards, 400, "Too long", `Keep a card under ${MAX_BODY} characters.`, "/all");
  const fallback = boards.find((b) => b.id === "ideas") ?? boards[0];
  if (!fallback) return problem(boards, 404, "No boards", "Create a board first.", "/boards", "Boards");
  let input: { boardId: string; title: string; body: string; tags: string[] };
  try {
    const examples = await recentCorrections(c.db);
    const ai = makeAi(c.deps.ai, DEFAULT_MODEL, (m) => console.log(m));
    const r = await classify(ai, boards, examples, text);
    input = { boardId: r.boardId, title: r.title, body: r.body, tags: r.tags };
  } catch (e) {
    console.log(`all quick-add classify: ${e instanceof Error ? e.message : String(e)}`);
    input = { boardId: fallback.id, ...splitText(text), tags: [] };
  }
  await createCard(c.db, { ...input, source: "web", now: c.deps.now() });
  return see("/all");
}

async function quickAdd(c: Ctx): Promise<Response> {
  const boards = await listBoards(c.db);
  const board = boards.find((b) => b.id === c.param);
  if (!board) return noBoard(boards);
  const back = `/b/${encodeURIComponent(board.id)}`;
  const text = field(c.form, "title").replace(/\r\n?/g, "\n").trim();
  if (!text) return problem(boards, 400, "Nothing to add", "Type a title for the card first.", back);
  if (text.length > MAX_BODY) return problem(boards, 400, "Too long", `Keep a card under ${MAX_BODY} characters.`, back);
  const { title, body } = splitText(text);
  await createCard(c.db, { boardId: board.id, title, body, source: "web", now: c.deps.now() });
  return see(back);
}

// ---------- card ----------

async function cardPage(c: Ctx): Promise<Response> {
  const [boards, card] = await Promise.all([listBoards(c.db), getCard(c.db, c.param)]);
  const board = card && card.archivedAt === null ? boards.find((b) => b.id === card.boardId) : undefined;
  if (!card || !board) return noCard(boards);
  const [columns, csrf] = await Promise.all([listColumns(c.db, board.id), csrfToken(c.env, c.req)]);
  const boardOpts = boards.map((b) => `<option value="${esc(b.id)}"${b.id === board.id ? " selected" : ""}>${esc(b.name)}</option>`).join("");
  const colOpts = columns.map((col) => `<option value="${esc(col.name)}"${col.id === card.columnId ? " selected" : ""}>${esc(col.name)}</option>`).join("");
  const edited = card.updatedAt - card.createdAt > 60_000 ? `, edited ${day(card.updatedAt)}` : "";
  const main =
    `<a class="back" href="/b/${u(board.id)}">${ICON_BACK}${esc(board.name)}</a>` +
    `<article class="detail"><p class="crumb" style="--b:${colorOf(board)}"><span class="pip"></span>${esc(card.column)}</p>` +
    `<h1>${esc(card.title)}</h1>${tagList(card.tags)}` +
    (card.body ? `<div class="prose">${renderMarkdown(card.body)}</div>` : "") +
    `<p class="meta">Added ${day(card.createdAt)} via ${esc(card.source)}${edited}</p></article>` +
    `<form class="panel" method="post" action="/c/${u(card.id)}">${hidden(csrf)}<h2>Edit card</h2>` +
    `<label><span class="lbl">Title</span><input type="text" name="title" value="${esc(card.title)}" required maxlength="${MAX_TITLE}" autocomplete="off"></label>` +
    `<label><span class="lbl">Notes <small>Markdown</small></span><textarea name="body" rows="6">${esc(card.body)}</textarea></label>` +
    `<label><span class="lbl">Tags <small>comma-separated, up to ${MAX_TAGS}</small></span><input type="text" name="tags" value="${esc(card.tags.join(", "))}" autocomplete="off" autocapitalize="none"></label>` +
    `<fieldset><legend class="lbl">Move to…</legend><div class="row"><label><span class="lbl sub">Board</span><select name="board_id">${boardOpts}</select></label><label><span class="lbl sub">Column</span><select name="column">${colOpts}</select></label></div></fieldset>` +
    `<div class="actions"><button class="primary" type="submit">Save changes</button><a class="btn" href="/b/${u(board.id)}">Cancel</a></div>` +
    // Archive sits in its own band, away from Save, so it's hard to hit by mistake.
    `<div class="zone"><div><strong>Archive card</strong><p>It leaves the board and search results.</p></div><button class="danger" type="submit" name="archive" value="1">Archive</button></div></form>`;
  return app({ title: card.title, boards, active: board.id, narrow: true }, main);
}

async function saveCard(c: Ctx): Promise<Response> {
  const [boards, card] = await Promise.all([listBoards(c.db), getCard(c.db, c.param)]);
  if (!card || card.archivedAt !== null) return noCard(boards);
  const now = c.deps.now();
  const back = `/c/${encodeURIComponent(card.id)}`;
  if (c.form.has("archive")) {
    await updateCard(c.db, card.id, { archived: true }, now);
    return see(`/b/${encodeURIComponent(card.boardId)}`);
  }
  const title = field(c.form, "title").replace(/\s+/g, " ").trim();
  const body = field(c.form, "body").replace(/\r\n?/g, "\n").trim();
  if (!title) return problem(boards, 400, "Title needed", "A card needs a title.", back, "Back to card");
  if (title.length > MAX_TITLE && title !== card.title) return problem(boards, 400, "Title too long", `Keep the title under ${MAX_TITLE} characters.`, back, "Back to card");
  if (body.length > MAX_BODY) return problem(boards, 400, "Notes too long", `Keep notes under ${MAX_BODY} characters.`, back, "Back to card");
  const patch: { title: string; body: string; tags: string[]; boardId?: string; column?: string } = { title, body, tags: parseTags(field(c.form, "tags")) };
  const boardId = field(c.form, "board_id").trim();
  const column = field(c.form, "column").trim();
  if (boardId) patch.boardId = boardId;
  if (column) patch.column = column;
  try {
    await updateCard(c.db, card.id, patch, now);
  } catch (e) {
    if (e instanceof RangeError) return problem(boards, 400, "Couldn't save", e.message, back, "Back to card");
    throw e;
  }
  if (patch.boardId && patch.boardId !== card.boardId) await recordCorrection(c.db, `${title}\n${body}`.trim(), card.boardId, patch.boardId, now);
  return see(back);
}

// ---------- search ----------

async function searchPage(c: Ctx): Promise<Response> {
  const q = (c.url.searchParams.get("q") ?? "").trim().slice(0, 200);
  const boards = await listBoards(c.db);
  const byId = new Map(boards.map((b) => [b.id, b]));
  const hits = q ? (await searchCards(c.db, q, 50)).filter((k) => byId.has(k.boardId)) : [];
  let main = `<h1>Search</h1>` +
    `<form class="sbig" action="/search" method="get" role="search">${ICON_SEARCH}<input type="search" name="q" value="${esc(q)}" placeholder="Search titles and notes" aria-label="Search cards" autocomplete="off" enterkeyhint="search"${q ? "" : " autofocus"}></form>`;
  if (!q) main += `<p class="hint">Searches card titles and notes across every board.</p>`;
  else if (!hits.length) main += `<div class="empty"><span class="glyph">${ICON_SEARCH}</span><p>No cards match “${esc(q)}”.</p><p>Try a shorter word or a different spelling.</p></div>`;
  else {
    main += `<p class="count">${hits.length}${hits.length === 50 ? "+" : ""} ${hits.length === 1 ? "card matches" : "cards match"} “${esc(q)}”</p><ol class="results">`;
    for (const k of hits) {
      const b = byId.get(k.boardId)!;
      main += cardItem(k, `<span class="where" style="--b:${colorOf(b)}"><span class="pip"></span>${esc(b.name)}<span class="sep">/</span>${esc(k.column)}</span>`, b);
    }
    main += `</ol>`;
  }
  return app({ title: q ? `Search: ${q}` : "Search", boards, here: "search", narrow: true }, main);
}

// ---------- boards admin ----------

async function boardsPage(c: Ctx): Promise<Response> {
  const [boards, csrf] = await Promise.all([listBoards(c.db), csrfToken(c.env, c.req)]);
  const rows = boards.map((b, i) => {
    const archive = b.id === "ideas"
      ? `<p class="hint">Ideas is the default board and can't be archived.</p>`
      : `<details class="arch"><summary>Archive board…</summary><p>The board and its cards disappear from view.</p><button class="danger" type="submit" name="op" value="archive">Archive ${esc(b.name)}</button></details>`;
    return `<li class="brow" data-board="${esc(b.id)}" style="--b:${colorOf(b)}"><form method="post" action="/boards">${hidden(csrf)}<input type="hidden" name="id" value="${esc(b.id)}">` +
      `<div class="bhead"><span class="pip"></span><a href="/b/${u(b.id)}">${esc(b.name)}</a><span class="id">${esc(b.id)}</span></div>` +
      `<label><span class="lbl">Name</span><input type="text" name="name" value="${esc(b.name)}" required maxlength="${MAX_BOARD_NAME}" autocomplete="off"></label>` +
      `<label><span class="lbl">Description</span><textarea name="description" rows="2" maxlength="${MAX_BOARD_DESC}">${esc(b.description)}</textarea></label><p class="hint">${AI_HINT}</p>` +
      `<div class="actions"><button type="submit" name="op" value="save">Save</button><span class="grow"></span>` +
      `<button class="ghost" type="submit" name="op" value="up" aria-label="Move ${esc(b.name)} up" title="Move up"${i === 0 ? " disabled" : ""}>↑</button>` +
      `<button class="ghost" type="submit" name="op" value="down" aria-label="Move ${esc(b.name)} down" title="Move down"${i === boards.length - 1 ? " disabled" : ""}>↓</button></div>` +
      `${archive}</form></li>`;
  }).join("");
  const main =
    `<h1>Boards</h1><p class="desc">New notes are sorted onto these boards by their descriptions.</p><ol class="blist">${rows}</ol>` +
    `<form class="panel" method="post" action="/boards">${hidden(csrf)}<input type="hidden" name="op" value="add"><h2>New board</h2>` +
    `<label><span class="lbl">Name</span><input type="text" name="name" required maxlength="${MAX_BOARD_NAME}" autocomplete="off" placeholder="e.g. Reading list"></label>` +
    `<label><span class="lbl">Description</span><textarea name="description" rows="2" maxlength="${MAX_BOARD_DESC}" placeholder="What belongs on this board?"></textarea></label><p class="hint">${AI_HINT}</p>` +
    `<div class="actions"><button class="primary" type="submit">Add board</button></div></form>`;
  return app({ title: "Boards", boards, here: "boards", narrow: true }, main);
}

async function saveBoards(c: Ctx): Promise<Response> {
  const boards = await listBoards(c.db);
  const op = field(c.form, "op");
  const id = field(c.form, "id");
  const name = field(c.form, "name").replace(/\s+/g, " ").trim();
  const description = field(c.form, "description").replace(/\r\n?/g, "\n").trim();
  const idx = boards.findIndex((b) => b.id === id);
  const bad = (msg: string) => problem(boards, 400, "Couldn't save", msg, "/boards", "Back to boards");
  const valid = () => !name ? "A board needs a name." : name.length > MAX_BOARD_NAME ? `Keep the name under ${MAX_BOARD_NAME} characters.`
    : description.length > MAX_BOARD_DESC ? `Keep the description under ${MAX_BOARD_DESC} characters.` : "";

  if (op === "add") {
    const err = valid();
    if (err) return bad(err);
    await upsertBoard(c.db, { name, description });
    return see("/boards");
  }
  if (op !== "save" && op !== "up" && op !== "down" && op !== "archive") return bad("Unknown action.");
  if (op === "archive" && id === "ideas") return bad("The Ideas board can't be archived.");
  if (idx < 0) return problem(boards, 404, "No such board", "It may have been archived already.", "/boards", "Back to boards");
  if (op === "save") {
    const err = valid();
    if (err) return bad(err);
    await upsertBoard(c.db, { id, name, description });
  } else if (op === "archive") {
    await archiveBoard(c.db, id);
  } else {
    const j = op === "up" ? idx - 1 : idx + 1;
    if (j >= 0 && j < boards.length) {
      const ids = boards.map((b) => b.id);
      [ids[idx], ids[j]] = [ids[j], ids[idx]];
      await reorderBoards(c.db, ids);
    }
  }
  return see("/boards");
}
