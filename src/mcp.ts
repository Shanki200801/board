// Model Context Protocol endpoint (stateless Streamable HTTP): POST /mcp takes one JSON-RPC message and answers
// with plain JSON. No sessions, no SSE stream: every tool call is a single D1 round-trip anyway.
// Auth: `Authorization: Bearer <MCP_TOKEN>`, a secret separate from daybot's BOARD_API_TOKEN.
import { readJson } from "./api";
import type { Deps, Env } from "./env";
import { safeEqual } from "./lib/crypto";
import {
  cardView, createBoardOp, createCardOp, MAX_TEXT, OpError, optBool, optString, optTags, updateBoardOp, updateCardOp,
  validBoardDescription, validBoardName, validColor,
} from "./ops";
import type { ApiCard } from "./ops";
import { getBoard, getCard, listBoards, listCards, listColumns } from "./store";

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "board", title: "Board (personal kanban)", version: "0.2.0" };
const INSTRUCTIONS =
  "Personal kanban. Boards each have the statuses Todo, Doing and Done (case-insensitive). " +
  "A card's description is Markdown. Call list_boards first to learn board ids; omit board_id on create_card to let the AI pick the board. " +
  "Archive only when the user asks: archived cards and boards are hidden but recoverable.";

type Args = Record<string, unknown>;
interface Ctx { env: Env; deps: Deps; origin: string }
interface Tool {
  name: string; title: string; description: string; inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
  run: (a: Args, c: Ctx) => Promise<unknown>;
}

const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: "string", description, ...extra });
const STATUS = str("Status column: Todo, Doing or Done (case-insensitive).");
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

const views = async (c: Ctx) => cardView(c.env.DB, c.origin);
/** MCP shows `description`/`status` where the REST API says `body`/`column`. */
const forAgent = (c: ApiCard) => ({
  id: c.id, title: c.title, description: c.body, status: c.column, board_id: c.board_id, board: c.board,
  tags: c.tags, archived: c.archived, url: c.url, created_at: c.created_at, updated_at: c.updated_at,
});
const brief = (c: ApiCard) => ({ id: c.id, title: c.title, status: c.column, board_id: c.board_id, tags: c.tags, archived: c.archived, updated_at: c.updated_at });

const cardId = (a: Args) => {
  const id = optString(a.card_id, "card_id", 16);
  if (!id) throw new OpError(400, "card_id is required");
  return id;
};
const boardId = (a: Args) => {
  const id = optString(a.board_id, "board_id", 8);
  if (!id) throw new OpError(400, "board_id is required");
  return id;
};
const cardPatch = (a: Args) => ({
  title: optString(a.title, "title", 200),
  body: optString(a.description, "description", MAX_TEXT, { blank: true }),
  tags: optTags(a.tags),
  boardId: optString(a.board_id, "board_id", 8),
  column: optString(a.status, "status", 40),
});

const TOOLS: Tool[] = [
  {
    name: "list_boards", title: "List boards",
    description: "List active boards with their id, name, description (what belongs on it), color and status columns.",
    inputSchema: obj({}), annotations: { readOnlyHint: true },
    run: async (_a, c) => ({
      boards: await Promise.all((await listBoards(c.env.DB)).map(async (b) => ({
        id: b.id, name: b.name, description: b.description, color: b.color, statuses: (await listColumns(c.env.DB, b.id)).map((x) => x.name),
      }))),
    }),
  },
  {
    name: "get_board", title: "Get a board",
    description: "Get one board with its cards grouped by status (titles only; use get_card for a full description).",
    inputSchema: obj({ board_id: str("Board id from list_boards.") }, ["board_id"]), annotations: { readOnlyHint: true },
    run: async (a, c) => {
      const b = await getBoard(c.env.DB, boardId(a));
      if (!b) throw new OpError(404, `unknown or archived board: ${a.board_id}`);
      const view = await views(c);
      return {
        id: b.board.id, name: b.board.name, description: b.board.description, color: b.board.color,
        statuses: b.columns.map((col) => ({ status: col.name, cards: col.cards.map((x) => brief(view(x))) })),
      };
    },
  },
  {
    name: "create_board", title: "Create a board",
    description: "Create a board with Todo, Doing and Done columns. The description tells the AI sorter what belongs on it, so make it specific.",
    inputSchema: obj({ name: str("Board name, at most 60 characters."), description: str("What belongs on this board."), color: str("Optional tint, #rrggbb.") }, ["name"]),
    run: async (a, c) => {
      const name = validBoardName(a.name);
      if (!name) throw new OpError(400, "name is required");
      const b = await createBoardOp(c.env, { name, description: validBoardDescription(a.description), color: validColor(a.color) });
      return { board: { id: b.id, name: b.name, description: b.description, color: b.color } };
    },
  },
  {
    name: "update_board", title: "Update a board",
    description: "Rename a board or change its description or color. Only the fields given change.",
    inputSchema: obj({ board_id: str("Board id."), name: str("New name."), description: str("New description."), color: str("#rrggbb, or empty to clear.") }, ["board_id"]),
    annotations: { idempotentHint: true },
    run: async (a, c) => ({ board: await updateBoardOp(c.env, boardId(a), { name: validBoardName(a.name), description: validBoardDescription(a.description), color: validColor(a.color) }) }),
  },
  {
    name: "archive_board", title: "Archive or restore a board",
    description: "Archive a board (hides it and its cards; the default 'ideas' board can't be archived), or restore it with archived=false. Only when the user asks.",
    inputSchema: obj({ board_id: str("Board id."), archived: { type: "boolean", description: "false restores an archived board. Default true.", default: true } }, ["board_id"]),
    annotations: { destructiveHint: true, idempotentHint: true },
    run: async (a, c) => ({ board: await updateBoardOp(c.env, boardId(a), { archived: optBool(a.archived, "archived") ?? true }) }),
  },
  {
    name: "list_cards", title: "List or search cards",
    description: "List cards, newest-updated first. Filter by board, status, and text in the title or description. Archived cards only with include_archived.",
    inputSchema: obj({
      board_id: str("Only this board."), status: STATUS, query: str("Text to find in title or description."),
      include_archived: { type: "boolean", description: "Include archived cards. Default false." },
      limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 50." },
    }),
    annotations: { readOnlyHint: true },
    run: async (a, c) => {
      const limit = a.limit === undefined ? 50 : Number(a.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new OpError(400, "limit must be an integer from 1 to 200");
      const cards = await listCards(c.env.DB, {
        boardId: optString(a.board_id, "board_id", 8), column: optString(a.status, "status", 40), query: optString(a.query, "query", 200),
        includeArchived: optBool(a.include_archived, "include_archived"), limit,
      });
      const view = await views(c);
      return { cards: cards.map((x) => brief(view(x))) };
    },
  },
  {
    name: "get_card", title: "Get a card",
    description: "Get one card in full, including its Markdown description.",
    inputSchema: obj({ card_id: str("Card id (8 characters).") }, ["card_id"]), annotations: { readOnlyHint: true },
    run: async (a, c) => {
      const card = await getCard(c.env.DB, cardId(a));
      if (!card) throw new OpError(404, `card not found: ${a.card_id}`);
      return { card: forAgent((await views(c))(card)) };
    },
  },
  {
    name: "create_card", title: "Create a card",
    description: "Add a card. Give board_id to place it exactly; omit it and the AI sorter picks the board from the title and description. New cards land at the top of the status column (Todo by default).",
    inputSchema: obj({
      title: str("Short title, at most 200 characters."), description: str("Optional Markdown description."),
      board_id: str("Board id from list_boards. Omit to auto-sort."), status: STATUS,
      tags: { type: "array", items: { type: "string" }, description: "Optional lowercase tags." },
    }, ["title"]),
    run: async (a, c) => {
      const p = cardPatch(a);
      if (!p.title) throw new OpError(400, "title is required");
      const r = await createCardOp(c.env, c.deps, { title: p.title, body: p.body, tags: p.tags, boardId: p.boardId, column: p.column, source: "mcp" });
      return { card: forAgent((await views(c))(r.card)), auto_sorted: a.board_id === undefined ? r.sorted : undefined };
    },
  },
  {
    name: "update_card", title: "Update a card",
    description: "Change a card's title, description (replaces it whole), tags (replaces them), status, or board. Only the fields given change. Moving it to another board teaches the AI sorter.",
    inputSchema: obj({
      card_id: str("Card id."), title: str("New title."), description: str("New Markdown description; replaces the old one."),
      status: STATUS, board_id: str("Move to this board."), tags: { type: "array", items: { type: "string" }, description: "Replaces all tags." },
    }, ["card_id"]),
    annotations: { idempotentHint: true },
    run: async (a, c) => ({ card: forAgent((await views(c))(await updateCardOp(c.env, c.deps, cardId(a), cardPatch(a)))) }),
  },
  {
    name: "archive_card", title: "Archive or restore a card",
    description: "Archive a card (hidden from boards, recoverable), or restore it with archived=false. Prefer status Done for finished work; archive only when the user asks.",
    inputSchema: obj({ card_id: str("Card id."), archived: { type: "boolean", description: "false restores the card. Default true.", default: true } }, ["card_id"]),
    annotations: { destructiveHint: true, idempotentHint: true },
    run: async (a, c) => ({ card: forAgent((await views(c))(await updateCardOp(c.env, c.deps, cardId(a), { archived: optBool(a.archived, "archived") ?? true }))) }),
  },
];

const TOOL_LIST = TOOLS.map(({ run: _run, ...t }) => t);

type Id = string | number | null;
const rpc = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (id: Id, result: unknown) => rpc({ jsonrpc: "2.0", id, result });
const err = (id: Id, code: number, message: string, status = 200) => rpc({ jsonrpc: "2.0", id, error: { code, message } }, status);

function authorized(req: Request, env: Env): boolean {
  const token = env.MCP_TOKEN;
  if (!token) return false;
  const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "");
  return !!m && safeEqual(m[1], token);
}

export async function handleMcp(req: Request, env: Env, deps: Deps): Promise<Response> {
  if (!authorized(req, env)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json", "www-authenticate": "Bearer" } });
  }
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });

  let msg: unknown;
  try {
    msg = await readJson(req);
  } catch (e) {
    return e instanceof OpError && e.status === 413 ? err(null, -32600, "body too large", 413) : err(null, -32700, "parse error", 400);
  }
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return err(null, -32600, "expected one JSON-RPC message", 400);
  const m = msg as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  // Notifications and client responses carry no reply.
  if (m.id === undefined || m.method === undefined) return new Response(null, { status: 202 });
  const id = typeof m.id === "string" || typeof m.id === "number" ? m.id : null;
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return err(id, -32600, "invalid request");
  const params = (m.params && typeof m.params === "object" ? m.params : {}) as Record<string, unknown>;

  switch (m.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return ok(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOL_LIST });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) return err(id, -32602, `unknown tool: ${String(params.name)}`);
      const args = (params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {}) as Args;
      try {
        const out = await tool.run(args, { env, deps, origin: new URL(req.url).origin });
        return ok(id, { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
      } catch (e) {
        if (e instanceof OpError) return ok(id, { content: [{ type: "text", text: e.message }], isError: true });
        console.log(`mcp ${tool.name}: ${e instanceof Error ? e.message : String(e)}`);
        return ok(id, { content: [{ type: "text", text: "internal error" }], isError: true });
      }
    }
    default:
      return err(id, -32601, `method not found: ${m.method}`);
  }
}
