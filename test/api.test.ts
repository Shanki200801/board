import { describe, expect, it } from "vitest";
import { handleFetch } from "../src/routes";
import { createCard, getCard } from "../src/store";
import { testDeps, testEnv } from "./helpers";

const TOKEN = "test-api-token-0123456789";
const O = "https://board.test";
// Fake Ai goes through the Workers AI binding shape that makeAi expects.
const bindingDeps = (reply: string | null, calls: { n: number } = { n: 0 }) =>
  testDeps({ ai: { run: async () => { calls.n++; return { response: reply }; } } });

const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }, deps = bindingDeps(null), raw?: string) =>
  handleFetch(new Request(O + path, { method, headers: { ...headers, ...(body !== undefined || raw !== undefined ? { "content-type": "application/json" } : {}) }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), testEnv(), deps);

const irl = '{"board":"irl","title":"Buy milk","body":"2 litres","tags":["shopping"]}';

describe("api auth", () => {
  it("no or wrong bearer → 401; right bearer works", async () => {
    for (const h of [{} as Record<string, string>, { authorization: "Bearer nope" }, { authorization: `Basic ${TOKEN}` }, { authorization: TOKEN }]) {
      const r = await call("GET", "/api/boards", undefined, h);
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ error: "unauthorized" });
    }
    expect((await call("GET", "/api/nope", undefined, {})).status).toBe(401);
    expect((await call("GET", "/api/nope")).status).toBe(404);
    expect((await call("GET", "/api/boards")).status).toBe(200);
  });
  it("unset token → 401 even with a bearer", async () => {
    const env = { ...testEnv(), BOARD_API_TOKEN: "" };
    const r = await handleFetch(new Request(O + "/api/boards", { headers: { authorization: "Bearer " } }), env, testDeps());
    expect(r.status).toBe(401);
  });
});

describe("POST /api/cards", () => {
  it("classifies and returns 201 {card, sorted}", async () => {
    const r = await call("POST", "/api/cards", { text: "buy milk", source: "daybot" }, undefined, bindingDeps(irl));
    expect(r.status).toBe(201);
    const j: any = await r.json();
    expect(j.sorted).toBe(true);
    expect(j.card).toMatchObject({ board_id: "irl", column: "Todo", title: "Buy milk", body: "buy milk", tags: ["shopping"] });
    expect(j.card.board).toBe("IRL Todos");
    expect(j.card.url).toBe(`${O}/c/${j.card.id}`);
    expect((await getCard(testEnv().DB, j.card.id))!.source).toBe("daybot");
  });
  it("AI failure → default board, sorted=false", async () => {
    const r = await call("POST", "/api/cards", { text: "hmm" }, undefined, bindingDeps(null));
    const j: any = await r.json();
    expect(r.status).toBe(201);
    expect(j.sorted).toBe(false);
    expect(j.card.board_id).toBe("ideas");
  });
  it("a 600-char single-line note keeps its full text as the body", async () => {
    const note = "note ".repeat(120).trim() + " end";
    expect(note.length).toBeGreaterThanOrEqual(600);
    const truncated = '{"board":"ideas","title":"Notes","tags":["a","b"';
    for (const reply of [truncated, '{"board":"work","title":"Notes","tags":[]}']) {
      const r = await call("POST", "/api/cards", { text: note }, undefined, bindingDeps(reply));
      expect(r.status).toBe(201);
      const j: any = await r.json();
      expect(j.card.body).toBe(note);
      expect(j.card.title.length).toBeLessThanOrEqual(80);
    }
  });
  it("same external_id twice → 201 then 200, one card, no second AI call", async () => {
    const calls = { n: 0 };
    const d = bindingDeps(irl, calls);
    const a = await call("POST", "/api/cards", { text: "buy milk", external_id: "tg-1" }, undefined, d);
    const b = await call("POST", "/api/cards", { text: "buy milk", external_id: "tg-1" }, undefined, d);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    const [ja, jb]: any[] = [await a.json(), await b.json()];
    expect(jb.card.id).toBe(ja.card.id);
    expect(jb.sorted).toBe(true);
    expect(calls.n).toBe(1);
  });
  it("bad bodies → 400/413", async () => {
    const bad: unknown[] = [{}, { text: 5 }, { text: "" }, { text: "  \n " }, { text: "x".repeat(4001) }, { text: "a", source: "Bad!" }, { text: "a", source: 3 }, { text: "a", external_id: "" }, { text: "a", external_id: "x".repeat(101) }, { text: "a", external_id: 1 }, [], null];
    for (const b of bad) {
      const r = await call("POST", "/api/cards", b);
      expect(r.status, JSON.stringify(b)?.slice(0, 40)).toBe(400);
      expect(typeof ((await r.json()) as any).error).toBe("string");
    }
    expect((await call("POST", "/api/cards", undefined, undefined, undefined, "not json")).status).toBe(400);
    expect((await call("POST", "/api/cards", { text: "x".repeat(4000) }, undefined, bindingDeps(null))).status).toBe(201);
    expect((await call("POST", "/api/cards", { text: "a", pad: "x".repeat(17000) })).status).toBe(413);
  });
  it("wrong method → 405", async () => {
    expect((await call("DELETE", "/api/cards")).status).toBe(405);
    expect((await call("DELETE", "/api/boards")).status).toBe(405);
    expect((await call("GET", "/api/digest", undefined)).status).toBe(200);
    expect((await call("POST", "/api/digest", {})).status).toBe(405);
    expect((await call("DELETE", "/api/cards/abc")).status).toBe(405);
    expect((await call("GET", "/api/cards/abc")).status).toBe(404);
  });
});

describe("PATCH /api/cards/:id", () => {
  const mk = async (title: string, body = "") =>
    (await createCard(testEnv().DB, { boardId: "ideas", title, body, source: "t", now: new Date() })).card;

  it("board_id records a correction; archived:true hides it from digest", async () => {
    const c = await mk("Fix tap", "kitchen");
    const r = await call("PATCH", `/api/cards/${c.id}`, { board_id: "irl" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).card).toMatchObject({ id: c.id, board_id: "irl", column: "Todo" });
    const row = await testEnv().DB.prepare("SELECT text, from_board, to_board FROM corrections ORDER BY id DESC LIMIT 1").first<any>();
    expect(row).toEqual({ text: "Fix tap\nkitchen", from_board: "ideas", to_board: "irl" });
    // same board again → no new correction
    const n1 = (await testEnv().DB.prepare("SELECT COUNT(*) AS n FROM corrections").first<any>()).n;
    await call("PATCH", `/api/cards/${c.id}`, { board_id: "irl" });
    expect((await testEnv().DB.prepare("SELECT COUNT(*) AS n FROM corrections").first<any>()).n).toBe(n1);

    await call("PATCH", `/api/cards/${c.id}`, { column: "doing" });
    const has = async () => ((await (await call("GET", "/api/digest")).json()) as any).doing.some((x: any) => x.id === c.id);
    expect(await has()).toBe(true);
    const a = await call("PATCH", `/api/cards/${c.id}`, { archived: true });
    expect(a.status).toBe(200);
    expect(await has()).toBe(false);
  });
  it("column:'doing' moves to Doing; unknown card → 404", async () => {
    const c = await mk("Move me");
    const r = await call("PATCH", `/api/cards/${c.id}`, { column: "doing" });
    expect(((await r.json()) as any).card.column).toBe("Doing");
    const nf = await call("PATCH", "/api/cards/zzzzzzzz", { column: "doing" });
    expect(nf.status).toBe(404);
    expect(await nf.json()).toEqual({ error: expect.any(String) });
  });
  it("invalid patches → 400", async () => {
    const c = await mk("Bad patch");
    for (const b of [{}, { board_id: 1 }, { column: 1 }, { archived: "yes" }, { board_id: "nope" }, { column: "limbo" }, []]) {
      const r = await call("PATCH", `/api/cards/${c.id}`, b);
      expect(r.status, JSON.stringify(b)).toBe(400);
    }
    expect((await call("PATCH", `/api/cards/${c.id}`, undefined, undefined, undefined, "{")).status).toBe(400);
  });
});

describe("GET /api/boards and /api/digest", () => {
  it("shapes", async () => {
    const b: any = await (await call("GET", "/api/boards")).json();
    expect(b.boards.length).toBeGreaterThan(0);
    expect(Object.keys(b.boards[0]).sort()).toEqual(["color", "columns", "description", "id", "name"]);
    const c = (await createCard(testEnv().DB, { boardId: "irl", title: "Digest me", source: "t", now: new Date() })).card;
    await call("PATCH", `/api/cards/${c.id}`, { column: "doing" });
    const d: any = await (await call("GET", "/api/digest")).json();
    expect(d.doing.length).toBeLessThanOrEqual(10);
    const mine = d.doing.find((x: any) => x.id === c.id);
    expect(Object.keys(mine).sort()).toEqual(["archived", "board", "board_id", "body", "column", "created_at", "id", "tags", "title", "updated_at", "url"]);
    expect(mine.url).toBe(`${O}/c/${c.id}`);
    expect(Array.isArray(d.todo)).toBe(true);
    for (const t of d.todo) expect(Object.keys(t).sort()).toEqual(["board", "count"]);
  });
});
