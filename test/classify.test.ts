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
    expect(r).toEqual({ boardId: "irl", title: "Buy milk", body: "buy milk", tags: ["shopping"], sorted: true });
  });
  it("extracts JSON wrapped in fences and accepts a board name", async () => {
    const r = await classify(fake('```json\n{"board":"work projects","title":"T","body":"","tags":[]}\n```'), boards, [], "x\ny");
    expect(r.boardId).toBe("work");
    expect(r.sorted).toBe(true);
    expect(r.body).toBe("x\ny");
  });
  it("accepts a one-element board array from the live model", async () => {
    const r = await classify(fake('{"board":["irl"],"title":"buy batteries","body":"for the remote","tags":["shopping","errand","household"]}'), boards, [], "buy batteries for the remote");
    expect(r).toMatchObject({ boardId: "irl", sorted: true, title: "buy batteries" });
  });
  it("keeps the whole note in the body when the AI title is shorter than the first line", async () => {
    const r = await classify(fake('{"board":"irl","title":"Buy batteries","tags":[]}'), boards, [], "buy batteries for the remote");
    expect(r.title).toBe("Buy batteries");
    expect(r.body).toContain("buy batteries for the remote");
  });
  it("body is empty when the AI title equals the note", async () => {
    const r = await classify(fake('{"board":"irl","title":"buy milk","tags":[]}'), boards, [], "  buy milk  ");
    expect(r).toMatchObject({ title: "buy milk", body: "", sorted: true });
  });
  it("ignores any body the AI returns; the body is the owner's text", async () => {
    const r = await classify(fake('{"board":"irl","title":"Milk","body":"invented detail","tags":[]}'), boards, [], "buy milk");
    expect(r.body).toBe("buy milk");
  });
  it("500-char single-line note + truncated AI reply → ideas, full text kept, title capped with …", async () => {
    const note = Array.from({ length: 100 }, (_, i) => `w${i % 10}xyz`).join(" ").slice(0, 500);
    expect(note).toHaveLength(500);
    const r = await classify(fake('{"board":"ideas","title":"Long note","tags":["a"'), boards, [], note);
    expect(r.sorted).toBe(false);
    expect(r.boardId).toBe("ideas");
    expect(r.body).toBe(note);
    expect(r.title.length).toBeLessThanOrEqual(80);
    expect(r.title.endsWith("…")).toBe(true);
  });
  it("500-char single-line note + valid short AI reply → sorted, full text kept", async () => {
    const note = "x".repeat(500);
    const r = await classify(fake('{"board":"work","title":"Long work note","tags":["work"]}'), boards, [], note);
    expect(r).toMatchObject({ boardId: "work", sorted: true, title: "Long work note", body: note });
  });
  it("caps the text sent to the AI at 2000 chars", async () => {
    const seen: { system?: string; user?: string; opts?: unknown } = {};
    await classify(fake(null, seen), boards, [], "y".repeat(3500));
    expect(seen.user).toHaveLength(2000);
  });
  it("unknown board id → ideas, sorted=false", async () => {
    const r = await classify(fake('{"board":"nope","title":"T","tags":["a"]}'), boards, [], "text");
    expect(r).toMatchObject({ boardId: "ideas", sorted: false, title: "T", body: "text", tags: ["a"] });
  });
  it("null / non-JSON → ideas, title from first line, whole text as body", async () => {
    for (const reply of [null, "sorry no"]) {
      const r = await classify(fake(reply), boards, [], "\n Buy milk\nand eggs \n");
      expect(r).toEqual({ boardId: "ideas", title: "Buy milk", body: "Buy milk\nand eggs", tags: [], sorted: false });
    }
    const short = await classify(fake(null), boards, [], "  Buy milk ");
    expect(short).toMatchObject({ title: "Buy milk", body: "" });
  });
  it("falls back to the first board when ideas is absent", async () => {
    const r = await classify(fake(null), boards.slice(0, 3), [], "x");
    expect(r.boardId).toBe("personal");
  });
  it("2000-char title is capped at 80; 12 tags capped at 5", async () => {
    const tags = Array.from({ length: 12 }, (_, i) => `Tag${i}`.padEnd(40, "x"));
    const r = await classify(fake(JSON.stringify({ board: "work", title: "a".repeat(2000), tags })), boards, [], "z");
    expect(r.title).toHaveLength(80);
    expect(r.tags).toHaveLength(5);
    expect(r.tags.every((t) => t.length <= 24 && t === t.toLowerCase())).toBe(true);
  });
  it("does not request JSON mode and lists every board id", async () => {
    const seen: { system?: string; user?: string; opts?: unknown } = {};
    await classify(fake(null, seen), boards, [], "hello");
    expect(seen.opts).not.toHaveProperty("json");
    expect(seen.system).toContain('"board" must be exactly one of: personal, work, irl, ideas.');
    expect(seen.system).not.toContain('"body"');
    expect(seen.system).toContain('"title"');
    expect(seen.system).toContain('"tags"');
  });
  it("prompt includes board descriptions and up to 8 corrections", async () => {
    const seen: { system?: string; user?: string; opts?: unknown } = {};
    const ex = Array.from({ length: 12 }, (_, i) => ({ text: `note${i}`, to: "work" }));
    await classify(fake(null, seen), boards, ex, "hello");
    expect(seen.system).toContain("irl: IRL Todos — Errands, chores and real-world things to do");
    expect(seen.system).toContain("note7");
    expect(seen.system).not.toContain("note8");
    expect(seen.user).toBe("hello");
    expect(seen.opts).toEqual({ maxTokens: 120 });
  });
});
