import type { Ai } from "./ai/models";
import type { Board } from "./store";

export interface Classification { boardId: string; title: string; body: string; tags: string[]; sorted: boolean }

const MAX_TITLE = 80;
const MAX_TAGS = 5;
const MAX_TAG_LEN = 24;
const MAX_EXAMPLES = 8;

function splitText(text: string): { title: string; body: string } {
  const lines = text.split("\n");
  const i = lines.findIndex((l) => l.trim() !== "");
  if (i < 0) return { title: "", body: "" };
  return { title: lines[i].trim().slice(0, MAX_TITLE), body: lines.slice(i + 1).join("\n").trim() };
}

function parseObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(raw.slice(start, end + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function buildSystem(boards: Board[], examples: { text: string; to: string }[]): string {
  const list = boards.map((b) => `${b.id}: ${b.name} — ${b.description}`).join("\n");
  const ex = examples.slice(0, MAX_EXAMPLES).map((e) => `"${e.text.replace(/\s+/g, " ").slice(0, 100)}" -> ${e.to}`).join("\n");
  return [
    "Sort the user's note onto exactly one board. Boards:",
    list,
    ex ? `Past corrections by the user:\n${ex}` : "",
    "Reply with one JSON object and nothing else.",
    `"board" must be exactly one of: ${boards.map((b) => b.id).join(", ")}.`,
    '{"board": "<one board id>", "title": "<short title>", "body": "<extra detail or empty>", "tags": ["<up to 5 lowercase tags>"]}',
  ].filter(Boolean).join("\n");
}

export async function classify(
  ai: Ai,
  boards: Board[],
  examples: { text: string; to: string }[],
  text: string,
): Promise<Classification> {
  const fallback = (boards.find((b) => b.id === "ideas") ?? boards[0])?.id ?? "ideas";
  const own = splitText(text);
  const raw = await ai.complete(buildSystem(boards, examples), text, { maxTokens: 200 });
  const obj = parseObject(raw);
  if (!obj) return { boardId: fallback, title: own.title, body: own.body, tags: [], sorted: false };

  const rawBoard = Array.isArray(obj.board) ? obj.board[0] : obj.board;
  const key = typeof rawBoard === "string" ? rawBoard.trim().toLowerCase() : "";
  const match = key ? boards.find((b) => b.id.toLowerCase() === key) ?? boards.find((b) => b.name.trim().toLowerCase() === key) : undefined;

  const aiTitle = typeof obj.title === "string" ? obj.title.trim().slice(0, MAX_TITLE).trim() : "";
  const aiBody = typeof obj.body === "string" ? obj.body.trim() : "";
  const tags = (Array.isArray(obj.tags) ? obj.tags : [])
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim().toLowerCase().slice(0, MAX_TAG_LEN))
    .filter(Boolean)
    .slice(0, MAX_TAGS);

  return {
    boardId: match ? match.id : fallback,
    title: aiTitle || own.title,
    body: aiBody || own.body,
    tags,
    sorted: !!match,
  };
}
