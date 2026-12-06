import { describe, expect, it } from "vitest";
import { hmac } from "../src/lib/crypto";
import { handleFetch } from "../src/routes";
import { createCard, getCard, listBoards } from "../src/store";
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

async function get(path: string, signedIn = true): Promise<Response> {
  const headers: Record<string, string> = signedIn ? { cookie: (await auth()).cookie } : {};
  return handleFetch(new Request(O + path, { headers }), env, testDeps());
}

/** POST a form. `csrf: true` adds the right token; a string sends that token; omit for none. */
async function post(path: string, fields: Record<string, string>, opts: { csrf?: true | string; signedIn?: boolean } = {}): Promise<Response> {
  const a = await auth();
  const form = new URLSearchParams(fields);
  if (opts.csrf === true) form.set("csrf", a.csrf);
  else if (typeof opts.csrf === "string") form.set("csrf", opts.csrf);
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (opts.signedIn !== false) headers.cookie = a.cookie;
  return handleFetch(new Request(O + path, { method: "POST", headers, body: form }), env, testDeps());
}

const card = (boardId: string, title: string, body = "", tags: string[] = []) =>
  createCard(db, { boardId, title, body, tags, source: "test", now: NOW }).then((r) => r.card);

/** The HTML of the element carrying `attr`, up to the next sibling of the same kind (rough slice for assertions). */
function slice(html: string, start: string, end: string): string {
  const i = html.indexOf(start);
  if (i < 0) return "";
  const j = html.indexOf(end, i + start.length);
  return html.slice(i, j < 0 ? undefined : j);
}

describe("pages: access", () => {
  it("anonymous → /login", async () => {
    for (const p of ["/b/ideas", "/c/whatever", "/search?q=x", "/boards"]) {
      const r = await get(p, false);
      expect(r.status, p).toBe(302);
      expect(r.headers.get("location"), p).toBe("/login");
    }
    for (const p of ["/b/ideas/cards", "/c/whatever", "/boards"]) {
      const r = await post(p, { title: "x" }, { csrf: true, signedIn: false });
      expect(r.status, p).toBe(302);
      expect(r.headers.get("location"), p).toBe("/login");
    }
  });

  it("POST without csrf → 403", async () => {
    const c = await card("ideas", "csrf target");
    const cases: [string, Record<string, string>][] = [
      ["/b/work/cards", { title: "should not exist csrf" }],
      [`/c/${c.id}`, { title: "hijacked", body: "", tags: "", board_id: "ideas", column: "Todo" }],
      ["/boards", { op: "add", name: "Evil", description: "" }],
    ];
    for (const [p, f] of cases) {
      expect((await post(p, f)).status, p).toBe(403);
      expect((await post(p, f, { csrf: "wrong" })).status, p).toBe(403);
    }
    expect((await getCard(db, c.id))!.title).toBe("csrf target");
    expect((await listBoards(db)).some((b) => b.name === "Evil")).toBe(false);
    const hit = await db.prepare("SELECT COUNT(*) AS n FROM cards WHERE title = ?").bind("should not exist csrf").first<{ n: number }>();
    expect(hit!.n).toBe(0);
  });
});

describe("board page", () => {
  it("board page lists columns and cards in order", async () => {
    const older = await card("personal", "Order older card");
    const newer = await card("personal", "Order newer card", "first body line\nsecond line", ["deep", "work"]);
    const r = await get("/b/personal");
    expect(r.status).toBe(200);
    const html = await r.text();
    const todo = html.indexOf('data-column="personal-todo"');
    const doing = html.indexOf('data-column="personal-doing"');
    const done = html.indexOf('data-column="personal-done"');
    expect(todo).toBeGreaterThan(-1);
    expect(doing).toBeGreaterThan(todo);
    expect(done).toBeGreaterThan(doing);
    for (const name of ["Todo", "Doing", "Done"]) expect(html).toContain(name);
    const iNew = html.indexOf(`data-card="${newer.id}"`);
    const iOld = html.indexOf(`data-card="${older.id}"`);
    expect(iNew).toBeGreaterThan(todo);
    expect(iOld).toBeGreaterThan(iNew);
    expect(iOld).toBeLessThan(doing);
    // card shows title, first body line, tags; links to the card page
    const el = slice(html, `data-card="${newer.id}"`, "</li>");
    expect(el).toContain("Order newer card");
    expect(el).toContain("first body line");
    expect(el).not.toContain("second line");
    expect(el).toContain("deep");
    expect(el).toContain(`/c/${newer.id}`);
    // tabs for every board, quick-add form with csrf, search field
    for (const b of await listBoards(db)) expect(html).toContain(`href="/b/${b.id}"`);
    expect(html).toContain('action="/b/personal/cards"');
    expect(html).toContain(`name="csrf" value="${(await auth()).csrf}"`);
    expect(html).toContain('action="/search"');
  });

  it("a card title with <img onerror> renders escaped", async () => {
    const evil = `<img src=x onerror=alert(1)>`;
    await card("irl", evil, `${evil} body`, [`<b>t</b>`]);
    const html = await (await get("/b/irl")).text();
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>t</b>");
  });

  it("unknown or archived board → 404 with a link to Ideas", async () => {
    const r = await get("/b/nope");
    expect(r.status).toBe(404);
    expect(await r.text()).toContain('href="/b/ideas"');
  });

  it("quick-add on /b/work puts the card in work Todo", async () => {
    await card("work", "Already in work todo");
    const r = await post("/b/work/cards", { title: "  Quick add on work  " }, { csrf: true });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/b/work");
    const row = await db.prepare("SELECT id FROM cards WHERE title = ?").bind("Quick add on work").first<{ id: string }>();
    const c = (await getCard(db, row!.id))!;
    expect(c.boardId).toBe("work");
    expect(c.columnId).toBe("work-todo");
    expect(c.source).toBe("web");
    const top = await db.prepare("SELECT id FROM cards WHERE column_id = 'work-todo' AND archived_at IS NULL ORDER BY position LIMIT 1").first<{ id: string }>();
    expect(top!.id).toBe(c.id);
    // multi-line text: first line is the title, the rest the body
    await post("/b/work/cards", { title: "Multi line title\nmore detail here\nand here" }, { csrf: true });
    const m = await db.prepare("SELECT title, body FROM cards WHERE title = ?").bind("Multi line title").first<{ title: string; body: string }>();
    expect(m!.body).toBe("more detail here\nand here");
    // blank → 400, unknown board → 404
    expect((await post("/b/work/cards", { title: "   " }, { csrf: true })).status).toBe(400);
    expect((await post("/b/nope/cards", { title: "x" }, { csrf: true })).status).toBe(404);
  });
});

describe("card page", () => {
  it("card page renders markdown body and a Move to… select with every board and column", async () => {
    const c = await card("ideas", "Markdown card", "**bold** and [link](https://example.com)\n\n- item one", ["x"]);
    const r = await get(`/c/${c.id}`);
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain('<a href="https://example.com"');
    expect(html).toContain("<li>item one</li>");
    expect(html).toContain("Move to");
    const boardSel = slice(html, 'name="board_id"', "</select>");
    for (const b of await listBoards(db)) expect(boardSel).toContain(`<option value="${b.id}"`);
    expect(boardSel).toContain('<option value="ideas" selected');
    const colSel = slice(html, 'name="column"', "</select>");
    for (const col of ["Todo", "Doing", "Done"]) expect(colSel).toContain(`<option value="${col}"`);
    expect(colSel).toContain('<option value="Todo" selected');
    expect(html).toContain('name="archive"');
  });

  it("archived or unknown card → 404", async () => {
    expect((await get("/c/doesnotexist")).status).toBe(404);
    const c = await card("ideas", "to archive via page");
    const r = await post(`/c/${c.id}`, { archive: "1", title: c.title, body: "", tags: "", board_id: "ideas", column: "Todo" }, { csrf: true });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/b/ideas");
    expect((await getCard(db, c.id))!.archivedAt).not.toBeNull();
    expect((await get(`/c/${c.id}`)).status).toBe(404);
  });

  it("editing board_id on the card page records a correction", async () => {
    const c = await card("ideas", "Fix the bike chain", "needs oil");
    const r = await post(`/c/${c.id}`, { title: " Fix the bike chain ", body: "needs oil and a new link", tags: " Bike, ,Repair ,a,b,c,d,e", board_id: "irl", column: "Doing" }, { csrf: true });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`/c/${c.id}`);
    const after = (await getCard(db, c.id))!;
    expect(after.boardId).toBe("irl");
    expect(after.column).toBe("Doing");
    expect(after.body).toBe("needs oil and a new link");
    expect(after.tags).toEqual(["bike", "repair", "a", "b", "c"]);
    const corr = await db.prepare("SELECT text, from_board, to_board FROM corrections WHERE text LIKE 'Fix the bike chain%'").all<{ text: string; from_board: string; to_board: string }>();
    expect(corr.results).toEqual([{ text: "Fix the bike chain\nneeds oil and a new link", from_board: "ideas", to_board: "irl" }]);
    // same board, new column: no further correction
    await post(`/c/${c.id}`, { title: "Fix the bike chain", body: "", tags: "", board_id: "irl", column: "Done" }, { csrf: true });
    expect((await getCard(db, c.id))!.column).toBe("Done");
    const n = await db.prepare("SELECT COUNT(*) AS n FROM corrections WHERE text LIKE 'Fix the bike chain%'").first<{ n: number }>();
    expect(n!.n).toBe(1);
    // unknown column → 400 with the message
    const bad = await post(`/c/${c.id}`, { title: "Fix the bike chain", body: "", tags: "", board_id: "irl", column: "Nope" }, { csrf: true });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("unknown column: Nope");
    // blank title → 400
    expect((await post(`/c/${c.id}`, { title: " ", body: "", tags: "", board_id: "irl", column: "Done" }, { csrf: true })).status).toBe(400);
  });
});

describe("search page", () => {
  it("search page shows matches with their board", async () => {
    const c = await card("irl", "Find the zebracorn", "somewhere");
    const r = await get("/search?q=zebracorn");
    expect(r.status).toBe(200);
    const html = await r.text();
    const el = slice(html, `data-card="${c.id}"`, "</li>");
    expect(el).toContain("Find the zebracorn");
    expect(el).toContain("IRL Todos");
    expect(el).toContain(`/c/${c.id}`);
    expect(html).toContain('value="zebracorn"');
    const none = await (await get("/search?q=%3Cscript%3Enomatch")).text();
    expect(none).toContain("&lt;script&gt;nomatch");
    expect(none).not.toContain("<script>nomatch");
  });
});

describe("boards page", () => {
  it("boards page can add a board with a description; ideas has no archive button", async () => {
    const r = await post("/boards", { op: "add", name: "Reading list", description: "Books <b>to</b> read" }, { csrf: true });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/boards");
    const added = (await listBoards(db)).find((b) => b.name === "Reading list")!;
    expect(added.description).toBe("Books <b>to</b> read");
    expect((await get(`/b/${added.id}`)).status).toBe(200);

    const html = await (await get("/boards")).text();
    expect(html).toContain("Reading list");
    expect(html).toContain("Books &lt;b&gt;to&lt;/b&gt; read");
    expect(html).toContain("The AI reads this to decide what goes here.");
    const ideas = slice(html, 'data-board="ideas"', "</li>");
    const personal = slice(html, 'data-board="personal"', "</li>");
    expect(ideas).not.toBe("");
    expect(ideas).not.toContain('value="archive"');
    expect(personal).toContain('value="archive"');
    expect(html).toContain('<textarea name="description"');
  });

  it("a board added with a long name gets an id of at most 8 [a-z0-9] characters", async () => {
    const name = "Long-Term Household Maintenance & Repairs";
    expect((await post("/boards", { op: "add", name, description: "" }, { csrf: true })).status).toBe(303);
    const b = (await listBoards(db)).find((x) => x.name === name)!;
    expect(b.id).toMatch(/^[a-z0-9]{1,8}$/);
  });

  it("boards page renames, reorders and archives", async () => {
    const b = await post("/boards", { op: "add", name: "Temp board", description: "" }, { csrf: true });
    expect(b.status).toBe(303);
    const id = (await listBoards(db)).find((x) => x.name === "Temp board")!.id;
    await post("/boards", { op: "save", id, name: "Temp renamed", description: "now described" }, { csrf: true });
    const t = (await listBoards(db)).find((x) => x.id === id)!;
    expect([t.name, t.description]).toEqual(["Temp renamed", "now described"]);

    const before = (await listBoards(db)).map((x) => x.id);
    await post("/boards", { op: "up", id }, { csrf: true });
    const after = (await listBoards(db)).map((x) => x.id);
    const i = before.indexOf(id);
    expect(after.indexOf(id)).toBe(i - 1);
    await post("/boards", { op: "down", id }, { csrf: true });
    expect((await listBoards(db)).map((x) => x.id)).toEqual(before);

    expect((await post("/boards", { op: "archive", id: "ideas" }, { csrf: true })).status).toBe(400);
    expect((await post("/boards", { op: "save", id: "ghost", name: "Ghost", description: "" }, { csrf: true })).status).toBe(404);
    expect((await post("/boards", { op: "add", name: "  ", description: "" }, { csrf: true })).status).toBe(400);
    await post("/boards", { op: "archive", id }, { csrf: true });
    expect((await listBoards(db)).some((x) => x.id === id)).toBe(false);
    expect((await get(`/b/${id}`)).status).toBe(404);
  });
});
