import { describe, expect, it } from "vitest";
import type { Ai } from "../src/ai/models";
import type { Board } from "../src/store";
import { classify } from "../src/classify";

const boards: Board[] = [
  { id: "personal", name: "Personal Projects", description: "Side projects, code and things I'm building for myself", position: 1, color: "" },
  { id: "work", name: "Work Projects", description: "Tasks and ideas for my job", position: 2, color: "" },
  { id: "irl", name: "IRL Todos", description: "Errands, chores and real-world things to do", position: 3, color: "" },
  { id: "ideas", name: "Ideas", description: "Thoughts, someday-maybes and anything else (default)", position: 4, color: "" },
];
const fake = (reply: string | null, seen: { system?: string; user?: string; opts?: unknown } = {}): Ai => ({
  async complete(system, user, opts) { seen.system = system; seen.user = user; seen.opts = opts; return reply; },
});

describe("classify", () => {
  it("valid JSON picks the board and cleans the title", async () => {
    const r = await classify(fake('{"board":"irl","title":"  Buy milk  ","body":"2 litres","tags":["Shopping"]}'), boards, [], "buy milk");
    expect(r).toEqual({ boardId: "irl", title: "Buy milk", body: "2 litres", tags: ["shopping"], sorted: true });
  });
  it("extracts JSON wrapped in fences and accepts a board name", async () => {
    const r = await classify(fake('```json\n{"board":"work projects","title":"T","body":"","tags":[]}\n```'), boards, [], "x\ny");
    expect(r.boardId).toBe("work");
    expect(r.sorted).toBe(true);
    expect(r.body).toBe("y");
  });
  it("accepts a one-element board array from the live model", async () => {
    const r = await classify(fake('{"board":["irl"],"title":"buy batteries","body":"for the remote","tags":["shopping","errand","household"]}'), boards, [], "buy batteries for the remote");
    expect(r).toMatchObject({ boardId: "irl", sorted: true, title: "buy batteries" });
  });
  it("unknown board id → ideas, sorted=false", async () => {
    const r = await classify(fake('{"board":"nope","title":"T","body":"B","tags":["a"]}'), boards, [], "text");
    expect(r).toMatchObject({ boardId: "ideas", sorted: false, title: "T", body: "B", tags: ["a"] });
  });
  it("null / non-JSON → ideas, title from first line, rest as body", async () => {
    for (const reply of [null, "sorry no"]) {
      const r = await classify(fake(reply), boards, [], "Buy milk\nand eggs");
      expect(r).toEqual({ boardId: "ideas", title: "Buy milk", body: "and eggs", tags: [], sorted: false });
    }
  });
  it("falls back to the first board when ideas is absent", async () => {
    const r = await classify(fake(null), boards.slice(0, 3), [], "x");
    expect(r.boardId).toBe("personal");
  });
  it("2000-char title is capped at 80; 12 tags capped at 5", async () => {
    const tags = Array.from({ length: 12 }, (_, i) => `Tag${i}`.padEnd(40, "x"));
    const r = await classify(fake(JSON.stringify({ board: "work", title: "a".repeat(2000), body: "", tags })), boards, [], "z");
    expect(r.title).toHaveLength(80);
    expect(r.tags).toHaveLength(5);
    expect(r.tags.every((t) => t.length <= 24 && t === t.toLowerCase())).toBe(true);
  });
  it("does not request JSON mode and lists every board id", async () => {
    const seen: { system?: string; user?: string; opts?: unknown } = {};
    await classify(fake(null, seen), boards, [], "hello");
    expect(seen.opts).not.toHaveProperty("json");
    expect(seen.system).toContain('"board" must be exactly one of: personal, work, irl, ideas.');
  });
  it("prompt includes board descriptions and up to 8 corrections", async () => {
    const seen: { system?: string; user?: string; opts?: unknown } = {};
    const ex = Array.from({ length: 12 }, (_, i) => ({ text: `note${i}`, to: "work" }));
    await classify(fake(null, seen), boards, ex, "hello");
    expect(seen.system).toContain("irl: IRL Todos — Errands, chores and real-world things to do");
    expect(seen.system).toContain("note7");
    expect(seen.system).not.toContain("note8");
    expect(seen.user).toBe("hello");
    expect(seen.opts).toEqual({ maxTokens: 200 });
  });
});
