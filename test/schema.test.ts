import { describe, expect, it } from "vitest";
import { testEnv } from "./helpers";

describe("schema", () => {
  it("seeds 4 boards with Todo/Doing/Done", async () => {
    const db = testEnv().DB;
    const boards = await db.prepare("SELECT id FROM boards ORDER BY position").all<{ id: string }>();
    expect(boards.results.map((b) => b.id)).toEqual(["personal", "work", "irl", "ideas"]);
    for (const { id } of boards.results) {
      const cols = await db.prepare("SELECT id, name FROM columns WHERE board_id = ? ORDER BY position").bind(id).all<{ id: string; name: string }>();
      expect(cols.results.map((c) => c.name)).toEqual(["Todo", "Doing", "Done"]);
      expect(cols.results.map((c) => c.id)).toEqual([`${id}-todo`, `${id}-doing`, `${id}-done`]);
    }
  });
});
