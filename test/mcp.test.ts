import { describe, expect, it } from "vitest";
import { handleFetch } from "../src/routes";
import { getCard, newId } from "../src/store";
import { testDeps, testEnv } from "./helpers";

const MCP = "test-mcp-token-0123456789";
const API = "test-api-token-0123456789";
const O = "https://board.test";
const aiDeps = (reply: string | null, calls = { n: 0 }) => testDeps({ ai: { run: async () => { calls.n++; return { response: reply }; } } });

let seq = 0;
const post = (body: unknown, opts: { token?: string | null; deps?: ReturnType<typeof testDeps>; raw?: string; env?: any } = {}) => {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const token = opts.token === undefined ? MCP : opts.token;
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return handleFetch(new Request(`${O}/mcp`, { method: "POST", headers, body: opts.raw ?? JSON.stringify(body) }), opts.env ?? testEnv(), opts.deps ?? aiDeps(null));
};
const rpc = async (method: string, params?: unknown, deps?: ReturnType<typeof testDeps>) => (await (await post({ jsonrpc: "2.0", id: ++seq, method, params }, { deps })).json()) as any;
const tool = async (name: string, args: Record<string, unknown> = {}, deps?: ReturnType<typeof testDeps>) => (await rpc("tools/call", { name, arguments: args }, deps)).result;
const out = async (name: string, args: Record<string, unknown> = {}, deps?: ReturnType<typeof testDeps>) => {
  const r = await tool(name, args, deps);
  expect(r.isError, JSON.stringify(r)).toBeFalsy();
  expect(JSON.parse(r.content[0].text)).toEqual(r.structuredContent);
  return r.structuredContent;
};

describe("mcp transport", () => {
  it("auth: missing, wrong, REST token and unset MCP_TOKEN → 401", async () => {
    for (const token of [null, "nope", API]) expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { token })).status).toBe(401);
    const env = { ...testEnv(), MCP_TOKEN: "" };
    expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { token: "", env })).status).toBe(401);
    expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);
  });
  it("GET → 405", async () => {
    const r = await handleFetch(new Request(`${O}/mcp`, { headers: { authorization: `Bearer ${MCP}` } }), testEnv(), testDeps());
    expect(r.status).toBe(405);
  });
  it("initialize negotiates the protocol version", async () => {
    const a = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(a.result.protocolVersion).toBe("2025-06-18");
    expect(a.result.serverInfo.name).toBe("board");
    expect(a.result.capabilities.tools).toBeDefined();
    expect((await rpc("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion).toBe("2025-11-25");
  });
  it("notifications → 202 empty; bad JSON → -32700; unknown method → -32601; ping → {}", async () => {
    const n = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(n.status).toBe(202);
    expect(await n.text()).toBe("");
    const bad = await post(undefined, { raw: "{nope" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error.code).toBe(-32700);
    expect((await rpc("nope/nope")).error.code).toBe(-32601);
    expect((await rpc("ping")).result).toEqual({});
    expect((await rpc("tools/call", { name: "nope" })).error.code).toBe(-32602);
  });
  it("tools/list", async () => {
    const { tools } = (await rpc("tools/list")).result;
    expect(tools.map((t: any) => t.name).sort()).toEqual(
      ["archive_board", "archive_card", "create_board", "create_card", "get_board", "get_card", "list_boards", "list_cards", "update_board", "update_card"]);
    for (const t of tools) { expect(t.inputSchema.type).toBe("object"); expect(t.run).toBeUndefined(); }
  });
});

describe("mcp card tools", () => {
  it("create_card with board_id and status, no AI call", async () => {
    const calls = { n: 0 };
    const t = `Fix bike ${newId()}`;
    const { card } = await out("create_card", { title: t, description: "**chain**", board_id: "irl", status: "doing", tags: ["Bike"] }, aiDeps(null, calls));
    expect(card).toMatchObject({ title: t, description: "**chain**", board_id: "irl", status: "Doing", tags: ["bike"], archived: false });
    expect(calls.n).toBe(0);
    expect((await getCard(testEnv().DB, card.id))!.source).toBe("mcp");
  });
  it("create_card without board_id auto-sorts; explicit title wins", async () => {
    const t = `Write report ${newId()}`;
    const r = await out("create_card", { title: t }, aiDeps('{"board":"work","title":"AI title","tags":["x"]}'));
    expect(r.card).toMatchObject({ board_id: "work", title: t, tags: ["x"] });
    expect(r.auto_sorted).toBe(true);
  });
  it("bad input → isError", async () => {
    expect((await tool("create_card", { title: "x", board_id: "irl", status: "Blocked" })).isError).toBe(true);
    expect((await tool("create_card", {})).isError).toBe(true);
    expect((await tool("create_card", { title: "x", board_id: "zzz" })).isError).toBe(true);
    const nf = await tool("update_card", { card_id: "nope1234", title: "x" });
    expect(nf.isError).toBe(true);
    expect(nf.content[0].text).toContain("not found");
  });
  it("update_card edits fields and records a correction on board moves", async () => {
    const t = `Tap ${newId()}`;
    const { card } = await out("create_card", { title: t, board_id: "ideas" });
    const u = (await out("update_card", { card_id: card.id, title: `${t}!`, description: "new", status: "done", tags: ["a", "b"] })).card;
    expect(u).toMatchObject({ title: `${t}!`, description: "new", status: "Done", tags: ["a", "b"], board_id: "ideas" });
    const m = (await out("update_card", { card_id: card.id, board_id: "personal" })).card;
    expect(m.board_id).toBe("personal");
    const row = await testEnv().DB.prepare("SELECT to_board FROM corrections WHERE text LIKE ? ORDER BY id DESC").bind(`${t}!%`).first<{ to_board: string }>();
    expect(row?.to_board).toBe("personal");
  });
  it("archive_card hides from list_cards unless include_archived; restore works", async () => {
    const t = `Arch ${newId()}`;
    const { card } = await out("create_card", { title: t, board_id: "irl" });
    expect((await out("archive_card", { card_id: card.id })).card.archived).toBe(true);
    expect((await out("list_cards", { query: t })).cards).toHaveLength(0);
    expect((await out("list_cards", { query: t, include_archived: true })).cards.map((c: any) => c.id)).toEqual([card.id]);
    expect((await out("archive_card", { card_id: card.id, archived: false })).card.archived).toBe(false);
    expect((await out("list_cards", { query: t })).cards).toHaveLength(1);
  });
  it("list_cards filters; get_card and get_board", async () => {
    const t = `Filter ${newId()}`;
    const { card } = await out("create_card", { title: t, description: "full text", board_id: "work", status: "Doing" });
    expect((await out("list_cards", { query: t, board_id: "work", status: "doing" })).cards).toHaveLength(1);
    expect((await out("list_cards", { query: t, status: "Todo" })).cards).toHaveLength(0);
    expect((await out("list_cards", { query: t, board_id: "irl" })).cards).toHaveLength(0);
    expect((await tool("list_cards", { limit: 0 })).isError).toBe(true);
    expect((await out("get_card", { card_id: card.id })).card.description).toBe("full text");
    const b = await out("get_board", { board_id: "work" });
    expect(b.statuses.map((s: any) => s.status)).toEqual(["Todo", "Doing", "Done"]);
    expect(b.statuses[1].cards.some((c: any) => c.id === card.id)).toBe(true);
    expect((await tool("get_board", { board_id: "nope" })).isError).toBe(true);
  });
});

describe("mcp board tools", () => {
  it("create, duplicate, update, archive, restore", async () => {
    const name = `Proj ${newId()}`;
    const { board } = await out("create_board", { name, description: "things", color: "#336699" });
    expect(board.id.length).toBeLessThanOrEqual(8);
    const listed = (await out("list_boards")).boards.find((b: any) => b.id === board.id);
    expect(listed).toMatchObject({ name, description: "things", statuses: ["Todo", "Doing", "Done"] });
    expect((await tool("create_board", { name: name.toUpperCase() })).isError).toBe(true);
    expect((await tool("create_board", { name: "x", color: "red" })).isError).toBe(true);
    expect((await out("update_board", { board_id: board.id, description: "other" })).board).toMatchObject({ name, description: "other" });
    expect((await out("archive_board", { board_id: board.id })).board.archived).toBe(true);
    expect((await out("list_boards")).boards.some((b: any) => b.id === board.id)).toBe(false);
    expect((await tool("create_card", { title: "x", board_id: board.id })).isError).toBe(true);
    expect((await out("archive_board", { board_id: board.id, archived: false })).board.archived).toBe(false);
    expect((await tool("archive_board", { board_id: "ideas" })).isError).toBe(true);
    expect((await tool("archive_board", { board_id: "nope" })).isError).toBe(true);
  });
});

describe("REST additions", () => {
  const call = (method: string, path: string, body?: unknown, deps = aiDeps(null)) =>
    handleFetch(new Request(O + path, { method, headers: { authorization: `Bearer ${API}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), testEnv(), deps);
  it("cards: placed create, list, get, patch text fields", async () => {
    const calls = { n: 0 };
    const t = `Rest ${newId()}`;
    const c = await call("POST", "/api/cards", { text: t, board_id: "irl", column: "doing" }, aiDeps(null, calls));
    expect(c.status).toBe(201);
    const { card }: any = await c.json();
    expect(card).toMatchObject({ board_id: "irl", column: "Doing", title: t });
    expect(calls.n).toBe(0);
    const l: any = await (await call("GET", `/api/cards?board_id=irl&q=${encodeURIComponent(t)}`)).json();
    expect(l.cards.map((x: any) => x.id)).toEqual([card.id]);
    expect(((await (await call("GET", `/api/cards/${card.id}`)).json()) as any).card.id).toBe(card.id);
    const p: any = await (await call("PATCH", `/api/cards/${card.id}`, { title: "T2", body: "B2", tags: ["z"] })).json();
    expect(p.card).toMatchObject({ title: "T2", body: "B2", tags: ["z"] });
  });
  it("boards: create, patch, ideas can't archive", async () => {
    const r = await call("POST", "/api/boards", { name: `Rb ${newId()}` });
    expect(r.status).toBe(201);
    const { board }: any = await r.json();
    const p = await call("PATCH", `/api/boards/${board.id}`, { description: "d" });
    expect(p.status).toBe(200);
    expect(((await p.json()) as any).board.description).toBe("d");
    expect((await call("PATCH", "/api/boards/ideas", { archived: true })).status).toBe(400);
    expect((await call("PATCH", "/api/boards/nope", { name: "x" })).status).toBe(404);
  });
});
