import type { Ai } from "./ai/models";
import type { Board } from "./store";

export interface Classification { boardId: string; title: string; body: string; tags: string[]; sorted: boolean }

const MAX_TITLE = 80;
const MAX_TAGS = 5;
const MAX_TAG_LEN = 24;
const MAX_EXAMPLES = 8;
/** Only the first MAX_AI_TEXT chars go to the model; the stored body is always the full text. */
const MAX_AI_TEXT = 2000;
/** The reply is just board + short title + tags, so a small budget suffices even for long notes. */
const MAX_TOKENS = 120;

/** Fallback title: the first non-empty line, capped at MAX_TITLE with a trailing "…" when cut. */
function fallbackTitle(text: string): string {
  const line = text.split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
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
    '{"board": "<one board id>", "title": "<short title>", "tags": ["<up to 5 lowercase tags>"]}',
  ].filter(Boolean).join("\n");
}

export async function classify(
  ai: Ai,
  boards: Board[],
  examples: { text: string; to: string }[],
  text: string,
): Promise<Classification> {
  const fallback = (boards.find((b) => b.id === "ideas") ?? boards[0])?.id ?? "ideas";
  const full = text.trim();
  // The owner's text is never lost: the body is the full note unless it is exactly the title.
  const bodyFor = (title: string) => (full === title ? "" : full);
  const raw = await ai.complete(buildSystem(boards, examples), text.slice(0, MAX_AI_TEXT), { maxTokens: MAX_TOKENS });
  const obj = parseObject(raw);
  if (!obj) {
    const title = fallbackTitle(text);
    return { boardId: fallback, title, body: bodyFor(title), tags: [], sorted: false };
  }

  const rawBoard = Array.isArray(obj.board) ? obj.board[0] : obj.board;
  const key = typeof rawBoard === "string" ? rawBoard.trim().toLowerCase() : "";
  const match = key ? boards.find((b) => b.id.toLowerCase() === key) ?? boards.find((b) => b.name.trim().toLowerCase() === key) : undefined;

  const aiTitle = typeof obj.title === "string" ? obj.title.trim().slice(0, MAX_TITLE).trim() : "";
  const tags = (Array.isArray(obj.tags) ? obj.tags : [])
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim().toLowerCase().slice(0, MAX_TAG_LEN))
    .filter(Boolean)
    .slice(0, MAX_TAGS);

  const title = aiTitle || fallbackTitle(text);
  return {
    boardId: match ? match.id : fallback,
    title,
    body: bodyFor(title),
    tags,
    sorted: !!match,
  };
}
