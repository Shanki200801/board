import { describe, expect, it } from "vitest";
import { testEnv } from "./helpers";
import {
  archiveBoard, createCard, digest, getBoard, getCard, listBoards, moveCard, newId,
  searchCards, updateCard, upsertBoard, recordCorrection, recentCorrections,
} from "../src/store";

const db = () => testEnv().DB;
const now = () => new Date("2026-12-06T00:15:00Z");
const uid = () => newId();

async function colCards(boardId: string, col: string): Promise<string[]> {
  const b = await getBoard(db(), boardId);
  return b!.columns.find((c) => c.name === col)!.cards.map((c) => c.title);
}

describe("store", () => {
  it("new cards go to the top of Todo", async () => {
    const t = uid();
    const a = await createCard(db(), { boardId: "ideas", title: `A-${t}`, source: "test", now: now() });
    const b = await createCard(db(), { boardId: "ideas", title: `B-${t}`, source: "test", now: now() });
    const titles = (await colCards("ideas", "Todo")).filter((x) => x.endsWith(t));
    expect(titles).toEqual([`B-${t}`, `A-${t}`]);
    await updateCard(db(), a.card.id, { archived: true }, now());
    await updateCard(db(), b.card.id, { archived: true }, now());
  });

  it("external_id is idempotent", async () => {
    const ext = `daybot-inbox:7-${uid()}`;
    const one = await createCard(db(), { boardId: "ideas", title: "x", source: "test", externalId: ext, now: now() });
    const two = await createCard(db(), { boardId: "ideas", title: "x2", source: "test", externalId: ext, now: now() });
    expect(one.created).toBe(true);
    expect(two.created).toBe(false);
    expect(two.card.id).toBe(one.card.id);
    const n = await db().prepare("SELECT COUNT(*) c FROM cards WHERE external_id = ?").bind(ext).first<{ c: number }>();
    expect(n!.c).toBe(1);
    await updateCard(db(), one.card.id, { archived: true }, now());
  });

  it("moving between boards keeps the column name", async () => {
    const t = uid();
    const c = await createCard(db(), { boardId: "ideas", title: `m-${t}`, source: "test", now: now() });
    await updateCard(db(), c.card.id, { column: "doing" }, now());
    expect((await getCard(db(), c.card.id))!.columnId).toBe("ideas-doing");
    const other = await createCard(db(), { boardId: "work", title: `o-${t}`, source: "test", now: now() });
    await updateCard(db(), other.card.id, { column: "Doing" }, now());
    const moved = await updateCard(db(), c.card.id, { boardId: "work" }, now());
    expect(moved!.columnId).toBe("work-doing");
    expect(moved!.column).toBe("Doing");
    const titles = (await colCards("work", "Doing")).filter((x) => x.endsWith(t));
    expect(titles[0]).toBe(`m-${t}`);
    await updateCard(db(), c.card.id, { archived: true }, now());
    await updateCard(db(), other.card.id, { archived: true }, now());
  });

  it("moveCard: empty column, top, bottom, between", async () => {
    const b = await upsertBoard(db(), { name: "MoveTest", description: "" });
    const col = `${b.id}-done`;
    const mk = async (title: string) => (await createCard(db(), { boardId: b.id, title, source: "t", now: now() })).card;
    const x = await mk("x"), y = await mk("y"), z = await mk("z");
    const order = async () => (await getBoard(db(), b.id))!.columns.find((c) => c.id === col)!.cards.map((c) => c.title);
    expect(await order()).toEqual([]);
    await moveCard(db(), x.id, { columnId: col }, now());
    expect(await order()).toEqual(["x"]);
    await moveCard(db(), y.id, { columnId: col, beforeId: x.id }, now());
    expect(await order()).toEqual(["y", "x"]);
    await moveCard(db(), z.id, { columnId: col, afterId: x.id }, now());
    expect(await order()).toEqual(["y", "x", "z"]);
    await moveCard(db(), z.id, { columnId: col, afterId: y.id, beforeId: x.id }, now());
    expect(await order()).toEqual(["y", "z", "x"]);

    // 60 alternating inserts between the same two neighbours
    const lo = await mk("lo"), hi = await mk("hi");
    await moveCard(db(), lo.id, { columnId: col, afterId: z.id }, now());
    await moveCard(db(), hi.id, { columnId: col, afterId: lo.id }, now());
    // lo, hi adjacent; insert between repeatedly, alternating side
    const expected: string[] = ["lo", "hi"];
    for (let i = 0; i < 60; i++) {
      const c = await mk(`n${i}`);
      const left = i % 2 === 0;
      // insert immediately after lo (even) or immediately before hi (odd)
      if (left) {
        await moveCard(db(), c.id, { columnId: col, afterId: lo.id, beforeId: await nextOf(col, lo.id) }, now());
        expected.splice(expected.indexOf("lo") + 1, 0, `n${i}`);
      } else {
        await moveCard(db(), c.id, { columnId: col, beforeId: hi.id, afterId: await prevOf(col, hi.id) }, now());
        expected.splice(expected.indexOf("hi"), 0, `n${i}`);
      }
    }
    const got = (await order()).filter((t) => t === "lo" || t === "hi" || /^n\d+$/.test(t));
    expect(got).toEqual(expected);
  });

  it("search escapes wildcards and skips archived", async () => {
    const t = uid();
    const a = await createCard(db(), { boardId: "ideas", title: `50% off ${t}`, source: "t", now: now() });
    const b = await createCard(db(), { boardId: "ideas", title: `500 things ${t}`, source: "t", now: now() });
    const c = await createCard(db(), { boardId: "ideas", title: `50% gone ${t}`, source: "t", now: now() });
    await updateCard(db(), c.card.id, { archived: true }, now());
    const res = (await searchCards(db(), `50% off ${t}`)).map((x) => x.id);
    expect(res).toEqual([a.card.id]);
    const res2 = (await searchCards(db(), `50% ${t.slice(0, 0)}`)).map((x) => x.id);
    expect(res2).toContain(a.card.id);
    expect(res2).not.toContain(b.card.id);
    expect(res2).not.toContain(c.card.id);
    expect((await searchCards(db(), `THINGS ${t}`)).map((x) => x.id)).toEqual([b.card.id]);
    for (const x of [a, b]) await updateCard(db(), x.card.id, { archived: true }, now());
  });

  it("digest lists Doing (max 10) and Todo counts per board", async () => {
    const b = await upsertBoard(db(), { name: "DigestTest", description: "" });
    const base = Date.UTC(2100, 0, 1);
    for (let i = 0; i < 12; i++) {
      const at = new Date(base + i * 1000);
      const c = await createCard(db(), { boardId: b.id, title: `d${i}`, source: "t", now: at });
      await updateCard(db(), c.card.id, { column: "Doing" }, at);
    }
    await createCard(db(), { boardId: b.id, title: "todo1", source: "t", now: now() });
    const d = await digest(db());
    expect(d.doing.length).toBe(10);
    expect(d.doing.map((c) => c.title)).toEqual(["d11", "d10", "d9", "d8", "d7", "d6", "d5", "d4", "d3", "d2"]);
    expect(d.doing.map((c) => c.title)).not.toContain("d0");
    expect(d.doing.map((c) => c.title)).not.toContain("d1");
    expect(d.todo.find((t) => t.board === "DigestTest")).toEqual({ board: "DigestTest", count: 1 });
    expect(d.todo.find((t) => t.count === 0)).toBeUndefined();
    await archiveBoard(db(), b.id);
  });

  it("moveCard renumbers 1..n when neighbours are closer than 1e-9", async () => {
    const b = await upsertBoard(db(), { name: "RenumTest", description: "" });
    const col = `${b.id}-todo`;
    const mk = async (title: string) => (await createCard(db(), { boardId: b.id, title, source: "t", now: now() })).card;
    const a = await mk("a"), z = await mk("z"), m = await mk("m"), q = await mk("q");
    await db().prepare("UPDATE cards SET position = 1 WHERE id = ?").bind(a.id).run();
    await db().prepare("UPDATE cards SET position = ? WHERE id = ?").bind(1 + 1e-10, z.id).run();
    await db().prepare("UPDATE cards SET position = 5 WHERE id = ?").bind(q.id).run();
    await db().prepare("UPDATE cards SET position = 6 WHERE id = ?").bind(m.id).run();
    await moveCard(db(), m.id, { columnId: col, afterId: a.id, beforeId: z.id }, now());
    const rows = await db().prepare("SELECT title, position FROM cards WHERE column_id = ? ORDER BY position").bind(col).all<{ title: string; position: number }>();
    expect(rows.results).toEqual([
      { title: "a", position: 1 }, { title: "m", position: 2 }, { title: "z", position: 3 }, { title: "q", position: 4 },
    ]);
    await archiveBoard(db(), b.id);
  });

  it("updateCard throws RangeError for unknown column/board and changes nothing", async () => {
    const t = uid();
    const c = await createCard(db(), { boardId: "ideas", title: `rg-${t}`, source: "t", now: now() });
    const before = await getCard(db(), c.card.id);
    await expect(updateCard(db(), c.card.id, { title: "changed", column: "Nope" }, new Date(5))).rejects.toThrow(new RangeError("unknown column: Nope"));
    await expect(updateCard(db(), c.card.id, { title: "changed", boardId: "ghost" }, new Date(5))).rejects.toThrow(new RangeError("unknown board: ghost"));
    const arch = await upsertBoard(db(), { name: "GoneBoard", description: "" });
    await archiveBoard(db(), arch.id);
    await expect(updateCard(db(), c.card.id, { boardId: arch.id }, new Date(5))).rejects.toBeInstanceOf(RangeError);
    expect(await getCard(db(), c.card.id)).toEqual(before);
    expect(await updateCard(db(), "nosuchid", { title: "x" }, now())).toBeNull();
    await updateCard(db(), c.card.id, { archived: true }, now());
  });

  it("corrections are newest first", async () => {
    const t = uid();
    await recordCorrection(db(), `c1-${t}`, "ideas", "work", new Date(1));
    await recordCorrection(db(), `c2-${t}`, "ideas", "irl", new Date(2));
    const r = await recentCorrections(db(), 8);
    expect(r.slice(0, 2)).toEqual([{ text: `c2-${t}`, to: "irl" }, { text: `c1-${t}`, to: "work" }].slice(0, 2).map((x) => x));
  });

  it("corrections to an archived board are not returned", async () => {
    const t = uid();
    const gone = await upsertBoard(db(), { name: `Gone ${t}`, description: "" });
    await recordCorrection(db(), `live-${t}`, "ideas", "work", new Date(9_000_000_000_000));
    await recordCorrection(db(), `dead-${t}`, "ideas", gone.id, new Date(9_000_000_000_001));
    expect((await recentCorrections(db(), 50)).map((c) => c.text)).toContain(`dead-${t}`);
    await archiveBoard(db(), gone.id);
    const r = await recentCorrections(db(), 50);
    expect(r.map((c) => c.text)).not.toContain(`dead-${t}`);
    expect(r[0]).toEqual({ text: `live-${t}`, to: "work" });
  });

  it("ideas cannot be archived; a new board gets 3 columns and a unique short id", async () => {
    await expect(archiveBoard(db(), "ideas")).rejects.toThrow();
    expect((await listBoards(db())).some((b) => b.id === "ideas")).toBe(true);
    const a = await upsertBoard(db(), { name: "Reading List", description: "" });
    const b = await upsertBoard(db(), { name: "Reading List", description: "" });
    // name → lowercase, keep only [a-z0-9], first 8; a collision falls back to "b" + 7 random [a-z0-9]
    expect(a.id).toBe("readingl");
    expect(b.id).toMatch(/^b[a-z0-9]{7}$/);
    const sym = await upsertBoard(db(), { name: "★ ✓ !!", description: "" });
    expect(sym.id).toMatch(/^b[a-z0-9]{7}$/);
    expect(a.id.length).toBeLessThanOrEqual(8);
    expect(b.id.length).toBeLessThanOrEqual(8);
    const g = await getBoard(db(), a.id);
    expect(g!.columns.map((c) => c.name)).toEqual(["Todo", "Doing", "Done"]);
    expect(newId()).toMatch(/^[a-z0-9]{8}$/);
  });
});

async function ordered(col: string): Promise<string[]> {
  const r = await db().prepare("SELECT id FROM cards WHERE column_id = ? AND archived_at IS NULL ORDER BY position").bind(col).all<{ id: string }>();
  return r.results.map((x) => x.id);
}
async function nextOf(col: string, id: string): Promise<string | null> {
  const o = await ordered(col); return o[o.indexOf(id) + 1] ?? null;
}
async function prevOf(col: string, id: string): Promise<string | null> {
  const o = await ordered(col); return o[o.indexOf(id) - 1] ?? null;
}
