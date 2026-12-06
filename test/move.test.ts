import { describe, expect, it } from "vitest";
import { hmac } from "../src/lib/crypto";
import { handleFetch } from "../src/routes";
import { createCard, getCard, moveCard, upsertBoard } from "../src/store";
import { signedInCookie, testDeps, testEnv } from "./helpers";

const O = "https://board.test";
const env = testEnv();
const db = env.DB;
const NOW = new Date("2026-12-06T00:15:00Z");

async function auth(): Promise<{ cookie: string; csrf: string }> {
  const cookie = await signedInCookie();
  const csrf = await hmac(env.SESSION_SECRET, "csrf:" + cookie.slice(cookie.indexOf("=") + 1));
  return { cookie, csrf };
}

/** POST /ui/move. `csrf: true` (default) sends the right x-csrf header; a string sends that; null sends none. */
async function move(body: unknown, opts: { csrf?: true | string | null; signedIn?: boolean; raw?: string } = {}): Promise<Response> {
  const a = await auth();
  const headers: Record<string, string> = { "content-type": "application/json" };
  const csrf = opts.csrf === undefined ? true : opts.csrf;
  if (csrf === true) headers["x-csrf"] = a.csrf;
  else if (typeof csrf === "string") headers["x-csrf"] = csrf;
  if (opts.signedIn !== false) headers.cookie = a.cookie;
  return handleFetch(new Request(O + "/ui/move", { method: "POST", headers, body: opts.raw ?? JSON.stringify(body) }), env, testDeps());
}

let seq = 0;
/** A fresh board (Todo/Doing/Done) so ordering assertions don't see other tests' cards. */
async function freshBoard(): Promise<string> {
  return (await upsertBoard(db, { name: `Drag ${++seq} ${Math.random().toString(36).slice(2, 6)}`, description: "" })).id;
}
const card = (boardId: string, title: string, body = "") =>
  createCard(db, { boardId, title, body, source: "test", now: NOW }).then((r) => r.card);
const order = async (columnId: string) =>
  (await db.prepare("SELECT title FROM cards WHERE column_id = ? AND archived_at IS NULL ORDER BY position").bind(columnId).all<{ title: string }>()).results.map((r) => r.title);
const corrections = async (text: string) =>
  (await db.prepare("SELECT text, from_board, to_board FROM corrections WHERE text LIKE ?").bind(`${text}%`).all<{ text: string; from_board: string; to_board: string }>()).results;

describe("POST /ui/move", () => {
  it("POST /ui/move reorders and is CSRF + session protected", async () => {
    const b = await freshBoard();
    const a1 = await card(b, "A");
    const b1 = await card(b, "B");
    const c1 = await card(b, "C");
    expect(await order(`${b}-todo`)).toEqual(["C", "B", "A"]);

    // anonymous → 401 JSON (fetch, so no redirect)
    const anon = await move({ card: a1.id, column: `${b}-todo`, before: c1.id, after: null }, { signedIn: false });
    expect(anon.status).toBe(401);
    expect(anon.headers.get("content-type")).toContain("application/json");
    expect(await anon.json()).toEqual({ ok: false, error: "unauthorized" });

    // missing / wrong x-csrf → 403 JSON
    for (const csrf of [null, "nope", ""]) {
      const r = await move({ card: a1.id, column: `${b}-todo`, before: c1.id, after: null }, { csrf });
      expect(r.status, String(csrf)).toBe(403);
      expect(await r.json()).toEqual({ ok: false, error: "csrf" });
    }
    // a csrf form field in the body does not count
    const inBody = await move({ card: a1.id, column: `${b}-todo`, before: c1.id, csrf: (await auth()).csrf }, { csrf: null });
    expect(inBody.status).toBe(403);
    expect(await order(`${b}-todo`)).toEqual(["C", "B", "A"]);

    // happy path: A to the top (before C)
    const ok = await move({ card: a1.id, column: `${b}-todo`, before: c1.id, after: null });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({ ok: true });
    expect(await order(`${b}-todo`)).toEqual(["A", "C", "B"]);

    // after-only: C after B (bottom)
    expect((await move({ card: c1.id, column: `${b}-todo`, before: null, after: b1.id })).status).toBe(200);
    expect(await order(`${b}-todo`)).toEqual(["A", "B", "C"]);

    // across columns, onto an empty column (no neighbours)
    expect((await move({ card: b1.id, column: `${b}-doing` })).status).toBe(200);
    expect(await order(`${b}-doing`)).toEqual(["B"]);
    expect(await order(`${b}-todo`)).toEqual(["A", "C"]);

    // GET is not allowed
    const a = await auth();
    const get = await handleFetch(new Request(O + "/ui/move", { headers: { cookie: a.cookie } }), env, testDeps());
    expect(get.status).toBe(405);
  });

  it("rejects bad bodies with 400 and oversize with 413", async () => {
    const b = await freshBoard();
    const k = await card(b, "Body checks");
    const bad: unknown[] = [
      null, [], "x", {}, { card: k.id }, { card: "", column: `${b}-todo` }, { card: 5, column: `${b}-todo` },
      { card: k.id, column: `${b}-todo`, before: 7 }, { card: k.id, column: `${b}-todo`, after: {} },
      { card: k.id, column: `${b}-todo`, board: b }, { card: k.id, column: 3 }, { card: k.id, board: "" },
    ];
    for (const body of bad) expect((await move(body)).status, JSON.stringify(body)).toBe(400);
    expect((await move(null, { raw: "{not json" })).status).toBe(400);
    const big = await move(null, { raw: JSON.stringify({ card: k.id, column: `${b}-todo`, pad: "x".repeat(5000) }) });
    expect(big.status).toBe(413);
  });

  it("unknown card, column or board → 404 JSON; archived card → 404", async () => {
    const b = await freshBoard();
    const k = await card(b, "Lonely");
    for (const body of [
      { card: "nosuchcard", column: `${b}-todo` },
      { card: k.id, column: "nosuchcolumn" },
      { card: k.id, board: "nosuchbrd" },
    ]) {
      const r = await move(body);
      expect(r.status, JSON.stringify(body)).toBe(404);
      expect(await r.json()).toEqual({ ok: false, error: "not found" });
    }
    await db.prepare("UPDATE cards SET archived_at = 1 WHERE id = ?").bind(k.id).run();
    expect((await move({ card: k.id, column: `${b}-doing` })).status).toBe(404);
  });

  it("records a correction on a cross-board move, not on a column move", async () => {
    const b = await freshBoard();
    const k = await card(b, "Drag correction probe", "with a body");
    expect((await move({ card: k.id, column: `${b}-doing` })).status).toBe(200);
    expect(await corrections("Drag correction probe")).toEqual([]);

    // dropping into another board's column (by id) counts as a board change
    expect((await move({ card: k.id, column: "irl-todo" })).status).toBe(200);
    expect((await getCard(db, k.id))!.boardId).toBe("irl");
    expect(await corrections("Drag correction probe")).toEqual([{ text: "Drag correction probe\nwith a body", from_board: b, to_board: "irl" }]);
  });

  it("tab drop: same-named column on the target board, at the top; falls back to the first column", async () => {
    const from = await freshBoard();
    const to = await freshBoard();
    const existing = await card(to, "Already doing");
    await moveCard(db, existing.id, { columnId: `${to}-doing` }, NOW);
    const k = await card(from, "Tab drop probe");
    await moveCard(db, k.id, { columnId: `${from}-doing` }, NOW);

    const r = await move({ card: k.id, board: to, before: null });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    const after = (await getCard(db, k.id))!;
    expect(after.boardId).toBe(to);
    expect(after.columnId).toBe(`${to}-doing`);
    expect(await order(`${to}-doing`)).toEqual(["Tab drop probe", "Already doing"]);
    expect(await corrections("Tab drop probe")).toEqual([{ text: "Tab drop probe", from_board: from, to_board: to }]);

    // a column name the target board doesn't have → its first column, at the top
    await db.prepare("INSERT INTO columns (id, board_id, name, position) VALUES (?, ?, 'Someday', 4)").bind(`${to}-someday`, to).run();
    await moveCard(db, k.id, { columnId: `${to}-someday` }, NOW);
    const top = await card(from, "Top of todo");
    expect((await move({ card: k.id, board: from })).status).toBe(200);
    expect((await getCard(db, k.id))!.columnId).toBe(`${from}-todo`);
    expect((await order(`${from}-todo`))[0]).toBe("Tab drop probe");
    expect(await order(`${from}-todo`)).toContain(top.title);

    // dropping on the card's own board tab is a no-op success, no correction
    const n = (await corrections("Tab drop probe")).length;
    expect((await move({ card: k.id, board: from })).status).toBe(200);
    expect((await getCard(db, k.id))!.columnId).toBe(`${from}-todo`);
    expect((await corrections("Tab drop probe")).length).toBe(n);
  });
});

describe("/app.js and the board page", () => {
  it("/app.js is served as text/javascript", async () => {
    const r = await handleFetch(new Request(O + "/app.js"), env, testDeps());
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(r.headers.get("cache-control")).toBe("public, max-age=300");
    const js = await r.text();
    expect(js).toContain("/ui/move");
    expect(js).toContain("setPointerCapture");
    expect(js).not.toContain("innerHTML");
    // regex escapes survived the template literal (a lone "\b" would become a backspace)
    expect(js).not.toMatch(/[\x00-\x08]/);
    expect(js).toContain("/\\bc(\\d+)\\b/.exec(col.className)");
  });

  it("board page exposes the escaped csrf token and loads /app.js; tabs carry data-tab", async () => {
    const a = await auth();
    const r = await handleFetch(new Request(O + "/b/ideas", { headers: { cookie: a.cookie } }), env, testDeps());
    const html = await r.text();
    expect(html).toContain(`<meta name="csrf" content="${a.csrf}">`);
    expect(html).toContain(`<script src="/app.js" defer></script>`);
    expect(html).toMatch(/<a class="tab" data-tab="work" href="\/b\/work"/);
    expect(html).toMatch(/<ol class="cards" data-column="ideas-todo">/);
    // other pages don't load the script
    const s = await handleFetch(new Request(O + "/search?q=x", { headers: { cookie: a.cookie } }), env, testDeps());
    expect(await s.text()).not.toContain("/app.js");
  });
});
