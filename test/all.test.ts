import { describe, expect, it } from "vitest";
import { hmac } from "../src/lib/crypto";
import { handleFetch } from "../src/routes";
import { createCard, getCard, listAll, upsertBoard } from "../src/store";
import { signedInCookie, testDeps, testEnv } from "./helpers";

const O = "https://board.test";
const env = testEnv();
const db = env.DB;
const NOW = new Date("2026-12-06T00:15:00Z");

async function auth() {
  const cookie = await signedInCookie();
  const csrf = await hmac(env.SESSION_SECRET, "csrf:" + cookie.slice(cookie.indexOf("=") + 1));
  return { cookie, csrf };
}
const get = async (path: string, signedIn = true) =>
  handleFetch(new Request(O + path, { headers: signedIn ? { cookie: (await auth()).cookie } : {} }), env, testDeps());
async function postForm(path: string, fields: Record<string, string>, deps = testDeps(), csrf = true) {
  const a = await auth();
  const form = new URLSearchParams(fields);
  if (csrf) form.set("csrf", a.csrf);
  return handleFetch(new Request(O + path, { method: "POST", headers: { cookie: a.cookie, "content-type": "application/x-www-form-urlencoded" }, body: form }), env, deps);
}
async function move(body: unknown) {
  const a = await auth();
  return handleFetch(new Request(O + "/ui/move", { method: "POST", headers: { cookie: a.cookie, "x-csrf": a.csrf, "content-type": "application/json" }, body: JSON.stringify(body) }), env, testDeps());
}
const card = (boardId: string, title: string, body = "") => createCard(db, { boardId, title, body, source: "test", now: NOW }).then((r) => r.card);
const aiDeps = (reply: string | null) => testDeps({ ai: { run: async () => ({ response: reply }) } });

describe("/all access", () => {
  it("stranger is redirected to /login; / redirects owners to /all", async () => {
    const r = await get("/all", false);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/login");
    expect((await get("/all/cards", false)).status).toBe(302);
    const root = await get("/");
    expect(root.status).toBe(302);
    expect(root.headers.get("location")).toBe("/all");
    expect((await get("/", false)).headers.get("location")).toBe("/login");
  });
  it("owner gets the page with All tab first and active", async () => {
    const html = await (await get("/all")).text();
    expect(html).toContain('<nav class="tabs" aria-label="Boards"><a class="tab all" href="/all" aria-current="page">All</a>');
    const b = await (await get("/b/ideas")).text();
    expect(b).toContain('<a class="tab all" href="/all">All</a>');
  });
  it("rejects quick-add without CSRF", async () => {
    expect((await postForm("/all/cards", { title: "nope" }, testDeps(), false)).status).toBe(403);
  });
});

describe("/all content", () => {
  it("merges columns by name (case-insensitive), tints cards with their board colour, escapes everything", async () => {
    const a = (await upsertBoard(db, { name: `Aa ${Math.random().toString(36).slice(2, 6)}`, description: "", color: "#112233" })).id;
    const b = (await upsertBoard(db, { name: `Bb <i>x</i> ${Math.random().toString(36).slice(2, 6)}`, description: "", color: "#aabbcc" })).id;
    await db.prepare("UPDATE columns SET name = 'TODO' WHERE id = ?").bind(`${b}-todo`).run();
    await db.prepare("INSERT INTO columns (id, board_id, name, position) VALUES (?, ?, 'Extra', 9)").bind(`${b}-extra`, b).run();
    const ca = await card(a, "alpha card");
    await card(b, "beta <script>alert(1)</script>");
    const gone = await card(a, "archived one");
    await db.prepare("UPDATE cards SET archived_at = 1 WHERE id = ?").bind(gone.id).run();
    const html = await (await get("/all")).text();
    expect(html).toContain(`data-card="${ca.id}"`);
    expect(html).toContain('style="--b:#112233"');
    expect(html).toContain('style="--b:#aabbcc"');
    expect(html).toContain('class="kc tint"');
    expect(html).not.toContain("archived one");
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;script&gt;alert(1)");
    expect(html).not.toContain("<i>x</i>");
    expect(html).toContain("&lt;i&gt;x&lt;/i&gt;");
    // one Todo column despite "TODO" on board b, and the board-only column is appended
    expect(html.match(/<h2>Todo /g)?.length).toBe(1);
    expect(html).not.toContain("<h2>TODO");
    expect(html).toContain('data-colname="Todo"');
    expect(html).toContain('data-colname="Extra"');
    expect(html.indexOf('data-colname="Done"')).toBeLessThan(html.indexOf('data-colname="Extra"'));
    expect(html).toContain('class="seg"');
    expect(html).toMatch(/for="seg0">Todo <span class="n">\d+<\/span>/);
    // the card links to its own page and carries a board chip
    expect(html).toContain(`href="/c/${ca.id}"`);
    expect(html).toContain('class="where"');
  });
  it("listAll returns unarchived cards of active boards in board then position order", async () => {
    const x = (await upsertBoard(db, { name: "Arch me", description: "" })).id;
    await card(x, "in archived board");
    await db.prepare("UPDATE boards SET archived_at = 1 WHERE id = ?").bind(x).run();
    const all = await listAll(db);
    expect(all.cards.some((c) => c.title === "in archived board")).toBe(false);
    expect(all.boards.some((b) => b.id === x)).toBe(false);
    expect(all.columns.every((c) => all.boards.some((b) => b.id === c.boardId))).toBe(true);
  });
  it("search results are tinted per board", async () => {
    const a = (await upsertBoard(db, { name: "Srch", description: "", color: "#445566" })).id;
    await card(a, "zzuniquetint");
    const html = await (await get("/search?q=zzuniquetint")).text();
    expect(html).toContain('class="kc tint"');
    expect(html).toContain("--b:#445566");
  });
});

describe("/all quick-add", () => {
  it("goes through classify and lands where the AI puts it", async () => {
    const r = await postForm("/all/cards", { title: "buy milk please" }, aiDeps('{"board":"irl","title":"Buy milk","tags":["shop"]}'));
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/all");
    const row = await db.prepare("SELECT id FROM cards WHERE title = 'Buy milk' AND board_id = 'irl' AND source = 'web' ORDER BY created_at DESC LIMIT 1").first<{ id: string }>();
    expect(row).toBeTruthy();
    expect((await getCard(db, row!.id))!.tags).toEqual(["shop"]);
  });
  it("falls to Ideas when the AI fails; blank text is rejected", async () => {
    const r = await postForm("/all/cards", { title: "unclassifiable thing qq" }, aiDeps(null));
    expect(r.status).toBe(303);
    const row = await db.prepare("SELECT board_id FROM cards WHERE title = 'unclassifiable thing qq'").first<{ board_id: string }>();
    expect(row?.board_id).toBe("ideas");
    expect((await postForm("/all/cards", { title: "   " }, aiDeps(null))).status).toBe(400);
  });
});

describe("/ui/move by column name (All view)", () => {
  it("lands in the same-named column of the card's own board, at the top", async () => {
    const b = (await upsertBoard(db, { name: `Mv ${Math.random().toString(36).slice(2, 6)}`, description: "" })).id;
    await card(b, "already doing");
    await db.prepare("UPDATE cards SET column_id = ? WHERE board_id = ?").bind(`${b}-doing`, b).run();
    const c = await card(b, "mover");
    const r = await move({ card: c.id, columnName: "DOING" });
    expect(r.status).toBe(200);
    const after = (await getCard(db, c.id))!;
    expect(after.columnId).toBe(`${b}-doing`);
    expect(after.boardId).toBe(b);
    const top = await db.prepare("SELECT title FROM cards WHERE column_id = ? ORDER BY position LIMIT 1").bind(`${b}-doing`).first<{ title: string }>();
    expect(top?.title).toBe("mover");
  });
  it("404 when the card's board has no such column; 400 when mixed with column/board", async () => {
    const c = await card("ideas", "nocol");
    expect((await move({ card: c.id, columnName: "Nonexistent" })).status).toBe(404);
    expect((await move({ card: c.id, columnName: "Todo", board: "work" })).status).toBe(400);
    expect((await move({ card: c.id, columnName: "Todo", column: "x" })).status).toBe(400);
  });
});
